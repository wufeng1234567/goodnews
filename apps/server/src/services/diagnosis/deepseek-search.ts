import type { ResolvedModelConfig } from '../model-config/service.js'

export const DEEPSEEK_SEARCH_URL = 'https://api.deepseek.com/v1/tools/search'
export const DEEPSEEK_FETCH_URL = 'https://api.deepseek.com/v1/tools/fetch'

const SEARCH_TIMEOUT_MS = 20_000
const FETCH_TIMEOUT_MS = 20_000
const MAX_SEARCH_COUNT = 10
const MAX_FETCH_CHARS = 24_000

export type DeepSeekSearchErrorCode =
  | 'NO_KEY'
  | 'AUTH'
  | 'BALANCE'
  | 'RATE_LIMIT'
  | 'NOT_FOUND'
  | 'NETWORK'
  | 'TIMEOUT'
  | 'BAD_RESPONSE'

export class DeepSeekSearchError extends Error {
  constructor(
    readonly code: DeepSeekSearchErrorCode,
    message: string
  ) {
    super(message)
    this.name = 'DeepSeekSearchError'
  }
}

export type DeepSeekSearchResult = {
  title: string
  url: string
  snippet: string
  summary: string
  siteName: string
  publishedAt: string | null
}

/** 官方 Search/Fetch 只部署在 api.deepseek.com；本地网关的 Key 不能发到官方端点 */
export function usableDeepSeekKey(config: ResolvedModelConfig): string | null {
  const key = (config.apiKey ?? '').trim()
  const base = (config.baseUrl ?? '').toLowerCase()
  if (!key || key.length < 20 || !key.startsWith('sk-')) return null
  if (!base.includes('deepseek.com')) return null
  return key
}

function normalizeDate(value: unknown): string | null {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) return null
  const match = text.match(/^(\d{4}-\d{2}-\d{2})/)
  return match?.[1] ?? text.slice(0, 19)
}

function mapStatus(status: number): DeepSeekSearchError {
  switch (status) {
    case 400:
      return new DeepSeekSearchError('BAD_RESPONSE', '官方搜索请求参数被拒绝')
    case 401:
      return new DeepSeekSearchError('AUTH', 'DeepSeek 官方 API Key 无效或已过期')
    case 402:
      return new DeepSeekSearchError('BALANCE', 'DeepSeek 账户余额不足，搜索暂时不可用')
    case 403:
      return new DeepSeekSearchError('AUTH', 'DeepSeek 官方接口拒绝访问')
    case 404:
      return new DeepSeekSearchError('NOT_FOUND', '官方搜索接口不存在')
    case 429:
      return new DeepSeekSearchError('RATE_LIMIT', '搜索请求过于频繁，请稍后再试')
    default:
      return new DeepSeekSearchError('NETWORK', `官方搜索返回 HTTP ${status}`)
  }
}

export async function searchWithDeepSeek(
  query: string,
  config: ResolvedModelConfig,
  signal: AbortSignal,
  count = 6
): Promise<DeepSeekSearchResult[]> {
  const key = usableDeepSeekKey(config)
  if (!key) {
    throw new DeepSeekSearchError(
      'NO_KEY',
      '当前模型 Key 不是 DeepSeek 官方 Key，无法使用官方搜索'
    )
  }

  const text = query.trim()
  if (!text) return []

  let response: Response
  try {
    response = await fetch(DEEPSEEK_SEARCH_URL, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${key}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        query: text.slice(0, 500),
        count: Math.min(Math.max(count, 1), MAX_SEARCH_COUNT),
        ori_question: text.slice(0, 1000),
        need_content: false
      }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(SEARCH_TIMEOUT_MS)])
    })
  } catch (error) {
    if (signal.aborted) throw new DeepSeekSearchError('TIMEOUT', '官方搜索超时')
    throw new DeepSeekSearchError(
      'NETWORK',
      `官方搜索网络异常：${error instanceof Error ? error.message : '未知错误'}`
    )
  }

  if (!response.ok) throw mapStatus(response.status)

  const body = (await response.json().catch(() => null)) as { results?: unknown[] } | null
  if (!body) throw new DeepSeekSearchError('BAD_RESPONSE', '官方搜索返回了无法解析的内容')

  const results: DeepSeekSearchResult[] = []
  for (const entry of body.results ?? []) {
    const item = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {}
    const url = typeof item.url === 'string' ? item.url.trim() : ''
    if (!url.startsWith('http://') && !url.startsWith('https://')) continue

    const siteName = typeof item.site_name === 'string' ? item.site_name.trim() : ''
    const title = typeof item.title === 'string' ? item.title.trim() : ''
    results.push({
      title: title || siteName || url,
      url,
      snippet: typeof item.snippet === 'string' ? item.snippet : '',
      summary: typeof item.summary === 'string' ? item.summary : '',
      siteName,
      publishedAt: normalizeDate(item.date)
    })
  }

  return results
}

export async function fetchWithDeepSeek(
  url: string,
  config: ResolvedModelConfig,
  signal: AbortSignal
): Promise<{ title: string; content: string } | null> {
  const key = usableDeepSeekKey(config)
  if (!key) return null

  let response: Response
  try {
    response = await fetch(DEEPSEEK_FETCH_URL, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${key}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({ url }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(FETCH_TIMEOUT_MS)])
    })
  } catch {
    return null
  }

  if (!response.ok) return null

  const body = (await response.json().catch(() => null)) as {
    title?: unknown
    content?: unknown
  } | null
  const content = typeof body?.content === 'string' ? body.content.trim() : ''
  if (!content) return null

  const title = typeof body?.title === 'string' ? body.title.trim() : ''
  return { title, content: content.slice(0, MAX_FETCH_CHARS) }
}