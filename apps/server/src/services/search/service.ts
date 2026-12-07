import { randomUUID } from 'node:crypto'
import type {
  KeywordSearchChannel, KeywordSearchChannelStat, KeywordSearchFocusPreset,
  KeywordSearchHistoryEntry, KeywordSearchIntent, KeywordSearchItem,
  KeywordSearchItemReputation, KeywordSearchReport, KeywordSearchScope,
  KeywordSearchStreamEvent, KeywordSearchTimeRange, KeywordSearchXStatus
} from '@goodnews/contracts'
import type { Db } from '../../infra/db/connection.js'
import type { PlatformLoginService } from '../credentials/login-service.js'
import type { PlatformCredentialService } from '../credentials/platform-credentials.js'
import type { XAccountService } from '../credentials/x-accounts.js'
import type { XAccountScheduler } from '../credentials/x-scheduler.js'
import { buildTitleKey } from '../hot/triage/layer1-clean.js'
import { IntelMemoryStore } from '../intel/memory-store.js'
import { buildReputationLookupFromDb, type ReputationLookupFn } from '../intel/reputation.js'
import type { LlmClient } from '../llm/client.js'
import type { ModelConfigService } from '../model-config/service.js'
import type { XSearchApiConfigService } from '../x-public/search-api-config.js'
import {
  CHANNEL_LABELS, TIME_RANGE_HOURS, isContentFarmOrCourseSpam, isCourseLeadSpamText,
  isGuideUrlBlocked, isOfficialOrCuratedLearnHost, runDomesticNewsChannel, runGithubChannel,
  runHnChannel, runXSearchChannel, runZhGuidesChannel
} from './channels.js'
import { runAiWebSearchChannel, runRedditChannel } from './web-channels.js'
import {
  attachCollectAdvisoryToSearchItems, bilibiliRankBonus, relaxBilibiliEvergreen, runBilibiliSearchChannel
} from './bilibili-channel.js'
import {
  countSpecificTopicHits, expandTokenSynonyms, extractPrimaryEntityAnchors,
  isGenericSearchModifier, matchesQueryRelevance, matchesVariantInText, planKeywordSearch
} from './planner.js'
import { synthesizeKeywordSearch } from './synthesizer.js'
import { getXPoolLastRefreshedAt } from './x-local-pool.js'

const MAX_HISTORY_ROWS = 30
const DEFAULT_CHANNELS: KeywordSearchChannel[] = ['x', 'reddit', 'web', 'bilibili', 'domestic_news', 'zh_guides', 'github', 'hn']

export type KeywordSearchOptions = {
  query: string
  scope?: KeywordSearchScope
  timeRange?: KeywordSearchTimeRange
  focusPreset?: KeywordSearchFocusPreset
  customPrompt?: string
  channels?: KeywordSearchChannel[]
  xSort?: 'top' | 'live'
  useLlm?: boolean
  signal?: AbortSignal
}

export type KeywordSearchSink = (event: KeywordSearchStreamEvent) => void

function buildItemMatchHaystack(item: KeywordSearchItem): string {
  const cleanTitle = item.title.replace(/^\[#\d+\]\s*/, '')
  const cleanSource = item.sourceName.replace(/\s+(?:PR\s+)?#\d+\b/gi, '')
  const cleanUrl = item.url
    .replace(/\/(?:issues|pull|discussions|status|t|p|archives)\/\d+\b/gi, '/')
    .replace(/[?&]id=\d+\b/gi, '')
  return `${cleanTitle} ${item.summary} ${item.zhBrief ?? ''} ${item.author ?? ''} ${cleanSource} ${cleanUrl}`
}

export function isCanonicalAnchorRepo(item: KeywordSearchItem, keywords: string[]): boolean {
  if (item.channel !== 'github') return false
  if (/\/(?:issues|pull|discussions)\//i.test(item.url)) return false
  const anchors = extractPrimaryEntityAnchors(keywords)
  if (anchors.length === 0) return false
  const titleLower = item.title.toLowerCase()
  return anchors.some((a) => {
    const clean = a.trim().toLowerCase()
    return clean.length >= 4 && titleLower.includes(clean)
  })
}

export function countKeywordMatches(item: KeywordSearchItem, keywords: string[]): number {
  if (keywords.length === 0) return 0
  const haystack = buildItemMatchHaystack(item).toLowerCase()
  let matches = 0
  for (const kw of keywords) {
    const variants = expandTokenSynonyms(kw)
    if (variants.some((v) => matchesVariantInText(haystack, v))) {
      matches += 1
    }
  }
  return matches
}

const THREE_YEARS_MS = 3 * 365 * 86_400_000
const CURATED_ZH_COMMUNITY_HOST_RE = /(?:^|\.)(?:linux\.do|v2ex\.com|sspai\.com|juejin\.cn)$/i

export type DedupeAndSortOptions = {
  intent?: KeywordSearchIntent
  reputationLookup?: ReputationLookupFn
  nowMs?: number
}

function safeItemHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return ''
  }
}

function isGithubRepoUrl(item: KeywordSearchItem): boolean {
  return item.channel === 'github' && !/\/(?:issues|pull|discussions)\//i.test(item.url)
}

function enrichItemQualityAndReputation(
  item: KeywordSearchItem,
  nowMs: number,
  intent?: KeywordSearchIntent,
  reputationLookup?: ReputationLookupFn
): KeywordSearchItem {
  const repEntry = reputationLookup?.({ author: item.author, url: item.url }) ?? null
  let reputation: KeywordSearchItemReputation | undefined = item.reputation
  if (repEntry && (repEntry.tier === 'caution' || repEntry.tier === 'trusted')) {
    const fallbackReason =
      repEntry.tier === 'caution'
        ? `历史溯源存在 ${repEntry.contradictsCount} 次反驳/翻车记录`
        : `历史溯源获 ${repEntry.supportsCount} 次实证支持`
    reputation = {
      score: repEntry.score,
      tier: repEntry.tier,
      contradictsCount: repEntry.contradictsCount,
      supportsCount: repEntry.supportsCount,
      reason: repEntry.latestWarning?.trim() || fallbackReason
    }
  }

  const hints = new Set<string>(item.qualityHints ?? [])
  let isAdOrReseller = item.isAdOrReseller
  if (reputation?.tier === 'caution') hints.add('历史翻车预警')
  else if (reputation?.tier === 'trusted') hints.add('历史可信源')

  if (intent === 'learn') {
    const combined = `${item.title} ${item.summary} ${item.zhBrief ?? ''}`
    const courseSpam = isCourseLeadSpamText(combined)
    const farmOrSpam = isContentFarmOrCourseSpam(item.url, combined)
    if (farmOrSpam) {
      hints.add('内容农场降权')
      if (courseSpam) isAdOrReseller = true
    }
    if (isOfficialOrCuratedLearnHost(item.url)) hints.add('官方一手')
    if (isGithubRepoUrl(item) && item.publishedAt) {
      const ageDays = (nowMs - new Date(item.publishedAt).getTime()) / 86_400_000
      if (Number.isFinite(ageDays) && ageDays <= 548 && (ageDays <= 180 || (item.metrics.stars ?? 0) >= 500)) {
        hints.add('活跃维护')
      }
    }
    const isCommunityPick =
      (item.channel === 'hn' && ((item.metrics.points ?? 0) >= 20 || /^(?:ask|show)\s+hn\b/i.test(item.title))) ||
      (item.channel === 'reddit' && ((item.metrics.points ?? 0) >= 15 || (item.metrics.comments ?? 0) >= 10)) ||
      (!farmOrSpam && CURATED_ZH_COMMUNITY_HOST_RE.test(safeItemHost(item.url)))
    if (isCommunityPick) hints.add('社区口碑')
  }

  return {
    ...item,
    isAdOrReseller,
    ...(reputation ? { reputation } : {}),
    ...(hints.size > 0 ? { qualityHints: [...hints] } : {})
  }
}

function itemScore(
  item: KeywordSearchItem,
  nowMs: number,
  keywords: string[],
  intent?: KeywordSearchIntent
): number {
  const m = item.metrics
  const engage =
    Math.min(25, Math.log10((m.likes ?? 0) + (m.points ?? 0) + (m.stars ?? 0) / 50 + 1) * 8) +
    Math.min(10, (m.retweets ?? 0) * 0.1)
  const repAdj =
    item.reputation?.tier === 'caution' ? -28 : item.reputation?.tier === 'trusted' ? 12 : 0
  const penalty = item.isAdOrReseller ? -40 : 0

  if (intent === 'learn') {
    const combined = `${item.title} ${item.summary} ${item.zhBrief ?? ''}`
    const isOfficial = isOfficialOrCuratedLearnHost(item.url)
    const isFarm = isContentFarmOrCourseSpam(item.url, combined)
    const hints = new Set(item.qualityHints ?? [])
    let ageDays: number | null = null
    let freshness = isOfficial ? 14 : 6
    if (item.publishedAt) {
      const d = Math.max(0, (nowMs - new Date(item.publishedAt).getTime()) / 86_400_000)
      if (Number.isFinite(d)) {
        ageDays = d
        freshness = d <= 180 ? 18 : d <= 365 ? 12 : d <= 730 ? 7 : d <= 1095 ? 2 : -18
      }
    }
    let channelBase = 8
    if (isGithubRepoUrl(item)) {
      channelBase = 16 + (hints.has('活跃维护') ? 10 : 0) + (hints.has('官方一手') ? 8 : 0) + (ageDays !== null && ageDays > 1095 ? -20 : 0)
    } else if (item.channel === 'hn') {
      channelBase = 15 + (hints.has('社区口碑') ? 8 : 0)
    } else if (item.channel === 'reddit') {
      channelBase = 14 + (hints.has('社区口碑') ? 6 : 0)
    } else if (item.channel === 'domestic_news') {
      channelBase = 6
    } else if ((item.channel === 'web' || item.channel === 'zh_guides') && hints.has('社区口碑')) {
      channelBase = 14
    }
    const officialBonus = isOfficial ? 24 : 0
    const farmPenalty = isFarm ? -35 : 0
    let kwBonus = 0
    if (keywords.length > 0) {
      const hayLower = buildItemMatchHaystack(item).toLowerCase()
      let hits = 0
      let coreTotal = 0
      let coreHits = 0
      for (const kw of keywords) {
        const isCore = !isGenericSearchModifier(kw)
        if (isCore) coreTotal += 1
        if (expandTokenSynonyms(kw).some((v) => matchesVariantInText(hayLower, v))) {
          hits += 1
          if (isCore) coreHits += 1
        }
      }
      const unmatchedCore = Math.max(0, coreTotal - coreHits)
      const unmatchedGeneric = Math.max(0, keywords.length - coreTotal - (hits - coreHits))
      kwBonus =
        hits === keywords.length
          ? 36
          : Math.min(32, hits * 14) - unmatchedCore * 18 - Math.min(10, unmatchedGeneric * 3)
    }
    return channelBase + officialBonus + farmPenalty + repAdj + engage + freshness + penalty + kwBonus + bilibiliRankBonus(item)
  }

  let freshness = 5
  if (item.publishedAt) {
    const ageHours = Math.max(0, (nowMs - new Date(item.publishedAt).getTime()) / 3_600_000)
    if (Number.isFinite(ageHours)) {
      freshness = ageHours <= 24 ? 20 : ageHours <= 72 ? 14 : ageHours <= 168 ? 9 : 3
    }
  }
  const channelBase = item.channel === 'x' || item.channel === 'domestic_news' ? 14 : item.channel === 'bilibili' ? 10 + bilibiliRankBonus(item) : 6
  let kwBonus = 0
  if (keywords.length > 0) {
    const hits = countKeywordMatches(item, keywords)
    kwBonus =
      keywords.length >= 2
        ? hits === keywords.length ? 45 : hits * 18 - (keywords.length - hits) * 12
        : hits > 0 ? 25 : -15
  }
  return channelBase + engage + freshness + penalty + repAdj + kwBonus
}

export function dedupeAndSort(
  items: KeywordSearchItem[],
  keywords: string[] = [],
  options: DedupeAndSortOptions = {}
): KeywordSearchItem[] {
  const byUrl = new Map<string, KeywordSearchItem>()
  const byTitleKey = new Map<string, KeywordSearchItem>()
  for (const item of items) {
    if ((item.channel === 'web' || item.channel === 'zh_guides') && isGuideUrlBlocked(item.url)) continue
    if (byUrl.has(item.url)) continue
    const tKey = buildTitleKey(item.title)
    if (tKey.length >= 8 && byTitleKey.has(tKey)) continue
    byUrl.set(item.url, item)
    if (tKey.length >= 8) byTitleKey.set(tKey, item)
  }

  let unique = [...byUrl.values()]
  if (keywords.length > 0) {
    const primaryAnchors = extractPrimaryEntityAnchors(keywords)
    const broadRe =
      /^(?:claude|anthropic|chatgpt|openai|gpt|codex|gemini|google|antigravity|grok|deepseek|qwen|通义(?:千问)?|千问|豆包|cursor)$/i
    const hasBroadAnchor = primaryAnchors.some((a) => broadRe.test(a.trim()))
    const specificAnchors = primaryAnchors.filter((a) => !broadRe.test(a.trim()))
    unique = unique.filter((item) => {
      const hay = buildItemMatchHaystack(item)
      const rel = matchesQueryRelevance(hay, keywords)
      if (!rel.relevant) return false
      if (hasBroadAnchor && rel.coreHits <= 1 && !isCanonicalAnchorRepo(item, keywords)) {
        const hayLower = hay.toLowerCase()
        const hitSpecific = specificAnchors.some((a) =>
          expandTokenSynonyms(a).some((v) => matchesVariantInText(hayLower, v))
        )
        const topic = countSpecificTopicHits(hay, keywords)
        // 带大品牌词且另有具体排障锚点或 >=2 议题词时，剔除仅泛提品牌词的无关帖
        if (!hitSpecific && topic.specificTopicHits === 0 && (specificAnchors.length > 0 || topic.specificTopicCount >= 2)) {
          return false
        }
      }
      return true
    })
  }

  const nowMs = options.nowMs ?? Date.now()
  const enriched = attachCollectAdvisoryToSearchItems(
    unique.map((item) => enrichItemQualityAndReputation(item, nowMs, options.intent, options.reputationLookup))
  )
  return enriched.sort((a, b) => {
    if (a.isAdOrReseller !== b.isAdOrReseller) return a.isAdOrReseller ? 1 : -1
    return itemScore(b, nowMs, keywords, options.intent) - itemScore(a, nowMs, keywords, options.intent)
  })
}

function isLearnEvergreenCandidate(item: KeywordSearchItem): boolean {
  if (isGithubRepoUrl(item) || isOfficialOrCuratedLearnHost(item.url)) return true
  if (item.channel === 'hn') return (item.metrics.points ?? 0) >= 15 || /^(?:ask|show)\s+hn\b/i.test(item.title)
  if (item.channel === 'reddit') return (item.metrics.points ?? 0) >= 10 || (item.metrics.comments ?? 0) >= 8
  if (item.channel === 'zh_guides' || item.channel === 'web') {
    return !isContentFarmOrCourseSpam(item.url, `${item.title} ${item.summary}`)
  }
  return false
}

export function filterByTimeRange(
  items: KeywordSearchItem[],
  timeRange: KeywordSearchTimeRange,
  nowMs = Date.now(),
  keywords: string[] = [],
  intent?: KeywordSearchIntent
): KeywordSearchItem[] {
  if (timeRange === 'all') return items
  const cutoffMs = nowMs - TIME_RANGE_HOURS[timeRange] * 3_600_000
  const cutoffYear = new Date(cutoffMs).getUTCFullYear()
  const allowLearnEvergreen = intent === 'learn' && (timeRange === '30d' || timeRange === '90d')
  const threeYearsAgoMs = nowMs - THREE_YEARS_MS
  const minEvergreenYear = new Date(threeYearsAgoMs).getUTCFullYear()

  return items.filter((item) => {
    if (allowLearnEvergreen && isLearnEvergreenCandidate(item)) {
      if (item.publishedAt) {
        const ts = new Date(item.publishedAt).getTime()
        return Number.isFinite(ts) && ts >= threeYearsAgoMs
      }
      const years = `${item.title} ${item.summary}`.match(/\b20(2[0-9]|1[0-9])\b/g)
      return !(years && years.length > 0 && years.every((y) => Number(y) < minEvergreenYear))
    }
    if (isCanonicalAnchorRepo(item, keywords)) {
      if (intent === 'learn' && item.publishedAt) {
        const ts = new Date(item.publishedAt).getTime()
        return Number.isFinite(ts) && ts >= threeYearsAgoMs
      }
      return true
    }
    if (item.publishedAt) {
      const ts = new Date(item.publishedAt).getTime()
      return Number.isFinite(ts) && ts >= cutoffMs
    }
    if (
      item.channel === 'zh_guides' ||
      item.channel === 'web' ||
      (item.channel === 'x' && (item.sourceName.includes('网页补搜') || item.sourceName.includes('免费索引')))
    ) {
      const years = `${item.title} ${item.summary}`.match(/\b20(2[0-9])\b/g)
      return !(years && years.length > 0 && years.every((y) => Number(y) < cutoffYear))
    }
    return false
  })
}

function filterWithEvergreenFallback(
  items: KeywordSearchItem[],
  timeRange: KeywordSearchTimeRange,
  nowMs = Date.now(),
  keywords: string[] = [],
  intent?: KeywordSearchIntent
): { kept: KeywordSearchItem[]; relaxed: boolean } {
  const strict = filterByTimeRange(items, timeRange, nowMs, keywords, intent)
  if (strict.length > 0 || items.length === 0 || (timeRange !== '24h' && timeRange !== '7d')) {
    return { kept: strict, relaxed: false }
  }
  const quarter = filterByTimeRange(items, '90d', nowMs, keywords, intent)
  if (quarter.length > 0) return { kept: quarter, relaxed: true }
  return { kept: items, relaxed: true }
}

/** 仅当无号检索近期严格窗口不足 5 条或少于 3 位博主时，补充近期多博主与免费索引/网页补搜 X 结果。 */
export function filterXItemsWithDiversityFallback(
  items: KeywordSearchItem[],
  timeRange: KeywordSearchTimeRange,
  nowMs = Date.now()
): { kept: KeywordSearchItem[]; relaxed: boolean } {
  const strict = filterByTimeRange(items, timeRange, nowMs)
  const strictAuthors = new Set(strict.map((i) => (i.author || i.url).toLowerCase()))
  if ((timeRange === '24h' || timeRange === '7d') && (strict.length < 5 || strictAuthors.size < 3)) {
    const isExt = (i: KeywordSearchItem) => i.sourceName.includes('免费索引') || i.sourceName.includes('网页补搜')
    const strictUrls = new Set(strict.map((i) => i.url))
    const seenMerged = new Set<string>()
    const extras = [...filterByTimeRange(items, '90d', nowMs), ...items.filter(isExt)]
      .filter((i) => !strictUrls.has(i.url) && !seenMerged.has(i.url) && Boolean(seenMerged.add(i.url)))
      .sort((a, b) => {
        const diff = (isExt(a) ? 0 : 1) - (isExt(b) ? 0 : 1)
        if (diff !== 0) return diff
        return (strictAuthors.has((a.author || a.url).toLowerCase()) ? 1 : 0) - (strictAuthors.has((b.author || b.url).toLowerCase()) ? 1 : 0)
      })
      .slice(0, 10)
    if (extras.length > 0) return { kept: [...strict, ...extras], relaxed: true }
  }
  return filterWithEvergreenFallback(items, timeRange, nowMs)
}

const EXPLICIT_COMMERCIAL_CUE_RE =
  /代过|代充|代购|小店|发卡|加微|vx[:：]|wx[:：]|私信(?:购买?|下单|报价|上车)|有偿|付费代|卖号|出号|买号|下单|buy\s+now|dm\s+to\s+buy|paid\s+service|\bprompt\s+mastery\s+guide\b/i

/** 仅允许对含明确付费/引流证据的条目生效 LLM 广告判定，避免把免费教程/脚本误标并隐藏。 */
export function hasExplicitCommercialCue(item: Pick<KeywordSearchItem, 'title' | 'summary' | 'zhBrief'>): boolean {
  const combined = `${item.title} ${item.summary} ${item.zhBrief ?? ''}`
  return EXPLICIT_COMMERCIAL_CUE_RE.test(combined)
}

function resolveActiveChannels(
  requested: KeywordSearchChannel[] | undefined,
  scope: KeywordSearchScope
): KeywordSearchChannel[] {
  const list = requested && requested.length > 0 ? requested : DEFAULT_CHANNELS
  const unique = [...new Set(list)]
  return unique.filter((ch) => {
    if (scope === 'overseas') {
      return ch === 'x' || ch === 'reddit' || ch === 'web' || ch === 'github' || ch === 'hn'
    }
    if (scope === 'domestic') return ch === 'web' || ch === 'bilibili' || ch === 'domestic_news' || ch === 'zh_guides'
    return true
  })
}

export class KeywordSearchService {
  constructor(
    private readonly db: Db,
    private readonly credentials: PlatformCredentialService,
    private readonly dataDir: string,
    private readonly loginService?: PlatformLoginService,
    private readonly llm?: LlmClient,
    private readonly xAccounts?: XAccountService,
    private readonly xScheduler?: XAccountScheduler,
    private readonly modelConfig?: ModelConfigService,
    private readonly xSearchApi?: XSearchApiConfigService
  ) {}

  async search(
    options: KeywordSearchOptions,
    emit?: KeywordSearchSink
  ): Promise<KeywordSearchReport> {
    const query = options.query.trim()
    if (!query) throw new Error('请输入搜索关键词')

    const scope: KeywordSearchScope = options.scope ?? 'all'
    const timeRange: KeywordSearchTimeRange = options.timeRange ?? '30d'
    const focusPreset = options.focusPreset
    const customPrompt = options.customPrompt?.trim() || undefined
    const xSort = options.xSort ?? 'top'
    const useLlm = options.useLlm ?? true
    const signal = options.signal
    const activeChannels = resolveActiveChannels(options.channels, scope)

    emit?.({ type: 'stage', stage: 'planning', message: '正在拆解多通道检索词…' })
    const plan = await planKeywordSearch(query, scope, this.llm, useLlm, signal, focusPreset)
    emit?.({ type: 'plan', plan })

    emit?.({
      type: 'stage',
      stage: 'searching',
      message: `正在并行搜索 ${activeChannels.map((c) => CHANNEL_LABELS[c]).join(' / ')}…`
    })

    const allItems: KeywordSearchItem[] = []
    const channelStats: KeywordSearchChannelStat[] = []
    const warnings: string[] = []
    let xStatus: KeywordSearchXStatus = 'skipped'
    // 严格遵守 useLlm=false（如 MCP 纯采集模式），避免无谓消耗网关 LLM Token 或因离线网关空等超时
    const channelModelConfig = useLlm ? (this.modelConfig?.resolve() ?? null) : null

    const CHANNEL_DEADLINE_MS = 35_000
    const tasks = activeChannels.map(async (channel) => {
      emit?.({ type: 'channel_start', channel, label: CHANNEL_LABELS[channel] })
      const channelController = new AbortController()
      const channelSignal = signal ? AbortSignal.any([signal, channelController.signal]) : channelController.signal
      let timer: ReturnType<typeof setTimeout> | undefined
      let settled = false
      const recordChannel = (stat: KeywordSearchChannelStat, items: KeywordSearchItem[]): void => {
        if (settled) return
        settled = true
        allItems.push(...items)
        channelStats.push(stat)
        emit?.({ type: 'channel_done', stat, items })
      }

      const runOne = async (): Promise<void> => {
        if (channel === 'x') {
          const res = await runXSearchChannel({
            plan, keywords: plan.keywords ?? [], xSort, timeRange, dataDir: this.dataDir, credentials: this.credentials,
            ...(this.loginService ? { loginService: this.loginService } : {}),
            ...(this.xAccounts ? { xAccounts: this.xAccounts } : {}),
            ...(this.xScheduler ? { xScheduler: this.xScheduler } : {}),
            db: this.db, ...(this.xSearchApi ? { xSearchApi: this.xSearchApi } : {}),
            resolvedModelConfig: channelModelConfig, signal: channelSignal
          })
          const { kept, relaxed } = filterXItemsWithDiversityFallback(res.items, timeRange)
          const labels = ['关注博主库', '全球热榜', '免费索引', '网页补搜'].filter((lbl) => kept.some((i) => i.sourceName.includes(lbl)))
          let nextMessage = res.stat.message
          if (kept.length === 0 && res.items.length > 0) nextMessage = '所选时间范围内暂无相关推文'
          else if (labels.length > 0) {
            nextMessage = relaxed ? `无号模式 · ${labels.join(' + ')}（已补充近期多博主）` : `无号模式 · 已通过 ${labels.join(' + ')} 召回 X`
          }
          const stat = { ...res.stat, count: kept.length, ...(kept.length === 0 && res.items.length > 0 ? { status: 'empty' as const } : {}), message: nextMessage }
          if (!settled) { xStatus = res.xStatus; warnings.push(...res.warnings); recordChannel(stat, kept) }
          return
        }

        if (channel === 'reddit') {
          const res = await runRedditChannel(plan.hnQuery ?? plan.githubQuery ?? query, timeRange, channelSignal, channelModelConfig, {
            db: this.db, keywords: plan.keywords ?? [], intent: plan.intent
          })
          const { kept, relaxed } = filterWithEvergreenFallback(res.items, timeRange, Date.now(), plan.keywords ?? [], plan.intent)
          recordChannel({ ...res.stat, count: kept.length, ...(relaxed ? { message: '近时段暂无新讨论，已保留近期高相关结果' } : {}) }, kept)
          return
        }

        if (channel === 'web') {
          const res = await runAiWebSearchChannel(query, scope, timeRange, channelSignal, channelModelConfig, plan.keywords ?? [], plan.intent)
          const liveItems = res.items.filter((item) => !isGuideUrlBlocked(item.url))
          const { kept, relaxed } = filterWithEvergreenFallback(liveItems, timeRange, Date.now(), plan.keywords ?? [], plan.intent)
          recordChannel({
            ...res.stat, count: kept.length,
            ...(kept.length === 0 && res.stat.status === 'ok' ? { status: 'empty' as const, message: '未检索到有效页面' } : {}),
            ...(relaxed ? { message: '近时段暂无新帖，已展示近期有效官网与攻略' } : {})
          }, kept)
          return
        }

        if (channel === 'bilibili') {
          const res = await runBilibiliSearchChannel(plan.zhGuideQuery || query, timeRange, channelSignal)
          const base = filterWithEvergreenFallback(res.items, timeRange, Date.now(), plan.keywords ?? [], plan.intent)
          const { kept, relaxed } = relaxBilibiliEvergreen(res.items, base.kept, timeRange, base.relaxed)
          recordChannel({
            ...res.stat, count: kept.length,
            ...(res.items.length > 0 && kept.length === 0 ? { status: 'empty' as const, message: '所选时间范围内暂无 B 站视频' } : {}),
            ...(relaxed ? { message: '已保留近半年高价值横评视频' } : {})
          }, kept)
          return
        }

        if (channel === 'domestic_news') {
          const res = await runDomesticNewsChannel(plan.domesticNewsQuery, timeRange, channelSignal)
          const kept = filterByTimeRange(res.items, timeRange)
          recordChannel({ ...res.stat, count: kept.length, ...(res.items.length > 0 && kept.length === 0 ? { status: 'empty' as const, message: '所选时间范围内暂无国内报道' } : {}) }, kept)
          return
        }

        if (channel === 'zh_guides') {
          const res = await runZhGuidesChannel(plan.zhGuideQuery, timeRange, channelSignal, channelModelConfig, plan.intent)
          const { kept, relaxed } = filterWithEvergreenFallback(res.items, timeRange, Date.now(), plan.keywords ?? [], plan.intent)
          recordChannel({ ...res.stat, count: kept.length, ...(relaxed ? { message: '近时段暂无新帖，已保留近期有效攻略' } : {}) }, kept)
          return
        }

        if (channel === 'github') {
          const res = await runGithubChannel(plan.githubQuery, timeRange, channelSignal, plan.intent)
          const { kept, relaxed } = filterWithEvergreenFallback(res.items, timeRange, Date.now(), plan.keywords ?? [], plan.intent)
          recordChannel({
            ...res.stat, count: kept.length,
            ...(res.items.length > 0 && kept.length === 0
              ? { status: 'empty' as const, message: '所选时间范围内暂无更新仓库' }
              : relaxed ? { message: '近时段暂无新仓，已保留近期高星项目' } : {})
          }, kept)
          return
        }

        const res = await runHnChannel(plan.hnQuery, timeRange, channelSignal, plan.intent)
        const { kept, relaxed } = filterWithEvergreenFallback(res.items, timeRange, Date.now(), plan.keywords ?? [], plan.intent)
        recordChannel({
          ...res.stat, count: kept.length,
          ...(res.items.length > 0 && kept.length === 0
            ? { status: 'empty' as const, message: '所选时间范围内 HN 暂无讨论' }
            : relaxed ? { message: '近时段暂无新帖，已保留近期讨论' } : {})
        }, kept)
      }

      try {
        await Promise.race([
          runOne(),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              channelController.abort()
              reject(new Error(`${CHANNEL_LABELS[channel]} 通道超时，已降级跳过`))
            }, CHANNEL_DEADLINE_MS)
          })
        ])
      } catch (err) {
        if (signal?.aborted) throw err
        recordChannel({
          channel, label: CHANNEL_LABELS[channel], status: 'failed', count: 0,
          message: err instanceof Error ? err.message : `${CHANNEL_LABELS[channel]} 检索异常`
        }, [])
      } finally {
        if (timer) clearTimeout(timer)
      }
    })

    await Promise.all(tasks)

    const keywords = plan.keywords ?? []
    const reputationLookup = buildReputationLookupFromDb(this.db)
    const sortOptions: DedupeAndSortOptions = { intent: plan.intent, reputationLookup }
    let items = dedupeAndSort(allItems, keywords, sortOptions)

    emit?.({ type: 'stage', stage: 'synthesizing', message: '正在提炼可实操方法与核心要点…' })

    const synthesis = await synthesizeKeywordSearch({
      query, intent: plan.intent, ...(focusPreset ? { focusPreset } : {}),
      ...(customPrompt ? { customPrompt } : {}), keywords, items,
      ...(this.llm ? { llm: this.llm } : {}), useLlm, ...(signal ? { signal } : {})
    })

    if (synthesis.resellerUrls.size > 0 || synthesis.briefByUrl.size > 0) {
      items = dedupeAndSort(
        items.map((item) => ({
          ...item,
          isAdOrReseller:
            item.isAdOrReseller ||
            (synthesis.resellerUrls.has(item.url) && !item.sourceName.includes('关注博主库') && hasExplicitCommercialCue(item)),
          zhBrief: synthesis.briefByUrl.get(item.url) ?? item.zhBrief
        })),
        keywords,
        sortOptions
      )
    }

    const orderMap = new Map(DEFAULT_CHANNELS.map((c, idx) => [c, idx]))
    channelStats.sort((a, b) => (orderMap.get(a.channel) ?? 9) - (orderMap.get(b.channel) ?? 9))

    const report: KeywordSearchReport = {
      id: randomUUID(), query, scope, timeRange,
      ...(focusPreset && focusPreset !== 'auto' ? { focusPreset } : {}),
      ...(customPrompt ? { customPrompt } : {}),
      channels: activeChannels, xSort, intent: plan.intent, plan,
      summary: synthesis.summary, methods: synthesis.methods, items, channelStats,
      warnings: [...new Set(warnings)], xStatus,
      ...(activeChannels.includes('x') ? { xPoolLastRefreshedAt: getXPoolLastRefreshedAt(this.db) } : {}),
      createdAt: new Date().toISOString()
    }

    this.saveReport(report)
    emit?.({ type: 'done', report })
    return report
  }

  saveReport(report: KeywordSearchReport): void {
    this.db
      .prepare(
        `INSERT INTO keyword_searches (id, query, scope, intent, summary, item_count, method_count, report_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(report.id, report.query, report.scope, report.intent, report.summary, report.items.length, report.methods.length, JSON.stringify(report), report.createdAt)
    this.db
      .prepare('DELETE FROM keyword_searches WHERE id NOT IN (SELECT id FROM keyword_searches ORDER BY created_at DESC LIMIT ?)')
      .run(MAX_HISTORY_ROWS)
    try {
      const memoryStore = new IntelMemoryStore(this.db)
      for (const item of report.items.filter((entry) => !entry.isAdOrReseller).slice(0, 25)) {
        memoryStore.upsertDoc({
          url: item.url, platform: item.channel, source: item.sourceName, author: item.author,
          title: item.zhBrief || item.title, summary: item.summary, content: '', publishedAt: item.publishedAt
        })
      }
    } catch {
      // 记忆归档异常不影响主搜索流程
    }
  }

  listHistory(limit = 15): KeywordSearchHistoryEntry[] {
    const safeLimit = Math.min(Math.max(1, limit), 30)
    type Row = { id: string; query: string; scope: KeywordSearchScope; intent: KeywordSearchReport['intent']; summary: string; item_count: number; method_count: number; created_at: string }
    const rows = this.db
      .prepare('SELECT id, query, scope, intent, summary, item_count, method_count, created_at FROM keyword_searches ORDER BY created_at DESC LIMIT ?')
      .all(safeLimit) as Row[]
    return rows.map((row) => ({
      id: row.id, query: row.query, scope: row.scope, intent: row.intent, summary: row.summary,
      itemCount: row.item_count, methodCount: row.method_count, createdAt: row.created_at
    }))
  }

  private parseReportRow(row: { report_json: string } | undefined): KeywordSearchReport | null {
    if (!row) return null
    try { return JSON.parse(row.report_json) as KeywordSearchReport } catch { return null }
  }

  getById(id: string): KeywordSearchReport | null {
    return this.parseReportRow(this.db.prepare('SELECT report_json FROM keyword_searches WHERE id = ?').get(id) as { report_json: string } | undefined)
  }

  getLatest(): KeywordSearchReport | null {
    return this.parseReportRow(this.db.prepare('SELECT report_json FROM keyword_searches ORDER BY created_at DESC LIMIT 1').get() as { report_json: string } | undefined)
  }

  deleteById(id: string): boolean {
    return this.db.prepare('DELETE FROM keyword_searches WHERE id = ?').run(id).changes > 0
  }
}
