import { randomUUID } from 'node:crypto'
import type {
  KeywordSearchChannel,
  KeywordSearchChannelStat,
  KeywordSearchFocusPreset,
  KeywordSearchHistoryEntry,
  KeywordSearchItem,
  KeywordSearchReport,
  KeywordSearchScope,
  KeywordSearchStreamEvent,
  KeywordSearchTimeRange,
  KeywordSearchXStatus
} from '@goodnews/contracts'
import type { Db } from '../../infra/db/connection.js'
import type { PlatformLoginService } from '../credentials/login-service.js'
import type { PlatformCredentialService } from '../credentials/platform-credentials.js'
import type { XAccountService } from '../credentials/x-accounts.js'
import type { XAccountScheduler } from '../credentials/x-scheduler.js'
import { buildTitleKey } from '../hot/triage/layer1-clean.js'
import { IntelMemoryStore } from '../intel/memory-store.js'
import type { LlmClient } from '../llm/client.js'
import type { ModelConfigService } from '../model-config/service.js'
import type { XSearchApiConfigService } from '../x-public/search-api-config.js'
import {
  CHANNEL_LABELS, TIME_RANGE_HOURS, runDomesticNewsChannel,
  runGithubChannel, runHnChannel, runXSearchChannel, runZhGuidesChannel
} from './channels.js'
import { runAiWebSearchChannel, runRedditChannel } from './web-channels.js'
import {
  countSpecificTopicHits, expandTokenSynonyms, extractPrimaryEntityAnchors,
  matchesQueryRelevance, matchesVariantInText, planKeywordSearch
} from './planner.js'
import { synthesizeKeywordSearch } from './synthesizer.js'
import { getXPoolLastRefreshedAt } from './x-local-pool.js'

const MAX_HISTORY_ROWS = 30
const DEFAULT_CHANNELS: KeywordSearchChannel[] = ['x', 'reddit', 'web', 'domestic_news', 'zh_guides', 'github', 'hn']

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

function itemScore(item: KeywordSearchItem, nowMs: number, keywords: string[]): number {
  const m = item.metrics
  const engage =
    Math.min(25, Math.log10((m.likes ?? 0) + (m.points ?? 0) + (m.stars ?? 0) / 50 + 1) * 8) +
    Math.min(10, (m.retweets ?? 0) * 0.1)
  let freshness = 5
  if (item.publishedAt) {
    const ageHours = Math.max(0, (nowMs - new Date(item.publishedAt).getTime()) / 3_600_000)
    if (Number.isFinite(ageHours)) {
      freshness = ageHours <= 24 ? 20 : ageHours <= 72 ? 14 : ageHours <= 168 ? 9 : 3
    }
  }
  const channelBase = item.channel === 'x' || item.channel === 'domestic_news' ? 14 : 6
  const penalty = item.isAdOrReseller ? -40 : 0

  let kwBonus = 0
  if (keywords.length > 0) {
    const hits = countKeywordMatches(item, keywords)
    if (keywords.length >= 2) {
      kwBonus = hits === keywords.length ? 45 : hits * 18 - (keywords.length - hits) * 12
    } else {
      kwBonus = hits > 0 ? 25 : -15
    }
  }

  return channelBase + engage + freshness + penalty + kwBonus
}

export function dedupeAndSort(
  items: KeywordSearchItem[],
  keywords: string[] = []
): KeywordSearchItem[] {
  const byUrl = new Map<string, KeywordSearchItem>()
  const byTitleKey = new Map<string, KeywordSearchItem>()

  for (const item of items) {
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

  const nowMs = Date.now()
  return unique.sort((a, b) => {
    if (a.isAdOrReseller !== b.isAdOrReseller) return a.isAdOrReseller ? 1 : -1
    return itemScore(b, nowMs, keywords) - itemScore(a, nowMs, keywords)
  })
}

export function filterByTimeRange(
  items: KeywordSearchItem[],
  timeRange: KeywordSearchTimeRange,
  nowMs = Date.now(),
  keywords: string[] = []
): KeywordSearchItem[] {
  if (timeRange === 'all') return items
  const cutoffMs = nowMs - TIME_RANGE_HOURS[timeRange] * 3_600_000
  const cutoffYear = new Date(cutoffMs).getUTCFullYear()

  return items.filter((item) => {
    if (isCanonicalAnchorRepo(item, keywords)) return true
    if (item.publishedAt) {
      const ts = new Date(item.publishedAt).getTime()
      return Number.isFinite(ts) && ts >= cutoffMs
    }
    if (
      item.channel === 'zh_guides' ||
      item.channel === 'web' ||
      (item.channel === 'x' &&
        (item.sourceName.includes('网页补搜') || item.sourceName.includes('免费索引')))
    ) {
      const years = `${item.title} ${item.summary}`.match(/\b20(2[0-9])\b/g)
      if (years && years.length > 0 && years.every((y) => Number(y) < cutoffYear)) {
        return false
      }
      return true
    }
    return false
  })
}

function filterWithEvergreenFallback(
  items: KeywordSearchItem[],
  timeRange: KeywordSearchTimeRange,
  nowMs = Date.now(),
  keywords: string[] = []
): { kept: KeywordSearchItem[]; relaxed: boolean } {
  const strict = filterByTimeRange(items, timeRange, nowMs, keywords)
  if (strict.length > 0 || items.length === 0 || (timeRange !== '24h' && timeRange !== '7d')) {
    return { kept: strict, relaxed: false }
  }
  const quarter = filterByTimeRange(items, '90d', nowMs, keywords)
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
    const quarter = filterByTimeRange(items, '90d', nowMs)
    const discovered = items.filter(
      (i) => i.sourceName.includes('网页补搜') || i.sourceName.includes('免费索引')
    )
    const strictUrls = new Set(strict.map((i) => i.url))
    const seenMerged = new Set<string>()
    const extras = [...quarter, ...discovered]
      .filter((i) => {
        if (strictUrls.has(i.url) || seenMerged.has(i.url)) return false
        seenMerged.add(i.url)
        return true
      })
      .sort((a, b) => {
        const extA =
          a.sourceName.includes('免费索引') || a.sourceName.includes('网页补搜') ? 0 : 1
        const extB =
          b.sourceName.includes('免费索引') || b.sourceName.includes('网页补搜') ? 0 : 1
        if (extA !== extB) return extA - extB
        const newAuthorA = strictAuthors.has((a.author || a.url).toLowerCase()) ? 1 : 0
        const newAuthorB = strictAuthors.has((b.author || b.url).toLowerCase()) ? 1 : 0
        return newAuthorA - newAuthorB
      })
      .slice(0, 10)

    if (extras.length > 0) {
      return { kept: [...strict, ...extras], relaxed: true }
    }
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
    if (scope === 'domestic') return ch === 'web' || ch === 'domestic_news' || ch === 'zh_guides'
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
    const plan = await planKeywordSearch(query, scope, this.llm, useLlm, signal)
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
      const channelSignal = signal
        ? AbortSignal.any([signal, channelController.signal])
        : channelController.signal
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
            plan,
            keywords: plan.keywords ?? [],
            xSort,
            timeRange,
            dataDir: this.dataDir,
            credentials: this.credentials,
            ...(this.loginService ? { loginService: this.loginService } : {}),
            ...(this.xAccounts ? { xAccounts: this.xAccounts } : {}),
            ...(this.xScheduler ? { xScheduler: this.xScheduler } : {}),
            db: this.db,
            ...(this.xSearchApi ? { xSearchApi: this.xSearchApi } : {}),
            resolvedModelConfig: channelModelConfig,
            signal: channelSignal
          })
        const { kept, relaxed } = filterXItemsWithDiversityFallback(res.items, timeRange)
        const hasPool = kept.some((i) => i.sourceName.includes('关注博主库'))
        const hasHot = kept.some((i) => i.sourceName.includes('全球热榜'))
        const hasIndex = kept.some((i) => i.sourceName.includes('免费索引'))
        const hasWeb = kept.some((i) => i.sourceName.includes('网页补搜'))
        const labels: string[] = []
        if (hasPool) labels.push('关注博主库')
        if (hasHot) labels.push('全球热榜')
        if (hasIndex) labels.push('免费索引')
        if (hasWeb) labels.push('网页补搜')
        let nextMessage = res.stat.message
        if (kept.length === 0 && res.items.length > 0) {
          nextMessage = '所选时间范围内暂无相关推文'
        } else if (labels.length > 0) {
          nextMessage = relaxed
            ? `无号模式 · ${labels.join(' + ')}（已补充近期多博主）`
            : `无号模式 · 已通过 ${labels.join(' + ')} 召回 X`
        }
        const stat = {
          ...res.stat,
          count: kept.length,
          ...(kept.length === 0 && res.items.length > 0 ? { status: 'empty' as const } : {}),
          message: nextMessage
        }
        if (!settled) {
          xStatus = res.xStatus
          warnings.push(...res.warnings)
          recordChannel(stat, kept)
        }
        return
      }

        if (channel === 'reddit') {
          const res = await runRedditChannel(
            plan.hnQuery ?? plan.githubQuery ?? query,
            timeRange,
            channelSignal,
            channelModelConfig,
            {
              db: this.db,
              keywords: plan.keywords ?? []
            }
          )
        const { kept, relaxed } = filterWithEvergreenFallback(
          res.items,
          timeRange,
          Date.now(),
          plan.keywords ?? []
        )
        const stat = {
          ...res.stat,
          count: kept.length,
          ...(relaxed ? { message: '近时段暂无新讨论，已保留近期高相关结果' } : {})
        }
        recordChannel(stat, kept)
        return
      }

        if (channel === 'web') {
          const res = await runAiWebSearchChannel(
            query,
            scope,
            timeRange,
            channelSignal,
            channelModelConfig,
            plan.keywords ?? []
          )
        const { kept, relaxed } = filterWithEvergreenFallback(res.items, timeRange)
        const stat = {
          ...res.stat,
          count: kept.length,
          ...(relaxed ? { message: '近时段暂无新帖，已展示近期有效官网与攻略' } : {})
        }
        recordChannel(stat, kept)
        return
      }

        if (channel === 'domestic_news') {
          const res = await runDomesticNewsChannel(plan.domesticNewsQuery, timeRange, channelSignal)
        const kept = filterByTimeRange(res.items, timeRange)
        const stat = {
          ...res.stat,
          count: kept.length,
          ...(res.items.length > 0 && kept.length === 0
            ? { status: 'empty' as const, message: '所选时间范围内暂无国内报道' }
            : {})
        }
        recordChannel(stat, kept)
        return
      }

        if (channel === 'zh_guides') {
          const res = await runZhGuidesChannel(
            plan.zhGuideQuery,
            timeRange,
            channelSignal,
            channelModelConfig
          )
        const { kept, relaxed } = filterWithEvergreenFallback(res.items, timeRange)
        const stat = {
          ...res.stat,
          count: kept.length,
          ...(relaxed ? { message: '近时段暂无新帖，已保留近期有效攻略' } : {})
        }
        recordChannel(stat, kept)
        return
      }

        if (channel === 'github') {
          const res = await runGithubChannel(plan.githubQuery, timeRange, channelSignal)
        const { kept, relaxed } = filterWithEvergreenFallback(
          res.items,
          timeRange,
          Date.now(),
          plan.keywords ?? []
        )
        const stat = {
          ...res.stat,
          count: kept.length,
          ...(res.items.length > 0 && kept.length === 0
            ? { status: 'empty' as const, message: '所选时间范围内暂无更新仓库' }
            : relaxed
              ? { message: '近时段暂无新仓，已保留近期高星项目' }
              : {})
        }
        recordChannel(stat, kept)
        return
      }

        const res = await runHnChannel(plan.hnQuery, timeRange, channelSignal)
        const { kept, relaxed } = filterWithEvergreenFallback(res.items, timeRange)
        const stat = {
          ...res.stat,
          count: kept.length,
          ...(res.items.length > 0 && kept.length === 0
            ? { status: 'empty' as const, message: '所选时间范围内 HN 暂无讨论' }
            : relaxed
              ? { message: '近时段暂无新帖，已保留近期讨论' }
              : {})
        }
        recordChannel(stat, kept)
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
        const stat: KeywordSearchChannelStat = {
          channel,
          label: CHANNEL_LABELS[channel],
          status: 'failed',
          count: 0,
          message: err instanceof Error ? err.message : `${CHANNEL_LABELS[channel]} 检索异常`
        }
        recordChannel(stat, [])
      } finally {
        if (timer) clearTimeout(timer)
      }
    })

    await Promise.all(tasks)

    const keywords = plan.keywords ?? []
    let items = dedupeAndSort(allItems, keywords)

    emit?.({
      type: 'stage',
      stage: 'synthesizing',
      message: '正在提炼可实操方法与核心要点…'
    })

    const synthesis = await synthesizeKeywordSearch({
      query,
      intent: plan.intent,
      ...(focusPreset ? { focusPreset } : {}),
      ...(customPrompt ? { customPrompt } : {}),
      keywords,
      items,
      ...(this.llm ? { llm: this.llm } : {}),
      useLlm,
      ...(signal ? { signal } : {})
    })

    if (synthesis.resellerUrls.size > 0 || synthesis.briefByUrl.size > 0) {
      items = dedupeAndSort(
        items.map((item) => ({
          ...item,
          isAdOrReseller:
            item.isAdOrReseller ||
            (synthesis.resellerUrls.has(item.url) &&
              !item.sourceName.includes('关注博主库') &&
              hasExplicitCommercialCue(item)),
          zhBrief: synthesis.briefByUrl.get(item.url) ?? item.zhBrief
        })),
        keywords
      )
    }

    const orderMap = new Map(DEFAULT_CHANNELS.map((c, idx) => [c, idx]))
    channelStats.sort((a, b) => (orderMap.get(a.channel) ?? 9) - (orderMap.get(b.channel) ?? 9))

    const report: KeywordSearchReport = {
      id: randomUUID(),
      query,
      scope,
      timeRange,
      ...(focusPreset && focusPreset !== 'auto' ? { focusPreset } : {}),
      ...(customPrompt ? { customPrompt } : {}),
      channels: activeChannels,
      xSort,
      intent: plan.intent,
      plan,
      summary: synthesis.summary,
      methods: synthesis.methods,
      items,
      channelStats,
      warnings: [...new Set(warnings)],
      xStatus,
      ...(activeChannels.includes('x')
        ? { xPoolLastRefreshedAt: getXPoolLastRefreshedAt(this.db) }
        : {}),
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
      .run(
        report.id,
        report.query,
        report.scope,
        report.intent,
        report.summary,
        report.items.length,
        report.methods.length,
        JSON.stringify(report),
        report.createdAt
      )

    this.db
      .prepare(
        `DELETE FROM keyword_searches
         WHERE id NOT IN (SELECT id FROM keyword_searches ORDER BY created_at DESC LIMIT ?)`
      )
      .run(MAX_HISTORY_ROWS)

    try {
      const memoryStore = new IntelMemoryStore(this.db)
      for (const item of report.items.filter((entry) => !entry.isAdOrReseller).slice(0, 25)) {
        memoryStore.upsertDoc({
          url: item.url,
          platform: item.channel,
          source: item.sourceName,
          author: item.author,
          title: item.zhBrief || item.title,
          summary: item.summary,
          content: '',
          publishedAt: item.publishedAt
        })
      }
    } catch {
      // 记忆归档异常不影响主搜索流程
    }
  }

  listHistory(limit = 15): KeywordSearchHistoryEntry[] {
    const safeLimit = Math.min(Math.max(1, limit), 30)
    const rows = this.db
      .prepare(
        `SELECT id, query, scope, intent, summary, item_count, method_count, created_at
         FROM keyword_searches
         ORDER BY created_at DESC
         LIMIT ?`
      )
      .all(safeLimit) as Array<{
      id: string
      query: string
      scope: KeywordSearchScope
      intent: KeywordSearchReport['intent']
      summary: string
      item_count: number
      method_count: number
      created_at: string
    }>

    return rows.map((row) => ({
      id: row.id,
      query: row.query,
      scope: row.scope,
      intent: row.intent,
      summary: row.summary,
      itemCount: row.item_count,
      methodCount: row.method_count,
      createdAt: row.created_at
    }))
  }

  private parseReportRow(row: { report_json: string } | undefined): KeywordSearchReport | null {
    if (!row) return null
    try {
      return JSON.parse(row.report_json) as KeywordSearchReport
    } catch {
      return null
    }
  }

  getById(id: string): KeywordSearchReport | null {
    return this.parseReportRow(
      this.db.prepare('SELECT report_json FROM keyword_searches WHERE id = ?').get(id) as
        | { report_json: string }
        | undefined
    )
  }

  getLatest(): KeywordSearchReport | null {
    return this.parseReportRow(
      this.db
        .prepare('SELECT report_json FROM keyword_searches ORDER BY created_at DESC LIMIT 1')
        .get() as { report_json: string } | undefined
    )
  }

  deleteById(id: string): boolean {
    const info = this.db.prepare('DELETE FROM keyword_searches WHERE id = ?').run(id)
    return info.changes > 0
  }
}
