import type {
  KeywordSearchChannel,
  KeywordSearchChannelStat,
  KeywordSearchIntent,
  KeywordSearchItem,
  KeywordSearchPlan,
  KeywordSearchTimeRange,
  KeywordSearchXStatus
} from '@goodnews/contracts'
import { proxyFetch } from '../../infra/net/proxy.js'
import type { Db } from '../../infra/db/connection.js'
import type { PlatformLoginService } from '../credentials/login-service.js'
import type { PlatformCredentialService } from '../credentials/platform-credentials.js'
import type { XAccountService } from '../credentials/x-accounts.js'
import type { XAccountScheduler } from '../credentials/x-scheduler.js'
import { llmWebSearchProvider } from '../diagnosis/search-providers/llm-web-search.js'
import { parseBingHtml, parseSogouHtml } from '../diagnosis/search.js'
import { normalizeGlobalUrl, sha256Hex } from '../hot/triage/layer1-clean.js'
import type { GlobalHotSource } from '../hot/triage/types.js'
import { captureXHot } from '../hot/x-capture.js'
import { cleanText, decodeEntities, stripHtml } from '../ingest/clean.js'
import { parseFeed } from '../ingest/rss.js'
import type { ResolvedModelConfig } from '../model-config/service.js'
import type { XSearchApiConfigService } from '../x-public/search-api-config.js'
import { searchDirectZhCommunities } from './community-sources.js'
import { matchesQueryRelevance } from './planner.js'
import {
  buildCompactCommunityQuery,
  enrichMissingDates,
  fetchCommunityGuideHints
} from './web-channels.js'
import { runXChannelAccountFree } from './x-channel-fallback.js'

const HTTP_TIMEOUT_MS = 10_000
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

export const CHANNEL_LABELS: Record<KeywordSearchChannel, string> = {
  x: 'X 推文',
  reddit: 'Reddit',
  web: 'AI 联网',
  bilibili: 'B站视频',
  domestic_news: '国内厂商新闻',
  zh_guides: '中文攻略',
  github: 'GitHub 项目',
  hn: 'Hacker News'
}

export const TIME_RANGE_HOURS: Record<Exclude<KeywordSearchTimeRange, 'all'>, number> = {
  '24h': 24,
  '7d': 24 * 7,
  '30d': 24 * 30,
  '90d': 24 * 90
}

export function timeRangeCutoffDate(
  timeRange: KeywordSearchTimeRange,
  now = new Date()
): Date | null {
  if (timeRange === 'all') return null
  return new Date(now.getTime() - TIME_RANGE_HOURS[timeRange] * 3_600_000)
}

export function formatYmd(date: Date): string {
  return date.toISOString().slice(0, 10)
}

const EN_MONTHS: Record<string, string> = {
  jan: '01', january: '01', feb: '02', february: '02', mar: '03', march: '03',
  apr: '04', april: '04', may: '05', jun: '06', june: '06', jul: '07', july: '07',
  aug: '08', august: '08', sep: '09', sept: '09', september: '09',
  oct: '10', october: '10', nov: '11', november: '11', dec: '12', december: '12'
}

function buildValidYmd(yearRaw: string, monthRaw: string, dayRaw: string): string | null {
  const y = Number(yearRaw)
  const m = Number(monthRaw)
  const d = Number(dayRaw)
  if (!Number.isInteger(y) || y < 2020 || y > 2032) return null
  if (!Number.isInteger(m) || m < 1 || m > 12) return null
  if (!Number.isInteger(d) || d < 1 || d > 31) return null
  const iso = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  const check = new Date(`${iso}T00:00:00Z`)
  if (Number.isNaN(check.getTime()) || check.getUTCMonth() + 1 !== m || check.getUTCDate() !== d) {
    return null
  }
  return iso
}

/** 从网页摘要或 URL 中提取精确到日的发布日期（YYYY-MM-DD）；绝不根据年月臆测具体日。 */
export function inferExactDateFromTextOrUrl(text: string, url = ''): string | null {
  const zh = text.match(/(20[23]\d)\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/)
  if (zh) {
    const valid = buildValidYmd(zh[1]!, zh[2]!, zh[3]!)
    if (valid) return valid
  }

  const iso = text.match(/(?<![0-9])(20[23]\d)[-/.](\d{1,2})[-/.](\d{1,2})(?![0-9])/)
  if (iso) {
    const valid = buildValidYmd(iso[1]!, iso[2]!, iso[3]!)
    if (valid) return valid
  }

  const enMonFirst = text.match(
    /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t|tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2}),?\s+(20[23]\d)\b/i
  )
  if (enMonFirst) {
    const m = EN_MONTHS[enMonFirst[1]!.toLowerCase()]
    if (m) {
      const valid = buildValidYmd(enMonFirst[3]!, m, enMonFirst[2]!)
      if (valid) return valid
    }
  }

  const enDayFirst = text.match(
    /\b(\d{1,2})\s+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t|tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?,?\s+(20[23]\d)\b/i
  )
  if (enDayFirst) {
    const m = EN_MONTHS[enDayFirst[2]!.toLowerCase()]
    if (m) {
      const valid = buildValidYmd(enDayFirst[3]!, m, enDayFirst[1]!)
      if (valid) return valid
    }
  }

  const urlMatch = url.match(/\/(20[23]\d)[/-](\d{2})[/-](\d{2})(?:\/|$|[?#_-])/)
  if (urlMatch) {
    const valid = buildValidYmd(urlMatch[1]!, urlMatch[2]!, urlMatch[3]!)
    if (valid) return valid
  }

  return null
}

const RESELLER_AD_RE =
  /代过|小店.*(?:供货|发货|上新)|人工发货|自动发货|自助发卡|自助下单|秒发货|发卡网?|有偿代充|正规代充|官方代充|靠谱代充|低价代开|付费代|包过.*包退|接单代|成品号(?:购买|批发|出售)|独享号(?:购买|出租)|合租车位|车位招人|\d+\s*[rR元刀]\s*出|需要的私|带价私|银河录像局|奈飞小铺|环球巴士|\b(?:daichong|faka)\w*|私信(?:购买|下单|报价|上车)|加微(?:信)?|vx[:：]|wx[:：]|库存有限.*(?:搞定|下单|私)|联系(?:客服|掌柜)下单|到货了.{0,12}限量|卖完就没了|限量.{0,12}兑换|免绑卡直接兑换|只到了一批|🛒|\bprompt\s+mastery\s+guide\b/i

const HARD_NOISE_RE =
  /(?:\bonlyfans\b|\bnsfw\b|\bporn(?:hub)?\b|\bhentai\b|\bairdrop\b|\bpresale\b|pump\.fun|\bCA:\s*0x[a-f0-9]{6,}|色情|福利姬|约炮|\bgemini:\/\/|\bgemini\s+capsule\b)/i

const BLOCKED_GUIDE_PATH_RE = /\/(?:intl|webhp|sign_in|login|signin|auth)\b/i
const BLOCKED_GUIDE_HOSTS = [
  'baike.baidu.com', 'hanyu.baidu.com', 'dict.baidu.com', 'zdic.net', 'stargazers.cn',
  'codekk.com', 'stringers.io', 'kkgithub.com', 'bgithub.xyz', 'dgithub.xyz',
  'gitclone.com', 'githubfast.com', 'gitcode.net', 'blog.gitcode.com',
  'bk.taobao.com', 'goods.taobao.com'
]

const CONTENT_FARM_HOSTS = [
  'csdn.net', 'jb51.net', '51cto.com', 'php.cn', 'w3cschool.cn',
  'tutorialspoint.com', 'javatpoint.com', 'geeksforgeeks.org'
]

const COURSE_LEAD_SPAM_RE =
  /评论区扣\s*6|私信领资料|免费领取全套视频|加\s*[vV]领资料|加微信领|3天精通|速成班报名/i

const OFFICIAL_CURATED_LEARN_HOSTS = [
  'roadmap.sh', 'developer.mozilla.org', 'learn.microsoft.com', 'react.dev', 'vuejs.org',
  'doc.rust-lang.org', 'rust-lang.org', 'go.dev', 'typescriptlang.org', 'python.org',
  'nextjs.org', 'vite.dev', 'kubernetes.io', 'pytorch.org', 'huggingface.co', 'karpathy.ai',
  'missing.csail.mit.edu', 'ocw.mit.edu', 'cs50.harvard.edu', 'refactoring.guru',
  'ruanyifeng.com', 'wangdoc.com', 'hello-algo.com'
]

function normalizeUrlHostname(rawUrl: string): string | null {
  try {
    return new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return null
  }
}

export function isCourseLeadSpamText(text: string): boolean {
  return Boolean(text) && COURSE_LEAD_SPAM_RE.test(text)
}

/** 识别典型 SEO 内容农场域名与低质卖课引流话术（不拦截独立博客、掘金、V2EX、Linux.do）。 */
export function isContentFarmOrCourseSpam(url: string, text = ''): boolean {
  const host = normalizeUrlHostname(url)
  if (host && CONTENT_FARM_HOSTS.some((d) => host === d || host.endsWith(`.${d}`))) return true
  return isCourseLeadSpamText(text)
}

/** 识别官方文档与公认硬核学习源域名。 */
export function isOfficialOrCuratedLearnHost(url: string): boolean {
  const host = normalizeUrlHostname(url)
  if (!host) return false
  if (CONTENT_FARM_HOSTS.some((d) => host === d || host.endsWith(`.${d}`))) return false
  if (OFFICIAL_CURATED_LEARN_HOSTS.some((d) => host === d || host.endsWith(`.${d}`))) return true
  return /^(?:docs|developer|developers)\.[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host)
}

export function isResellerOrAd(text: string): boolean {
  return RESELLER_AD_RE.test(text)
}

export function isHardNoise(text: string): boolean {
  return HARD_NOISE_RE.test(text)
}

export function parseGoogleNewsRssTitle(rawTitle: string): { title: string; media: string | null } {
  const cleaned = cleanText(decodeEntities(rawTitle))
  const idx = cleaned.lastIndexOf(' - ')
  if (idx > 4 && idx < cleaned.length - 3) {
    return {
      title: cleaned.slice(0, idx).trim(),
      media: cleaned.slice(idx + 3).trim()
    }
  }
  return { title: cleaned, media: null }
}

/** 限制单一媒体/站点在检索结果中的刷屏条数（如 SEO 对比软文霸屏），同时在冷门查询不足 minKeep 条时温和补齐。 */
export function capSearchItemsPerSource<T extends { sourceName: string; url: string }>(
  items: T[],
  options: { maxPerSource?: number; maxTotal?: number; minKeep?: number } = {}
): T[] {
  const maxPerSource = Math.max(1, options.maxPerSource ?? 2)
  const maxTotal = Math.max(1, options.maxTotal ?? 18)
  const minKeep = Math.max(0, Math.min(maxTotal, options.minKeep ?? 6))

  const getKey = (item: T): string => {
    const src = item.sourceName.trim().toLowerCase()
    if (src && src !== '国内新闻' && src !== 'ai 联网') return src
    try {
      return new URL(item.url).hostname.toLowerCase().replace(/^www\./, '')
    } catch {
      return src || item.url
    }
  }

  const counts = new Map<string, number>()
  const kept: T[] = []
  const overflow: T[] = []
  for (const item of items) {
    const key = getKey(item)
    const count = counts.get(key) ?? 0
    if (count < maxPerSource) {
      counts.set(key, count + 1)
      kept.push(item)
      if (kept.length >= maxTotal) break
    } else {
      overflow.push(item)
    }
  }

  if (kept.length < minKeep && overflow.length > 0) {
    for (const item of overflow) {
      kept.push(item)
      if (kept.length >= minKeep) break
    }
  }
  return kept
}

export function buildTimeout(ms: number, signal?: AbortSignal): AbortSignal {
  const timer = AbortSignal.timeout(ms)
  return signal ? AbortSignal.any([signal, timer]) : timer
}

export function makeItemId(channel: KeywordSearchChannel, url: string): string {
  return `${channel}-${sha256Hex(url).slice(0, 12)}`
}

export function extractTagsFromText(text: string): string[] {
  const tags = new Set<string>()
  for (const tag of text.match(
    /(?:Gemini|Google AI Pro|ChatGPT|OpenAI|Claude|Cursor|DeepSeek|通义千问|Qwen|豆包|智谱|Kimi|MiniMax|学生认证|SheerID|土耳其|日区|尼日利亚|优惠|免费)/gi
  ) ?? []) {
    if (tags.size < 4) tags.add(tag)
  }
  return [...tags]
}

export function isGuideUrlBlocked(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl)
    const host = parsed.hostname.toLowerCase()
    if (BLOCKED_GUIDE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return true
    if (parsed.pathname === '' || parsed.pathname === '/') return true
    if (BLOCKED_GUIDE_PATH_RE.test(parsed.pathname)) return true
    return false
  } catch {
    return true
  }
}

function matchesGuideQuery(text: string, query: string): boolean {
  const lower = text.toLowerCase()
  const terms = query
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 2)
  if (terms.length === 0) return true
  return terms.some((t) => lower.includes(t.toLowerCase()))
}

export async function runXSearchChannel(params: {
  plan: KeywordSearchPlan
  keywords?: string[]
  xSort: 'top' | 'live'
  timeRange: KeywordSearchTimeRange
  dataDir: string
  credentials: PlatformCredentialService
  loginService?: PlatformLoginService
  xAccounts?: XAccountService
  xScheduler?: XAccountScheduler
  db?: Db
  xSearchApi?: XSearchApiConfigService
  resolvedModelConfig?: ResolvedModelConfig | null
  signal?: AbortSignal
}): Promise<{
  stat: KeywordSearchChannelStat
  items: KeywordSearchItem[]
  xStatus: KeywordSearchXStatus
  warnings: string[]
}> {
  const {
    plan,
    keywords = [],
    xSort,
    timeRange,
    dataDir,
    credentials,
    loginService,
    xAccounts,
    xScheduler,
    db,
    xSearchApi,
    resolvedModelConfig,
    signal
  } = params

  if (!plan.xZhQuery && !plan.xEnQuery) {
    return {
      stat: {
        channel: 'x',
        label: CHANNEL_LABELS.x,
        status: 'skipped',
        count: 0,
        message: '未启用 X 检索'
      },
      items: [],
      xStatus: 'skipped',
      warnings: []
    }
  }

  const apiCfg = xSearchApi?.resolve()
  const allowCookie = apiCfg?.allowLocalCookieFallback === true

  // 默认走无号安全通道（关注博主库 + site:x.com 网页补搜），仅当显式开启本地 Cookie 兜底时才触碰账号池
  if (!allowCookie) {
    return runXChannelAccountFree({
      plan,
      keywords,
      timeRange,
      ...(db ? { db } : {}),
      ...(xSearchApi ? { xSearchApi } : {}),
      ...(resolvedModelConfig !== undefined ? { resolvedModelConfig } : {}),
      ...(signal ? { signal } : {})
    })
  }

  const tab = xSort === 'live' ? 'live' : 'top'
  const cutoff = timeRangeCutoffDate(timeRange)
  const withSince = (q: string) =>
    cutoff && !/\bsince:/i.test(q) ? `${q} since:${formatYmd(cutoff)}` : q
  const sources: GlobalHotSource[] = []

  if (plan.xZhQuery) {
    sources.push({
      id: 'kw-x-zh',
      name: 'X 中文检索',
      platform: 'x',
      kind: 'x',
      categoryHint: 'ai',
      url: `https://x.com/search?q=${encodeURIComponent(withSince(plan.xZhQuery))}&src=typed_query&f=${tab}`,
      enabled: true,
      requiresXAuth: true,
      lastRunAt: null,
      lastStatus: null,
      lastError: null
    })
  }
  if (plan.xEnQuery) {
    sources.push({
      id: 'kw-x-en',
      name: 'X 英文检索',
      platform: 'x',
      kind: 'x',
      categoryHint: 'ai',
      url: `https://x.com/search?q=${encodeURIComponent(withSince(plan.xEnQuery))}&src=typed_query&f=${tab}`,
      enabled: true,
      requiresXAuth: true,
      lastRunAt: null,
      lastStatus: null,
      lastError: null
    })
  }

  const res = await captureXHot({
    dataDir,
    credentials,
    ...(loginService ? { loginService } : {}),
    ...(xAccounts ? { xAccounts } : {}),
    ...(xScheduler ? { xScheduler } : {}),
    sources,
    ...(signal ? { signal } : {})
  })

  const items: KeywordSearchItem[] = []
  for (const c of res.candidates) {
    if (/\/i\/trending\//i.test(c.url)) continue
    const combined = cleanText(`${c.title} ${c.summary}`)
    if (isHardNoise(combined) || combined.length < 10) continue
    if (keywords.length > 0 && !matchesQueryRelevance(`${combined} ${c.author ?? ''}`, keywords).relevant) {
      continue
    }
    const url = normalizeGlobalUrl(c.url)
    items.push({
      id: makeItemId('x', url),
      channel: 'x',
      sourceName: c.sourceName,
      region: 'overseas',
      title: c.title,
      zhBrief: null,
      summary: c.summary,
      url,
      author: c.author ? c.author.replace(/^@+/, '').trim() || null : null,
      publishedAt: c.publishedAt,
      metrics: c.metrics,
      isAdOrReseller: isResellerOrAd(combined),
      tags: extractTagsFromText(combined)
    })
  }

  if (items.length === 0 && !signal?.aborted) {
    const fallback = await runXChannelAccountFree({
      plan,
      keywords,
      timeRange,
      ...(db ? { db } : {}),
      ...(xSearchApi ? { xSearchApi } : {}),
      ...(resolvedModelConfig !== undefined ? { resolvedModelConfig } : {}),
      ...(signal ? { signal } : {})
    })
    return {
      ...fallback,
      warnings: [...res.warnings, ...fallback.warnings]
    }
  }

  return {
    stat: {
      channel: 'x',
      label: CHANNEL_LABELS.x,
      status: 'ok',
      count: items.length,
      message: null
    },
    items,
    xStatus: res.xStatus,
    warnings: res.warnings
  }
}

export async function runDomesticNewsChannel(
  query: string | null,
  timeRange: KeywordSearchTimeRange = '30d',
  signal?: AbortSignal
): Promise<{ stat: KeywordSearchChannelStat; items: KeywordSearchItem[] }> {
  if (!query) {
    return {
      stat: {
        channel: 'domestic_news',
        label: CHANNEL_LABELS.domestic_news,
        status: 'skipped',
        count: 0,
        message: '当前范围未启用国内新闻'
      },
      items: []
    }
  }

  try {
    const timedQuery =
      timeRange !== 'all' && !/\bwhen:\d+[hd]\b/i.test(query)
        ? `${query} when:${Math.max(1, Math.round(TIME_RANGE_HOURS[timeRange] / 24))}d`
        : query
    const url = `https://news.google.com/rss/search?q=${encodeURIComponent(timedQuery)}&hl=zh-CN&gl=CN&ceid=CN:zh-Hans`
    const res = await proxyFetch(
      url,
      {
        headers: { 'user-agent': UA, accept: 'application/rss+xml, application/xml, text/xml' },
        signal: buildTimeout(HTTP_TIMEOUT_MS, signal)
      },
      { mode: 'auto' }
    )
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const xml = await res.text()
    const parsed = parseFeed(xml)

    const rawItems: KeywordSearchItem[] = parsed.slice(0, 35).map((entry) => {
      const { title, media } = parseGoogleNewsRssTitle(entry.title)
      const normalizedUrl = normalizeGlobalUrl(entry.url)
      return {
        id: makeItemId('domestic_news', normalizedUrl),
        channel: 'domestic_news',
        sourceName: media ? `国内新闻 · ${media}` : '国内新闻',
        region: 'domestic',
        title,
        zhBrief: null,
        summary: cleanText(stripHtml(entry.content || '')).slice(0, 280),
        url: normalizedUrl,
        author: media,
        publishedAt: entry.publishedAt,
        metrics: {},
        isAdOrReseller: isResellerOrAd(title),
        tags: extractTagsFromText(title)
      }
    })
    const items = capSearchItemsPerSource(rawItems, {
      maxPerSource: 2,
      maxTotal: 18,
      minKeep: 6
    })

    return {
      stat: {
        channel: 'domestic_news',
        label: CHANNEL_LABELS.domestic_news,
        status: items.length > 0 ? 'ok' : 'empty',
        count: items.length,
        message: items.length > 0 ? null : '未检索到近期国内报道'
      },
      items
    }
  } catch (error) {
    return {
      stat: {
        channel: 'domestic_news',
        label: CHANNEL_LABELS.domestic_news,
        status: 'failed',
        count: 0,
        message: error instanceof Error ? error.message : '国内新闻检索失败'
      },
      items: []
    }
  }
}

export async function runZhGuidesChannel(
  query: string | null,
  timeRange: KeywordSearchTimeRange = '30d',
  signal?: AbortSignal,
  resolvedModelConfig?: ResolvedModelConfig | null,
  intent?: KeywordSearchIntent
): Promise<{ stat: KeywordSearchChannelStat; items: KeywordSearchItem[] }> {
  if (!query) {
    return {
      stat: { channel: 'zh_guides', label: CHANNEL_LABELS.zh_guides, status: 'skipped', count: 0, message: '当前范围未启用中文攻略' },
      items: []
    }
  }

  try {
    const bingFilter =
      timeRange === '24h'
        ? '&filters=ex1%3a%22ez1%22'
        : timeRange === '7d'
          ? '&filters=ex1%3a%22ez2%22'
          : timeRange === '30d' && intent !== 'learn'
            ? '&filters=ex1%3a%22ez3%22'
            : ''
    const engineQuery = buildCompactCommunityQuery(query, 4) || query
    const fetchBing = async () => {
      const r = await proxyFetch(
        `https://cn.bing.com/search?q=${encodeURIComponent(engineQuery)}${bingFilter}`,
        { headers: { 'user-agent': UA, 'accept-language': 'zh-CN,zh;q=0.9' }, signal: buildTimeout(HTTP_TIMEOUT_MS, signal) },
        { mode: 'auto' }
      )
      return r.ok ? parseBingHtml(await r.text()) : []
    }
    const fetchSogou = async () => {
      const r = await proxyFetch(
        `https://www.sogou.com/web?query=${encodeURIComponent(engineQuery)}`,
        { headers: { 'user-agent': UA, 'accept-language': 'zh-CN,zh;q=0.9' }, signal: buildTimeout(HTTP_TIMEOUT_MS, signal) },
        { mode: 'auto' }
      )
      return r.ok ? parseSogouHtml(await r.text()) : []
    }

    const [directCommunityItems, communityHits, bingHits, sogouHits] = await Promise.all([
      searchDirectZhCommunities(query, signal).catch(() => []),
      fetchCommunityGuideHints(query, signal, intent).catch(() => []),
      fetchBing().catch(() => []),
      fetchSogou().catch(() => [])
    ])

    const deduped = new Map<string, KeywordSearchItem>()
    for (const directItem of directCommunityItems) {
      if (!isGuideUrlBlocked(directItem.url) && !deduped.has(directItem.url)) {
        deduped.set(directItem.url, directItem)
      }
      if (deduped.size >= 12) break
    }
    const appendGuideHits = (
      hits: Array<{ title: string; url: string; snippet: string; sourceName: string; publishedAt?: string | null }>
    ) => {
      const ordered =
        intent === 'learn'
          ? [...hits].sort((a, b) => {
              const rank = (h: { url: string; title: string; snippet: string }) =>
                isOfficialOrCuratedLearnHost(h.url)
                  ? 0
                  : isContentFarmOrCourseSpam(h.url, `${h.title} ${h.snippet}`)
                    ? 2
                    : 1
              return rank(a) - rank(b)
            })
          : hits
      for (const hit of ordered) {
        const url = normalizeGlobalUrl(hit.url)
        if (isGuideUrlBlocked(url) || deduped.has(url)) continue
        const combined = cleanText(`${hit.title} ${hit.snippet}`)
        if (isHardNoise(combined) || !matchesGuideQuery(combined, query)) continue
        deduped.set(url, {
          id: makeItemId('zh_guides', url),
          channel: 'zh_guides',
          sourceName: hit.sourceName ? `中文攻略 · ${hit.sourceName}` : '中文攻略',
          region: 'domestic',
          title: cleanText(hit.title),
          zhBrief: null,
          summary: cleanText(hit.snippet).slice(0, 280),
          url,
          author: null,
          publishedAt: hit.publishedAt ?? inferExactDateFromTextOrUrl(combined, url),
          metrics: {},
          isAdOrReseller: isResellerOrAd(combined) || (intent === 'learn' && isCourseLeadSpamText(combined)),
          tags: extractTagsFromText(combined)
        })
        if (deduped.size >= 12) break
      }
    }

    appendGuideHits([...communityHits, ...sogouHits, ...bingHits])

    // Bing/搜狗/直连社区几乎无命中时才调用网关内置 web_search 短超时补搜，避免与 web 通道争抢网关带宽
    if (deduped.size < 2 && resolvedModelConfig && llmWebSearchProvider.isAvailable(resolvedModelConfig) && !signal?.aborted) {
      try {
        const webQuery = intent === 'learn' ? `${query} 官方文档 路线 教程` : `${query} 攻略 教程 2026`
        const webHits = await llmWebSearchProvider.search(webQuery, {
          limit: 6,
          signal: buildTimeout(8_000, signal),
          config: resolvedModelConfig
        })
        appendGuideHits(webHits)
      } catch {
        // 忽略网关联网补搜失败
      }
    }

    const items = await enrichMissingDates([...deduped.values()], 5, signal)
    return {
      stat: {
        channel: 'zh_guides',
        label: CHANNEL_LABELS.zh_guides,
        status: items.length > 0 ? 'ok' : 'empty',
        count: items.length,
        message: items.length > 0 ? null : '未找到匹配的实操攻略页'
      },
      items
    }
  } catch (error) {
    return {
      stat: {
        channel: 'zh_guides',
        label: CHANNEL_LABELS.zh_guides,
        status: 'failed',
        count: 0,
        message: error instanceof Error ? error.message : '中文攻略检索失败'
      },
      items: []
    }
  }
}

export { runGithubChannel, runHnChannel } from './dev-channels.js'
