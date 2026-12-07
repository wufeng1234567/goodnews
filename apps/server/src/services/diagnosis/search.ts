import type { DiagnosisEntity, DiagnosisSourceTier } from '@goodnews/contracts'
import { proxyFetch } from '../../infra/net/proxy.js'
import type { ResolvedModelConfig } from '../model-config/service.js'
import {
  DeepSeekSearchError,
  fetchWithDeepSeek,
  searchWithDeepSeek
} from './deepseek-search.js'

export type SearchHit = {
  title: string
  url: string
  snippet: string
  sourceName: string
  sourceTier: DiagnosisSourceTier
  publishedAt?: string | null
}

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const DDG_ENDPOINT = 'https://html.duckduckgo.com/html/'
const BING_CN_ENDPOINT = 'https://cn.bing.com/search'
const BING_EN_ENDPOINT = 'https://www.bing.com/search'
const SOGOU_ENDPOINT = 'https://www.sogou.com/web'
const SEARCH_ATTEMPT_TIMEOUT_MS = 6_000
const MAX_HTML_BYTES = 2_000_000

const SOURCE_RULES: Array<[RegExp, string, DiagnosisSourceTier]> = [
  [/(^|\.)gov\.cn$/, '政府网站', 'official'],
  [/(^|\.)xinhuanet\.com$/, '新华网', 'official'],
  [/(^|\.)people\.com\.cn$/, '人民网', 'official'],
  [/(^|\.)cctv\.com$/, '央视网', 'official'],
  [/(^|\.)chinanews\.com\.cn$/, '中国新闻网', 'official'],
  [/(^|\.)gmw\.cn$/, '光明网', 'official'],
  [/(^|\.)ce\.cn$/, '中国经济网', 'official'],
  [/(^|\.)cri\.cn$/, '国际在线', 'official'],
  [/(^|\.)china\.com\.cn$/, '中国网', 'official'],
  [/(^|\.)cyol\.com$/, '中国青年网', 'official'],
  [/(^|\.)github\.com$/, 'GitHub', 'official'],
  [/(^|\.)huggingface\.co$/, 'HuggingFace', 'official'],
  [/(^|\.)openai\.com$/, 'OpenAI', 'official'],
  [/(^|\.)anthropic\.com$/, 'Anthropic', 'official'],
  [/(^|\.)deepmind\.google$/, 'DeepMind', 'official'],
  [/(^|\.)minimaxi\.com$|(^|\.)minimax\.io$/, 'MiniMax 官方', 'official'],
  [/(^|\.)deepseek\.com$/, 'DeepSeek', 'official'],
  [/(^|\.)ai\.meta\.com$/, 'Meta AI', 'official'],
  [/(^|\.)blog\.google$/, 'Google Blog', 'official'],
  [/(^|\.)nvidia\.com$/, 'NVIDIA', 'official'],
  [/(^|\.)arxiv\.org$/, 'arXiv', 'academic'],
  [/(^|\.)openreview\.net$/, 'OpenReview', 'academic'],
  [/(^|\.)cnki\.net$/, '中国知网', 'academic'],
  [/(^|\.)doi\.org$/, 'DOI', 'academic'],
  [/(^|\.)nature\.com$/, 'Nature', 'academic'],
  [/(^|\.)science\.org$/, 'Science', 'academic'],
  [/(^|\.)reuters\.com$/, '路透社', 'media'],
  [/(^|\.)apnews\.com$/, '美联社', 'media'],
  [/(^|\.)bbc\.com$|(^|\.)bbc\.co\.uk$/, 'BBC 新闻', 'media'],
  [/(^|\.)theguardian\.com$/, '卫报', 'media'],
  [/(^|\.)techcrunch\.com$/, 'TechCrunch', 'media'],
  [/(^|\.)theverge\.com$/, 'The Verge', 'media'],
  [/(^|\.)arstechnica\.com$/, 'Ars Technica', 'media'],
  [/(^|\.)36kr\.com$/, '36氪', 'media'],
  [/(^|\.)jiqizhixin\.com$/, '机器之心', 'media'],
  [/(^|\.)qbitai\.com$/, '量子位', 'media'],
  [/(^|\.)huxiu\.com$/, '虎嗅', 'media'],
  [/(^|\.)thepaper\.cn$/, '澎湃新闻', 'media'],
  [/(^|\.)caixin\.com$/, '财新', 'media'],
  [/(^|\.)jiemian\.com$/, '界面新闻', 'media'],
  [/(^|\.)sina\.com\.cn$|(^|\.)sina\.cn$/, '新浪', 'media'],
  [/(^|\.)163\.com$/, '网易', 'media'],
  [/(^|\.)qq\.com$/, '腾讯新闻', 'media'],
  [/(^|\.)sohu\.com$/, '搜狐', 'media'],
  [/(^|\.)ifeng\.com$/, '凤凰网', 'media']
]

const TIER_RANK: Record<DiagnosisSourceTier, number> = {
  official: 0,
  academic: 1,
  media: 2,
  other: 3
}

export function classifySource(url: string): { sourceName: string; sourceTier: DiagnosisSourceTier } {
  try {
    const hostname = new URL(url).hostname.replace(/^www\./, '')
    for (const [pattern, sourceName, sourceTier] of SOURCE_RULES) {
      if (pattern.test(hostname)) return { sourceName, sourceTier }
    }
    return { sourceName: hostname, sourceTier: 'other' }
  } catch {
    return { sourceName: '未知来源', sourceTier: 'other' }
  }
}

function decodeNumericEntity(raw: string, radix: 10 | 16): string {
  const code = Number.parseInt(raw, radix)
  if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return ''
  try {
    return String.fromCodePoint(code)
  } catch {
    return ''
  }
}

function decodeEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => decodeNumericEntity(hex, 16))
    .replace(/&#(\d+);/g, (_, dec: string) => decodeNumericEntity(dec, 10))
    .replace(/&nbsp;/g, ' ')
}

function stripTags(value: string): string {
  return decodeEntities(value.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
}

function resolveResultUrl(href: string): string | null {
  try {
    const absolute = href.startsWith('//') ? `https:${href}` : href
    const url = new URL(absolute)
    if (url.hostname.includes('duckduckgo.com')) {
      const target = url.searchParams.get('uddg')
      return target ? decodeURIComponent(target) : null
    }
    return url.toString()
  } catch {
    return null
  }
}

export function parseDuckDuckGoHtml(html: string): SearchHit[] {
  const blocks = html.split(/<div[^>]+class="[^"]*result__body[^"]*"/i).slice(1)
  const hits: SearchHit[] = []

  for (const block of blocks) {
    const anchor = block.match(
      /<a[^>]+class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i
    )
    if (!anchor) continue

    const url = resolveResultUrl(anchor[1] ?? '')
    if (!url) continue
    const title = stripTags(anchor[2] ?? '')
    if (!title) continue

    const snippetMatch = block.match(/class="result__snippet"[^>]*>([\s\S]*?)<\/a>/i)
    const snippet = snippetMatch ? stripTags(snippetMatch[1] ?? '') : ''
    const { sourceName, sourceTier } = classifySource(url)
    hits.push({ title, url, snippet, sourceName, sourceTier })
  }

  return hits
}

export function parseSogouHtml(html: string): SearchHit[] {
  const hits: SearchHit[] = []
  const pattern = /<h3[^>]*>\s*<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi

  for (const match of html.matchAll(pattern)) {
    const url = (match[1] ?? '').trim()
    if (!/^https?:\/\//i.test(url) || url.includes('sogou.com/link')) continue

    const title = stripTags(match[2] ?? '')
    if (!title) continue

    const { sourceName, sourceTier } = classifySource(url)
    hits.push({ title, url, snippet: title, sourceName, sourceTier })
  }

  return hits
}

async function searchSogou(query: string, signal: AbortSignal): Promise<SearchHit[]> {
  const response = await proxyFetch(`${SOGOU_ENDPOINT}?query=${encodeURIComponent(query)}`, {
    headers: {
      'user-agent': UA,
      accept: 'text/html,application/xhtml+xml',
      'accept-language': 'zh-CN,zh;q=0.9'
    },
    signal: attemptTimeout(signal)
  })

  if (!response.ok) throw new Error(`搜狗 HTTP ${response.status}`)
  const html = await response.text()
  if (!html.includes('<h3')) return []
  return parseSogouHtml(html).slice(0, 10)
}

function resolveBingResultUrl(rawHref: string): string | null {
  const unescaped = decodeEntities(rawHref).trim()
  if (!/^https?:\/\//i.test(unescaped)) return null
  if (!unescaped.includes('bing.com/ck/a')) return unescaped

  try {
    const encoded = new URL(unescaped).searchParams.get('u')
    if (!encoded || !encoded.startsWith('a1')) return null
    const base64 = encoded.slice(2).replace(/-/g, '+').replace(/_/g, '/')
    const pad = (4 - (base64.length % 4)) % 4
    const decoded = Buffer.from(base64 + '='.repeat(pad), 'base64').toString('utf8')
    return /^https?:\/\//i.test(decoded) ? decoded : null
  } catch {
    return null
  }
}

export function parseBingHtml(html: string): SearchHit[] {
  const blocks = html.split(/<li[^>]+class="[^"]*b_algo[^"]*"/i).slice(1)
  const hits: SearchHit[] = []

  for (const block of blocks) {
    const anchor = block.match(/<h2[^>]*>\s*<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i)
    if (!anchor) continue

    const url = resolveBingResultUrl(anchor[1] ?? '')
    if (!url) continue

    const title = stripTags(anchor[2] ?? '')
    if (!title) continue

    const snippetMatch = block.match(/<p[^>]*>([\s\S]*?)<\/p>/i)
    const snippet = snippetMatch ? stripTags(snippetMatch[1] ?? '') : ''
    const { sourceName, sourceTier } = classifySource(url)
    hits.push({ title, url, snippet, sourceName, sourceTier })
  }

  return hits
}

function attemptTimeout(signal: AbortSignal): AbortSignal {
  return AbortSignal.any([signal, AbortSignal.timeout(SEARCH_ATTEMPT_TIMEOUT_MS)])
}

function isEnglishQuery(query: string): boolean {
  return !/[\u4e00-\u9fff]/.test(query)
}

function simplifyBingQuery(query: string): string {
  const tokens = query.trim().split(/\s+/).filter(Boolean)
  const out: string[] = []
  const seen = new Set<string>()

  for (const token of tokens) {
    if (token.includes('site:') || token === 'OR' || token === '(' || token === ')') {
      out.push(token)
      continue
    }
    const expanded = token.replace(/([A-Za-z]{2,})-([A-Za-z0-9]+)/g, '$1 $2')
    for (const part of expanded.split(/\s+/)) {
      if (!part) continue
      const lower = part.toLowerCase()
      if (seen.has(lower)) continue
      seen.add(lower)
      out.push(part)
    }
  }

  return out.join(' ')
}

function countNonHomepage(hits: SearchHit[]): number {
  return hits.filter((hit) => !isHomepage(hit.url)).length
}

async function fetchBingEndpoint(
  endpoint: string,
  query: string,
  langHeader: string,
  signal: AbortSignal
): Promise<SearchHit[]> {
  const response = await proxyFetch(
    `${endpoint}?q=${encodeURIComponent(query)}`,
    {
      headers: {
        'user-agent': UA,
        accept: 'text/html,application/xhtml+xml',
        'accept-language': langHeader
      },
      signal: attemptTimeout(signal)
    },
    { mode: 'auto' }
  )

  if (!response.ok) throw new Error(`Bing HTTP ${response.status}`)
  const html = await response.text()
  if (!html.includes('b_algo')) return []
  return parseBingHtml(html).slice(0, 10)
}

async function searchBing(query: string, signal: AbortSignal): Promise<SearchHit[]> {
  const endpoints: Array<[string, string]> = isEnglishQuery(query)
    ? [
        [BING_EN_ENDPOINT, 'en-US,en;q=0.9'],
        [BING_CN_ENDPOINT, 'zh-CN,zh;q=0.9']
      ]
    : [
        [BING_CN_ENDPOINT, 'zh-CN,zh;q=0.9'],
        [BING_EN_ENDPOINT, 'en-US,en;q=0.9']
      ]

  const simplified = simplifyBingQuery(query)
  const candidates =
    simplified && simplified.toLowerCase() !== query.trim().toLowerCase()
      ? [query, simplified]
      : [query]

  let best: SearchHit[] = []
  let bestNonHome = -1
  let lastError: unknown = null
  let anyOk = false

  for (const candidate of candidates) {
    for (const [endpoint, lang] of endpoints) {
      if (signal.aborted) break
      try {
        const hits = await fetchBingEndpoint(endpoint, candidate, lang, signal)
        anyOk = true
        const nonHome = countNonHomepage(hits)
        if (nonHome >= 2) return hits
        if (hits.length > 0 && (nonHome > bestNonHome || (nonHome === bestNonHome && hits.length > best.length))) {
          best = hits
          bestNonHome = nonHome
        }
      } catch (error) {
        lastError = error
      }
    }
  }

  if (best.length === 0 && !anyOk && lastError) throw lastError
  return best
}

async function searchDuckDuckGo(query: string, signal: AbortSignal): Promise<SearchHit[]> {
  const isEn = isEnglishQuery(query)
  const response = await proxyFetch(
    DDG_ENDPOINT,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'user-agent': UA,
        accept: 'text/html,application/xhtml+xml'
      },
      body: new URLSearchParams({ q: query, kl: isEn ? 'us-en' : 'cn-zh' }).toString(),
      signal: attemptTimeout(signal)
    },
    { mode: 'auto' }
  )

  if (!response.ok) throw new Error(`DuckDuckGo HTTP ${response.status}`)
  const html = await response.text()
  if (!html.includes('result__a')) return []
  return parseDuckDuckGoHtml(html).slice(0, 10)
}

export function buildManualSearchLinks(
  keywords: string[]
): Array<{ label: string; url: string }> {
  const keyword = keywords.slice(0, 5).join(' ').slice(0, 80)
  if (!keyword) return []
  const encode = encodeURIComponent

  return [
    {
      label: '中国政府网站内搜索',
      url: `https://sousuo.www.gov.cn/sousuo/search.shtml?code=17da70961a7&searchWord=${encode(keyword)}`
    },
    {
      label: '人民网站内搜索',
      url: `http://search.people.cn/s/?keyword=${encode(keyword)}`
    },
    {
      label: 'Bing 搜索',
      url: `https://cn.bing.com/search?q=${encode(keyword)}`
    }
  ]
}

export async function searchWeb(query: string, signal: AbortSignal): Promise<SearchHit[]> {
  let lastError: unknown = null
  const attempts = isEnglishQuery(query)
    ? [searchBing, searchDuckDuckGo]
    : [searchBing, searchSogou, searchDuckDuckGo]

  for (const attempt of attempts) {
    if (signal.aborted) break
    try {
      const hits = await attempt(query, signal)
      if (hits.length > 0) return hits
    } catch (error) {
      lastError = error
    }
  }

  if (lastError) throw lastError
  return []
}

function isHomepage(url: string): boolean {
  try {
    const pathname = new URL(url).pathname
    return pathname === '' || pathname === '/'
  } catch {
    return true
  }
}

function isRelevantHit(hit: SearchHit, keywords: string[]): boolean {
  const text = `${hit.title} ${hit.snippet}`
  return keywords.some((keyword) => keyword.length >= 2 && text.includes(keyword))
}

/** 旧的单函数检索遗留类型，仅 searchPrimarySources（未接线）使用；新链路见 search-providers/。 */
export type LegacySearchProviderId = 'deepseek-search' | 'html' | 'none'

export async function searchPrimarySources(
  parsed: { entities: DiagnosisEntity[]; claims: Array<{ text: string }> },
  signal: AbortSignal,
  config?: ResolvedModelConfig
): Promise<{
  hits: SearchHit[]
  degraded: boolean
  message: string | null
  provider: LegacySearchProviderId
}> {
  const entityKeywords = parsed.entities
    .filter((entity) => entity.type !== 'time')
    .map((entity) => entity.name)

  const keywords =
    entityKeywords.length >= 2
      ? entityKeywords
      : [...entityKeywords, ...parsed.claims.slice(0, 2).map((claim) => claim.text.slice(0, 30))]

  const keyword = keywords.slice(0, 5).join(' ').slice(0, 120)
  if (!keyword) {
    return {
      hits: [],
      degraded: true,
      message: '没有可检索的实体或陈述',
      provider: 'none'
    }
  }

  let deepseekMessage: string | null = null

  if (config) {
    try {
      const results = await searchWithDeepSeek(keyword, config, signal, 8)
      const hits = results
        .map((item) => {
          const { sourceName, sourceTier } = classifySource(item.url)
          return {
            title: item.title,
            url: item.url,
            snippet: item.snippet || item.summary,
            sourceName: item.siteName || sourceName,
            sourceTier,
            publishedAt: item.publishedAt
          }
        })
        .filter((hit) => !isHomepage(hit.url) && isRelevantHit(hit, keywords))
        .sort((a, b) => (TIER_RANK[a.sourceTier] ?? 9) - (TIER_RANK[b.sourceTier] ?? 9))
        .slice(0, 8)

      if (hits.length > 0) {
        return { hits, degraded: false, message: null, provider: 'deepseek-search' }
      }
      deepseekMessage = '官方搜索没有返回与输入相关的结果'
    } catch (error) {
      deepseekMessage =
        error instanceof DeepSeekSearchError
          ? error.message
          : error instanceof Error
            ? `官方搜索失败：${error.message}`
            : '官方搜索失败'
    }
  }

  const queries = [`${keyword} site:gov.cn`, keyword]

  const all: SearchHit[] = []
  let failures = 0
  let lastError = ''

  for (const query of queries) {
    if (signal.aborted) break
    try {
      all.push(...(await searchWeb(query, signal)))
    } catch (error) {
      failures += 1
      lastError = error instanceof Error ? error.message : '检索失败'
    }
  }

  const deduped = new Map<string, SearchHit>()
  for (const hit of all) if (!deduped.has(hit.url)) deduped.set(hit.url, hit)

  const hits = [...deduped.values()]
    .filter((hit) => !isHomepage(hit.url) && isRelevantHit(hit, keywords))
    .sort((a, b) => (TIER_RANK[a.sourceTier] ?? 9) - (TIER_RANK[b.sourceTier] ?? 9))
    .slice(0, 8)

  const degraded = failures === queries.length || hits.length === 0
  const fallbackMessage = degraded
    ? `网页检索未返回与输入相关的结果${lastError ? `：${lastError}` : ''}`
    : null

  return {
    hits,
    degraded,
    message: [deepseekMessage, fallbackMessage].filter(Boolean).join('；') || null,
    provider: hits.length > 0 ? 'html' : 'none'
  }
}

function htmlToText(html: string): string {
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|article|li|h[1-6]|tr|blockquote|pre)>/gi, '\n\n')
    .replace(/<[^>]+>/g, ' ')

  return decodeEntities(cleaned)
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function extractPublishedAt(html: string): string | null {
  const patterns = [
    /property="article:published_time"\s+content="([^"]+)"/i,
    /content="([^"]+)"\s+property="article:published_time"/i,
    /"datePublished"\s*:\s*"([^"]+)"/i,
    /<time[^>]+datetime="([^"]+)"/i
  ]

  for (const pattern of patterns) {
    const match = html.match(pattern)
    if (!match?.[1]) continue
    const date = new Date(match[1])
    if (!Number.isNaN(date.getTime())) return date.toISOString()
  }
  return null
}

function selectParagraphExcerpt(
  content: string,
  keywords: string[],
  title?: string | null
): string | null {
  const paragraphs = content
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.replace(/^#+\s*/, '').trim())
    .filter((paragraph) => paragraph.length >= 25 && (!title || paragraph !== title))

  if (paragraphs.length === 0) return null

  const lowerKeywords = keywords
    .map((keyword) => keyword.trim().toLowerCase())
    .filter((keyword) => keyword.length >= 2)

  const matchIdx =
    lowerKeywords.length > 0
      ? paragraphs.findIndex((paragraph) => {
          const lower = paragraph.toLowerCase()
          return lowerKeywords.some((keyword) => lower.includes(keyword))
        })
      : -1

  const start = matchIdx >= 0 ? matchIdx : 0
  return paragraphs.slice(start, start + 4).join('\n').slice(0, 650)
}

function pickExcerpt(content: string, keywords: string[]): string | null {
  return selectParagraphExcerpt(content, keywords)
}

function extractHtmlTitle(html: string): string | null {
  const og = html.match(/property=["']og:title["'][^>]+content=["']([^"']+)["']/i)?.[1]
  const raw = og ?? html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]
  if (!raw) return null
  const cleaned = decodeEntities(raw).replace(/\s+/g, ' ').trim()
  return cleaned ? cleaned.slice(0, 160) : null
}

function extractMetaDescription(html: string): string | null {
  const raw =
    html.match(
      /<meta[^>]+(?:name|property)=["'](?:og:description|description)["'][^>]+content=["']([^"']+)["']/i
    )?.[1] ??
    html.match(
      /<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["'](?:og:description|description)["']/i
    )?.[1]
  if (!raw) return null
  const cleaned = decodeEntities(raw).replace(/\s+/g, ' ').trim()
  return cleaned.length > 0 ? cleaned : null
}

function extractReadableHtml(html: string): string {
  let bestArticle = ''
  let bestArticleLen = 0
  for (const match of html.matchAll(/<article\b[^>]*>([\s\S]*?)<\/article>/gi)) {
    const inner = match[1] ?? ''
    const len = htmlToText(inner).length
    if (len > bestArticleLen) {
      bestArticle = inner
      bestArticleLen = len
    }
  }
  if (bestArticleLen >= 120) return bestArticle

  const mainInner = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1]
  if (mainInner && htmlToText(mainInner).length >= 120) return mainInner

  return html
    .replace(/<head[\s\S]*?<\/head>/gi, ' ')
    .replace(/<title[\s\S]*?<\/title>/gi, ' ')
    .replace(/<header[\s\S]*?<\/header>/gi, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
    .replace(/<aside[\s\S]*?<\/aside>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
}

export function extractExcerptFromHtml(
  html: string,
  keywords: string[]
): { publishedAt: string | null; excerpt: string; title: string | null } | null {
  const title = extractHtmlTitle(html)
  const publishedAt = extractPublishedAt(html)
  const metaDesc = extractMetaDescription(html)
  const bodyExcerpt = selectParagraphExcerpt(htmlToText(extractReadableHtml(html)), keywords, title)
  const excerpt = bodyExcerpt ?? (metaDesc && metaDesc.length >= 20 ? metaDesc.slice(0, 650) : null)

  if (!excerpt) return null
  return { publishedAt, excerpt, title }
}

export async function fetchExcerpt(
  url: string,
  keywords: string[],
  signal: AbortSignal,
  config?: ResolvedModelConfig
): Promise<{ publishedAt: string | null; excerpt: string; title?: string | null } | null> {
  if (config) {
    const page = await fetchWithDeepSeek(url, config, signal)
    if (page) {
      const excerpt = pickExcerpt(page.content, keywords)
      if (excerpt) return { publishedAt: null, excerpt, title: null }
    }
  }

  try {
    const response = await proxyFetch(
      url,
      {
        headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml' },
        signal
      },
      { mode: 'auto' }
    )
    if (!response.ok) return null

    const contentType = response.headers.get('content-type') ?? ''
    if (!contentType.includes('text/html')) return null

    const html = (await response.text()).slice(0, MAX_HTML_BYTES)
    return extractExcerptFromHtml(html, keywords)
  } catch {
    return null
  }
}