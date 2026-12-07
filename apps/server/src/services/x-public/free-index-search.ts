import type { KeywordSearchTimeRange, XFreeIndexProvider } from '@goodnews/contracts'
import { proxyFetch } from '../../infra/net/proxy.js'
import { cleanText } from '../ingest/clean.js'

const SEARCH_TIMEOUT_MS = 12_000
const UA = 'GoodNews/1.0'

export type FreeIndexSearchHit = {
  title: string
  url: string
  snippet: string
  sourceName: string
  publishedAt: string | null
}

export type FreeIndexFetch = (
  url: string,
  init?: {
    method?: string
    headers?: Record<string, string>
    body?: string
    signal?: AbortSignal
  }
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>

function asRecord(val: unknown): Record<string, unknown> | null {
  return val && typeof val === 'object' && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : null
}

function asStr(val: unknown): string {
  return typeof val === 'string' ? val.trim() : ''
}

function parseLooseDate(raw: unknown): string | null {
  const s = asStr(raw)
  if (!s) return null
  const rel = s.match(/^(\d+)\s+(minute|hour|day|week|month)s?\s+ago$/i)
  if (rel) {
    const n = Number(rel[1])
    const unit = rel[2]!.toLowerCase()
    const unitMs: Record<string, number> = {
      minute: 60_000,
      hour: 3_600_000,
      day: 86_400_000,
      week: 7 * 86_400_000,
      month: 30 * 86_400_000
    }
    if (Number.isFinite(n) && unitMs[unit]) {
      return new Date(Date.now() - n * unitMs[unit]).toISOString()
    }
  }
  const ts = Date.parse(s)
  return Number.isFinite(ts) ? new Date(ts).toISOString() : null
}

function normalizeHits(
  rows: unknown[],
  pick: (row: Record<string, unknown>) => {
    url: string
    title: string
    snippet: string
    date: unknown
    sourceName?: string
  }
): FreeIndexSearchHit[] {
  const out: FreeIndexSearchHit[] = []
  const seen = new Set<string>()
  for (const item of rows) {
    const rec = asRecord(item)
    if (!rec) continue
    const picked = pick(rec)
    if (!/^https?:\/\//i.test(picked.url)) continue
    let host = 'web'
    try {
      host = new URL(picked.url).hostname.replace(/^www\./, '') || 'web'
    } catch {
      continue
    }
    if (seen.has(picked.url)) continue
    seen.add(picked.url)
    out.push({
      title: cleanText(picked.title) || host,
      url: picked.url,
      snippet: cleanText(picked.snippet).slice(0, 320),
      sourceName: picked.sourceName || host,
      publishedAt: parseLooseDate(picked.date)
    })
  }
  return out
}

export function parseSerperPayload(payload: unknown): FreeIndexSearchHit[] {
  const rec = asRecord(payload)
  const list = Array.isArray(rec?.organic) ? rec.organic : []
  return normalizeHits(list, (r) => ({
    url: asStr(r.link),
    title: asStr(r.title),
    snippet: asStr(r.snippet),
    date: r.date,
    sourceName: 'Serper'
  }))
}

export function parseBravePayload(payload: unknown): FreeIndexSearchHit[] {
  const rec = asRecord(payload)
  const web = asRecord(rec?.web)
  const list = Array.isArray(web?.results) ? web.results : []
  return normalizeHits(list, (r) => ({
    url: asStr(r.url),
    title: asStr(r.title),
    snippet: asStr(r.description),
    date: r.page_age ?? r.age,
    sourceName: 'Brave'
  }))
}

export function parseTavilyPayload(payload: unknown): FreeIndexSearchHit[] {
  const rec = asRecord(payload)
  const list = Array.isArray(rec?.results) ? rec.results : []
  return normalizeHits(list, (r) => ({
    url: asStr(r.url),
    title: asStr(r.title),
    snippet: asStr(r.content),
    date: r.published_date,
    sourceName: 'Tavily'
  }))
}

export function parseSearxngPayload(payload: unknown): FreeIndexSearchHit[] {
  const rec = asRecord(payload)
  const list = Array.isArray(rec?.results) ? rec.results : []
  return normalizeHits(list, (r) => ({
    url: asStr(r.url),
    title: asStr(r.title),
    snippet: asStr(r.content),
    date: r.publishedDate,
    sourceName: 'SearXNG'
  }))
}

function isLoopbackUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.replace(/^\[|\]$/g, '').toLowerCase()
    return host === '127.0.0.1' || host === 'localhost' || host === '::1'
  } catch {
    return false
  }
}

const SERPER_TBS: Partial<Record<KeywordSearchTimeRange, string>> = {
  '24h': 'qdr:d',
  '7d': 'qdr:w',
  '30d': 'qdr:m',
  '90d': 'qdr:y'
}

const BRAVE_FRESHNESS: Partial<Record<KeywordSearchTimeRange, string>> = {
  '24h': 'pd',
  '7d': 'pw',
  '30d': 'pm',
  '90d': 'py'
}

const TAVILY_DAYS: Partial<Record<KeywordSearchTimeRange, number>> = {
  '24h': 1,
  '7d': 7,
  '30d': 30,
  '90d': 90
}

const SEARXNG_RANGE: Partial<Record<KeywordSearchTimeRange, string>> = {
  '24h': 'day',
  '7d': 'week',
  '30d': 'month',
  '90d': 'year'
}

const PROVIDER_LABELS: Record<Exclude<XFreeIndexProvider, 'none'>, string> = {
  serper: 'Serper',
  brave: 'Brave Search',
  tavily: 'Tavily',
  searxng: 'SearXNG'
}

/** 调用用户自选的免费层搜索引擎索引（Serper / Brave / Tavily / 本地 SearXNG）批量召回公开推文链接。 */
export async function searchFreeIndex(params: {
  provider: Exclude<XFreeIndexProvider, 'none'>
  query: string
  apiKey?: string | null
  searxngBaseUrl?: string | null
  timeRange?: KeywordSearchTimeRange
  limit?: number
  signal?: AbortSignal
  fetchFn?: FreeIndexFetch
}): Promise<FreeIndexSearchHit[]> {
  const {
    provider,
    query,
    apiKey,
    searxngBaseUrl,
    timeRange = '30d',
    limit = 10,
    signal,
    fetchFn
  } = params

  const trimmedQuery = query.trim()
  if (!trimmedQuery) return []

  const safeLimit = Math.min(20, Math.max(1, limit))
  const timeout = AbortSignal.timeout(SEARCH_TIMEOUT_MS)
  const combinedSignal = signal ? AbortSignal.any([signal, timeout]) : timeout

  const execFetch = async (
    url: string,
    init: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal },
    proxyMode: 'auto' | 'direct'
  ) => {
    const res = fetchFn
      ? await fetchFn(url, init)
      : await proxyFetch(url, init, { mode: proxyMode })
    if (!res.ok) {
      throw new Error(`${PROVIDER_LABELS[provider]} 返回 HTTP ${res.status}`)
    }
    return res.json().catch(() => null)
  }

  if (provider === 'searxng') {
    const base = (searxngBaseUrl ?? '').trim().replace(/\/+$/, '')
    if (!/^https?:\/\//i.test(base)) {
      throw new Error('请先配置有效的 SearXNG 服务地址（http:// 或 https://）')
    }
    const qs = new URLSearchParams({
      q: trimmedQuery,
      format: 'json'
    })
    const range = SEARXNG_RANGE[timeRange]
    if (range) qs.set('time_range', range)
    const data = await execFetch(
      `${base}/search?${qs.toString()}`,
      { headers: { accept: 'application/json', 'user-agent': UA }, signal: combinedSignal },
      isLoopbackUrl(base) ? 'direct' : 'auto'
    )
    return parseSearxngPayload(data).slice(0, safeLimit)
  }

  const key = (apiKey ?? '').trim()
  if (!key) {
    throw new Error(`请先填写 ${PROVIDER_LABELS[provider]} 的免费层 API Key`)
  }

  if (provider === 'serper') {
    const body: Record<string, unknown> = { q: trimmedQuery, num: safeLimit }
    const tbs = SERPER_TBS[timeRange]
    if (tbs) body.tbs = tbs
    const data = await execFetch(
      'https://google.serper.dev/search',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': key
        },
        body: JSON.stringify(body),
        signal: combinedSignal
      },
      'auto'
    )
    return parseSerperPayload(data).slice(0, safeLimit)
  }

  if (provider === 'brave') {
    const qs = new URLSearchParams({
      q: trimmedQuery,
      count: String(safeLimit)
    })
    const freshness = BRAVE_FRESHNESS[timeRange]
    if (freshness) qs.set('freshness', freshness)
    const data = await execFetch(
      `https://api.search.brave.com/res/v1/web/search?${qs.toString()}`,
      {
        headers: {
          accept: 'application/json',
          'x-subscription-token': key
        },
        signal: combinedSignal
      },
      'auto'
    )
    return parseBravePayload(data).slice(0, safeLimit)
  }

  const tavilyBody: Record<string, unknown> = {
    api_key: key,
    query: trimmedQuery,
    max_results: safeLimit,
    include_domains: ['x.com', 'twitter.com']
  }
  const days = TAVILY_DAYS[timeRange]
  if (days) tavilyBody.days = days
  const data = await execFetch(
    'https://api.tavily.com/search',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(tavilyBody),
      signal: combinedSignal
    },
    'auto'
  )
  return parseTavilyPayload(data).slice(0, safeLimit)
}
