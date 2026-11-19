import { fetch } from 'undici'
import type { DiagnosisEntity, DiagnosisSourceTier } from '@goodnews/contracts'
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
const BING_ENDPOINT = 'https://cn.bing.com/search'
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
  [/(^|\.)arxiv\.org$/, 'arXiv', 'academic'],
  [/(^|\.)cnki\.net$/, '中国知网', 'academic'],
  [/(^|\.)doi\.org$/, 'DOI', 'academic'],
  [/(^|\.)nature\.com$/, 'Nature', 'academic'],
  [/(^|\.)science\.org$/, 'Science', 'academic'],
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

function decodeEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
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
  const response = await fetch(`${SOGOU_ENDPOINT}?query=${encodeURIComponent(query)}`, {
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

export function parseBingHtml(html: string): SearchHit[] {
  const blocks = html.split(/<li[^>]+class="[^"]*b_algo[^"]*"/i).slice(1)
  const hits: SearchHit[] = []

  for (const block of blocks) {
    const anchor = block.match(/<h2[^>]*>\s*<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i)
    if (!anchor) continue

    const url = (anchor[1] ?? '').trim()
    if (!/^https?:\/\//i.test(url) || url.includes('bing.com/ck/a')) continue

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

async function searchBing(query: string, signal: AbortSignal): Promise<SearchHit[]> {
  const response = await fetch(`${BING_ENDPOINT}?q=${encodeURIComponent(query)}`, {
    headers: {
      'user-agent': UA,
      accept: 'text/html,application/xhtml+xml',
      'accept-language': 'zh-CN,zh;q=0.9'
    },
    signal: attemptTimeout(signal)
  })

  if (!response.ok) throw new Error(`Bing HTTP ${response.status}`)
  const html = await response.text()
  if (!html.includes('b_algo')) return []
  return parseBingHtml(html).slice(0, 10)
}

async function searchDuckDuckGo(query: string, signal: AbortSignal): Promise<SearchHit[]> {
  const response = await fetch(DDG_ENDPOINT, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'user-agent': UA,
      accept: 'text/html,application/xhtml+xml'
    },
    body: new URLSearchParams({ q: query, kl: 'cn-zh' }).toString(),
    signal: attemptTimeout(signal)
  })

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

  for (const attempt of [searchSogou, searchBing, searchDuckDuckGo]) {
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
    .replace(/<\/(p|div|section|article|li|h[1-6]|br)>/gi, '\n\n')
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

function pickExcerpt(content: string, keywords: string[]): string | null {
  const paragraphs = content
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.replace(/^#+\s*/, '').trim())
    .filter((paragraph) => paragraph.length >= 30)

  const matched =
    paragraphs.find((paragraph) =>
      keywords.some((keyword) => keyword.length >= 2 && paragraph.includes(keyword))
    ) ?? paragraphs[0]

  return matched ? matched.slice(0, 300) : null
}

export async function fetchExcerpt(
  url: string,
  keywords: string[],
  signal: AbortSignal,
  config?: ResolvedModelConfig
): Promise<{ publishedAt: string | null; excerpt: string } | null> {
  if (config) {
    const page = await fetchWithDeepSeek(url, config, signal)
    if (page) {
      const excerpt = pickExcerpt(page.content, keywords)
      if (excerpt) return { publishedAt: null, excerpt }
    }
  }

  try {
    const response = await fetch(url, {
      headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml' },
      signal
    })
    if (!response.ok) return null

    const contentType = response.headers.get('content-type') ?? ''
    if (!contentType.includes('text/html')) return null

    const html = (await response.text()).slice(0, MAX_HTML_BYTES)
    const text = htmlToText(html)
    const paragraphs = text
      .split(/\n{2,}/)
      .map((paragraph) => paragraph.trim())
      .filter((paragraph) => paragraph.length >= 30)

    const matched =
      paragraphs.find((paragraph) =>
        keywords.some((keyword) => keyword.length >= 2 && paragraph.includes(keyword))
      ) ?? paragraphs[0]

    if (!matched) return null
    return { publishedAt: extractPublishedAt(html), excerpt: matched.slice(0, 300) }
  } catch {
    return null
  }
}