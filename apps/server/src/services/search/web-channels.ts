import type {
  KeywordSearchChannel,
  KeywordSearchChannelStat,
  KeywordSearchIntent,
  KeywordSearchItem,
  KeywordSearchScope,
  KeywordSearchTimeRange
} from '@goodnews/contracts'
import { proxyFetch } from '../../infra/net/proxy.js'
import { llmWebSearchProvider } from '../diagnosis/search-providers/llm-web-search.js'
import { parseBingHtml, parseSogouHtml, type SearchHit } from '../diagnosis/search.js'
import { normalizeGlobalUrl, sha256Hex } from '../hot/triage/layer1-clean.js'
import { cleanText, decodeEntities, stripHtml } from '../ingest/clean.js'
import { parseFeed } from '../ingest/rss.js'
import type { ResolvedModelConfig } from '../model-config/service.js'
import {
  extractTagsFromText,
  inferExactDateFromTextOrUrl,
  isContentFarmOrCourseSpam,
  isCourseLeadSpamText,
  isGuideUrlBlocked,
  isHardNoise,
  isOfficialOrCuratedLearnHost,
  isResellerOrAd,
  parseGoogleNewsRssTitle
} from './channels.js'
import { matchesQueryRelevance } from './planner.js'

export {
  getRedditCooldownUntilForTest,
  inferRedditSubredditsForQuery,
  parseArcticShiftSearchPosts,
  parseRedditSearchPayload,
  resetRedditCircuitBreakerForTest,
  runRedditChannel,
  type RedditChannelOverrides
} from './reddit-channel.js'

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const AI_WEB_TIMEOUT_MS = 12_000
const PUBLIC_WEB_TIMEOUT_MS = 8_000
const WEB_DATE_PROBE_TIMEOUT_MS = 3_200
const WEB_DATE_PROBE_MAX_BYTES = 65_536
const WEB_DATE_PROBE_TOP_N = 8

function buildTimeout(ms: number, signal?: AbortSignal): AbortSignal {
  const timer = AbortSignal.timeout(ms)
  return signal ? AbortSignal.any([signal, timer]) : timer
}

function makeItemId(channel: KeywordSearchChannel, url: string): string {
  return `${channel}-${sha256Hex(url).slice(0, 12)}`
}

async function fetchGoogleNewsHits(
  query: string,
  lang: 'en' | 'zh',
  signal?: AbortSignal
): Promise<Array<{ hit: SearchHit; region: 'overseas' | 'domestic' }>> {
  const params =
    lang === 'en' ? 'hl=en-US&gl=US&ceid=US:en' : 'hl=zh-CN&gl=CN&ceid=CN:zh-Hans'
  const res = await proxyFetch(
    `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&${params}`,
    {
      headers: { 'user-agent': UA, accept: 'application/rss+xml, application/xml, text/xml' },
      signal: buildTimeout(PUBLIC_WEB_TIMEOUT_MS, signal)
    },
    { mode: 'auto' }
  )
  if (!res.ok) return []
  const parsed = parseFeed(await res.text())
  return parsed.slice(0, 8).map((entry) => {
    const { title, media } = parseGoogleNewsRssTitle(entry.title)
    return {
      region: lang === 'en' ? 'overseas' : 'domestic',
      hit: {
        title,
        url: entry.url,
        snippet: cleanText(stripHtml(entry.content || '')).slice(0, 260),
        sourceName: media ?? (lang === 'en' ? 'Google News' : '谷歌新闻'),
        sourceTier: 'media',
        publishedAt: entry.publishedAt
      }
    }
  })
}

async function fetchSogouSupplementHits(query: string, signal?: AbortSignal): Promise<SearchHit[]> {
  const res = await proxyFetch(
    `https://www.sogou.com/web?query=${encodeURIComponent(query)}`,
    {
      headers: { 'user-agent': UA, 'accept-language': 'zh-CN,zh;q=0.9' },
      signal: buildTimeout(PUBLIC_WEB_TIMEOUT_MS, signal)
    },
    { mode: 'auto' }
  )
  return res.ok ? parseSogouHtml(await res.text()) : []
}

const PRIVATE_HOST_RE =
  /^(?:localhost|0\.0\.0\.0|\[::1\]|127\.|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.)/i

function isSafePublicProbeUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
    const host = parsed.hostname.toLowerCase()
    if (PRIVATE_HOST_RE.test(host) || host.endsWith('.local')) return false
    return !/\.(?:pdf|zip|gz|tar|png|jpe?g|gif|webp|svg|mp4|mp3|exe|dmg)$/i.test(parsed.pathname)
  } catch {
    return false
  }
}

function normalizeProbedDateValue(rawVal: string, url = ''): string | null {
  const trimmed = decodeEntities(rawVal).trim()
  if (!trimmed) return null
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(trimmed)) {
    const parsed = new Date(trimmed)
    const year = parsed.getUTCFullYear()
    if (!Number.isNaN(parsed.getTime()) && year >= 2020 && year <= 2032) return parsed.toISOString()
  }
  return inferExactDateFromTextOrUrl(trimmed, url)
}

/** 从网页前 ~64KB HTML 片段中提取真实发布日期（Meta / JSON-LD / <time> / 正文精确日期）。 */
export function extractPublishedDateFromHtmlSnippet(html: string, url = ''): string | null {
  if (!html) return null
  const headSlice = html.slice(0, WEB_DATE_PROBE_MAX_BYTES)
  const metaNameRe =
    /\b(?:property|name|itemprop)\s*=\s*["'](?:article:published_time|og:published_time|pubdate|publishdate|publish_date|date|dc\.date(?:\.issued)?|parsely-pub-date|sailthru\.date)["']/i
  const metaContentRe = /\bcontent\s*=\s*["']([^"']{6,64})["']/i

  for (const match of headSlice.matchAll(/<meta\b[^>]{1,360}>/gi)) {
    if (!metaNameRe.test(match[0])) continue
    const contentMatch = match[0].match(metaContentRe)
    const normalized = contentMatch?.[1] ? normalizeProbedDateValue(contentMatch[1], url) : null
    if (normalized) return normalized
  }

  for (const m of headSlice.matchAll(/"(?:datePublished|dateCreated)"\s*:\s*"([^"\\]{6,64})"/gi)) {
    const normalized = m[1] ? normalizeProbedDateValue(m[1], url) : null
    if (normalized) return normalized
  }

  for (const m of headSlice.matchAll(/<time\b[^>]*\bdatetime\s*=\s*["']([^"']{6,64})["']/gi)) {
    const normalized = m[1] ? normalizeProbedDateValue(m[1], url) : null
    if (normalized) return normalized
  }

  const visibleHeader = cleanText(
    stripHtml(
      headSlice.slice(0, 16_384).replace(/<(?:script|style)[\s\S]*?<\/(?:script|style)>/gi, ' ')
    )
  )
  return inferExactDateFromTextOrUrl(visibleHeader, url)
}

async function readResponsePrefixUtf8(
  res: Awaited<ReturnType<typeof proxyFetch>>,
  maxBytes: number
): Promise<string> {
  const reader = res.body?.getReader?.()
  if (!reader) return (await res.text()).slice(0, maxBytes)
  const decoder = new TextDecoder('utf-8', { fatal: false })
  let total = 0
  let out = ''
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read()
      if (done || !value) break
      const slice =
        total + value.byteLength > maxBytes ? value.subarray(0, maxBytes - total) : value
      out += decoder.decode(slice, { stream: true })
      total += slice.byteLength
    }
    out += decoder.decode()
  } finally {
    await reader.cancel().catch(() => undefined)
  }
  return out
}

async function probeWebpagePublishedAt(url: string, signal?: AbortSignal): Promise<string | null> {
  if (!isSafePublicProbeUrl(url) || signal?.aborted) return null
  try {
    // 不发送 Range 头，避免 gzip/br 响应返回半截压缩流触发 Z_BUF_ERROR；readResponsePrefixUtf8 读满 64KB 后自动取消流
    const res = await proxyFetch(
      url,
      {
        headers: {
          'user-agent': UA,
          accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5'
        },
        signal: buildTimeout(WEB_DATE_PROBE_TIMEOUT_MS, signal)
      },
      { mode: 'auto' }
    )
    const contentType = (res.headers?.get?.('content-type') ?? '').toLowerCase()
    if (
      !res.ok ||
      (contentType &&
        !contentType.includes('html') &&
        !contentType.includes('xml') &&
        !contentType.includes('text/'))
    ) {
      await res.body?.cancel?.().catch(() => undefined)
      return null
    }
    return extractPublishedDateFromHtmlSnippet(
      await readResponsePrefixUtf8(res, WEB_DATE_PROBE_MAX_BYTES),
      url
    )
  } catch {
    return null
  }
}

/** 对缺失发布时间的网页/攻略条目并发轻量读取前 64KB HTML 提取真实发布日期。 */
export async function enrichMissingDates(
  items: KeywordSearchItem[],
  maxProbes = WEB_DATE_PROBE_TOP_N,
  signal?: AbortSignal
): Promise<void> {
  if (process.env.NODE_ENV === 'test' || signal?.aborted || items.length === 0) return
  const undatedTargets = items.filter((item) => item.publishedAt === null).slice(0, maxProbes)
  if (undatedTargets.length === 0) return
  await Promise.allSettled(
    undatedTargets.map(async (target) => {
      const probed = await probeWebpagePublishedAt(target.url, signal)
      if (probed) target.publishedAt = probed
    })
  )
}

export async function runAiWebSearchChannel(
  query: string,
  scope: KeywordSearchScope,
  _timeRange: KeywordSearchTimeRange,
  signal?: AbortSignal,
  resolvedModelConfig?: ResolvedModelConfig | null,
  keywords: string[] = [],
  intent?: KeywordSearchIntent
): Promise<{ stat: KeywordSearchChannelStat; items: KeywordSearchItem[] }> {
  const tokens = cleanText(query).split(/\s+/).filter(Boolean)
  const compactQuery = tokens.slice(0, 10).join(' ')
  const webPrompt =
    intent === 'learn'
      ? tokens.length <= 3
        ? `${compactQuery} ${scope === 'domestic' ? '官方文档 路线 教程' : 'official documentation OR roadmap OR tutorial'}`
        : compactQuery
      : tokens.length <= 3
        ? `${compactQuery} ${scope === 'domestic' ? '攻略 官网' : 'official guide OR pricing'}`
        : compactQuery
  const enCompact = (compactQuery.match(/[A-Za-z0-9._+-]+/g) ?? []).slice(0, 6).join(' ')
  const hasCjk = /[\u4e00-\u9fff]/.test(compactQuery)
  const canUseLlmWeb = Boolean(
    resolvedModelConfig && llmWebSearchProvider.isAvailable(resolvedModelConfig)
  )

  const [llmRes, gnewsEnRes, gnewsZhRes, sogouRes] = await Promise.allSettled([
    canUseLlmWeb && resolvedModelConfig
      ? llmWebSearchProvider.search(webPrompt, {
          limit: 8,
          signal: buildTimeout(AI_WEB_TIMEOUT_MS, signal),
          config: resolvedModelConfig
        })
      : Promise.resolve([] as SearchHit[]),
    scope !== 'domestic' && enCompact
      ? fetchGoogleNewsHits(enCompact, 'en', signal)
      : Promise.resolve([]),
    scope !== 'overseas' || hasCjk
      ? fetchGoogleNewsHits(compactQuery, 'zh', signal)
      : Promise.resolve([]),
    scope !== 'overseas' || hasCjk
      ? fetchSogouSupplementHits(compactQuery, signal)
      : Promise.resolve([])
  ])

  const deduped = new Map<string, KeywordSearchItem>()
  const perSourceCounts = new Map<string, number>()
  const MAX_WEB_ITEMS_PER_SOURCE = 3
  const appendHit = (
    hit: {
      title: string
      url: string
      snippet: string
      sourceName: string
      publishedAt?: string | null
    },
    region: 'overseas' | 'domestic',
    strictRelevance: boolean
  ) => {
    if (deduped.size >= 14) return
    const url = normalizeGlobalUrl(hit.url)
    if (isGuideUrlBlocked(url) || deduped.has(url)) return
    const sourceKey =
      hit.sourceName?.trim().toLowerCase() ||
      (() => {
        try {
          return new URL(url).hostname.toLowerCase().replace(/^www\./, '')
        } catch {
          return url
        }
      })()
    if ((perSourceCounts.get(sourceKey) ?? 0) >= MAX_WEB_ITEMS_PER_SOURCE) return
    const combined = cleanText(`${hit.title} ${hit.snippet}`)
    if (isHardNoise(combined)) return
    if (strictRelevance && keywords.length > 0 && !matchesQueryRelevance(combined, keywords).relevant) {
      return
    }
    perSourceCounts.set(sourceKey, (perSourceCounts.get(sourceKey) ?? 0) + 1)
    deduped.set(url, {
      id: makeItemId('web', url),
      channel: 'web',
      sourceName: hit.sourceName ? `AI 联网 · ${hit.sourceName}` : 'AI 联网',
      region,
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
  }

  type AppendableHit = {
    title: string
    url: string
    snippet: string
    sourceName: string
    publishedAt?: string | null
  }
  const orderHitsForLearn = (list: readonly AppendableHit[]): AppendableHit[] =>
    intent === 'learn'
      ? [...list].sort((a, b) => {
          const score = (h: AppendableHit) =>
            isOfficialOrCuratedLearnHost(h.url)
              ? 0
              : isContentFarmOrCourseSpam(h.url, `${h.title} ${h.snippet}`)
                ? 2
                : 1
          return score(a) - score(b)
        })
      : [...list]

  if (llmRes.status === 'fulfilled') {
    for (const hit of orderHitsForLearn(llmRes.value))
      appendHit(hit, scope === 'domestic' ? 'domestic' : 'overseas', true)
  }
  if (gnewsEnRes.status === 'fulfilled') {
    for (const entry of gnewsEnRes.value) appendHit(entry.hit, entry.region, true)
  }
  if (gnewsZhRes.status === 'fulfilled') {
    for (const entry of gnewsZhRes.value) appendHit(entry.hit, entry.region, true)
  }
  if (sogouRes.status === 'fulfilled') {
    for (const hit of orderHitsForLearn(sogouRes.value)) appendHit(hit, 'domestic', true)
  }

  const items = [...deduped.values()]
  await enrichMissingDates(items, WEB_DATE_PROBE_TOP_N, signal)

  const llmErr =
    llmRes.status === 'rejected'
      ? llmRes.reason instanceof Error
        ? llmRes.reason.message
        : 'AI 联网超时'
      : null

  return {
    stat: {
      channel: 'web',
      label: 'AI 联网',
      status: items.length > 0 ? 'ok' : llmErr ? 'failed' : canUseLlmWeb ? 'empty' : 'skipped',
      count: items.length,
      message:
        items.length > 0
          ? null
          : llmErr ?? (canUseLlmWeb ? 'AI 联网未检索到有效页面' : '当前模型未启用内置联网能力')
    },
    items
  }
}

const COMMUNITY_QUERY_FILLER_RE = /^(?:怎么|如何|现在|那个|最新|教程|攻略|推荐|汇总|一下|相关|什么)$/

/** 为 site: 社区搜索裁剪出核心 2-3 个检索词（保留首品牌/英文锚点词 + 中文主题词），避免长词串被搜索引擎 AND 判空。 */
export function buildCompactCommunityQuery(query: string, maxTerms = 3): string {
  const rawTokens = cleanText(query)
    .split(/[\s,，、;；]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2)
  if (rawTokens.length === 0) return cleanText(query)

  const seen = new Set<string>()
  const unique: string[] = []
  for (const token of rawTokens) {
    const key = token.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(token)
  }
  if (unique.length <= maxTerms) return unique.join(' ')

  const filtered = unique.filter((t) => !COMMUNITY_QUERY_FILLER_RE.test(t))
  const candidates = filtered.length >= 2 ? filtered : unique
  const selected: string[] = []
  const pick = (token: string | undefined) => {
    if (token && !selected.includes(token) && selected.length < maxTerms) {
      selected.push(token)
    }
  }

  // 优先保留第 1 个英文/产品名锚点词，再配 1~2 个中文核心意图词（如 套餐 / 白嫖 / 订阅），再补剩余高信号词
  const latinTokens = candidates.filter((t) => /[A-Za-z0-9]/.test(t))
  const cjkTokens = candidates.filter((t) => /[\u4e00-\u9fff]/.test(t) && !/[A-Za-z0-9]/.test(t))
  pick(latinTokens[0])
  pick(cjkTokens[0])
  if (maxTerms >= 3) {
    pick(cjkTokens[1] ?? latinTokens[1])
  }
  for (const token of candidates) {
    pick(token)
    if (selected.length >= maxTerms) break
  }
  return selected.join(' ')
}

/** 定向抓中文高信噪技术/羊毛社区（Linux.do / V2EX / 少数派；learn 模式补充掘金/阮一峰），补充中文攻略通道。 */
export async function fetchCommunityGuideHints(
  query: string,
  signal?: AbortSignal,
  intent?: KeywordSearchIntent
): Promise<SearchHit[]> {
  try {
    const compact = buildCompactCommunityQuery(query, 3)
    if (!compact) return []
    const sites =
      intent === 'learn'
        ? '(site:linux.do OR site:v2ex.com OR site:sspai.com OR site:juejin.cn OR site:ruanyifeng.com)'
        : '(site:linux.do OR site:v2ex.com OR site:sspai.com)'
    const q = `${compact} ${sites}`
    const r = await proxyFetch(
      `https://cn.bing.com/search?q=${encodeURIComponent(q)}`,
      {
        headers: { 'user-agent': UA, 'accept-language': 'zh-CN,zh;q=0.9' },
        signal: buildTimeout(10_000, signal)
      },
      { mode: 'auto' }
    )
    return r.ok ? parseBingHtml(await r.text()) : []
  } catch {
    return []
  }
}
