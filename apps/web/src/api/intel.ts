import { apiFetch } from './client'

export type ReadSourceKind = 'x' | 'hackernews' | 'github' | 'v2ex' | 'telegram' | 'reddit' | 'webpage'

export type IntelLink = {
  text: string
  url: string
}

export type ReadSourceComment = {
  author: string | null
  text: string
  publishedAt: string | null
  score?: number
  url?: string
  tag?: string
  images?: string[]
}

export type ReadSourceMetrics = {
  likes?: number
  retweets?: number
  comments?: number
  stars?: number
  forks?: number
  openIssues?: number
  points?: number
  views?: number
}

export type ReadLinkedSourceSummary = {
  ok: boolean
  kind: ReadSourceKind
  platform: string
  source: string
  url: string
  author: string | null
  title: string | null
  publishedAt: string | null
  content: string | null
  images?: string[]
  error?: string
}

export type ReadSourceResult = {
  ok: boolean
  kind: ReadSourceKind
  platform: string
  source: string
  url: string
  author: string | null
  title: string | null
  publishedAt: string | null
  metrics: ReadSourceMetrics
  content: string | null
  images?: string[]
  comments: ReadSourceComment[]
  links: IntelLink[]
  linkedSources?: ReadLinkedSourceSummary[]
  error?: string
}

export type IntelMemoryItem = {
  id: string
  url: string
  platform: string
  source: string
  author: string | null
  title: string
  summary: string
  contentSnippet: string
  publishedAt: string | null
  updatedAt: string
  hitCount: number
}

/** 统一格式化完整年份时间戳（YYYY-MM-DD HH:mm 或仅日期 YYYY-MM-DD；无有效时间返回“未标日期”）。 */
export function formatExactTime(value: string | null | undefined): string {
  const raw = value?.trim()
  if (!raw) return '未标日期'
  const pad = (n: number) => String(n).padStart(2, '0')
  const dateOnly = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/)
  if (dateOnly) {
    return `${dateOnly[1]}-${pad(Number(dateOnly[2]))}-${pad(Number(dateOnly[3]))}`
  }
  const parsed = new Date(raw)
  if (Number.isNaN(parsed.getTime())) return '未标日期'
  return `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())} ${pad(parsed.getHours())}:${pad(parsed.getMinutes())}`
}

/** 仅放行 http/https 安全外链，防止 javascript: / data: 等危险协议注入 a[href]。 */
export function safeHttpUrl(rawUrl: string | null | undefined): string {
  const trimmed = rawUrl?.trim() ?? ''
  if (!trimmed) return ''
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.toString() : ''
  } catch {
    return ''
  }
}

/** 将外部远程图片地址转换为本地安全代理缓存地址，防止 X/Telegram/Reddit 图床直连裂图。 */
export function toMediaProxyUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim()
  if (!trimmed) return ''
  if (trimmed.startsWith('/api/')) return trimmed
  const safe = safeHttpUrl(trimmed)
  if (!safe) return ''
  return `/api/v1/intel/media-proxy?url=${encodeURIComponent(safe)}`
}

/** 直读公开链接正文、附图、指标与社区评论/Issue（可选 1 跳外链递归核验）。 */
export function readSource(
  url: string,
  options?: { signal?: AbortSignal; followLinks?: boolean; maxFollowLinks?: number }
): Promise<ReadSourceResult> {
  return apiFetch<ReadSourceResult>('/intel/read-source', {
    method: 'POST',
    body: JSON.stringify({
      url,
      ...(options?.followLinks !== undefined ? { followLinks: options.followLinks } : {}),
      ...(options?.maxFollowLinks !== undefined ? { maxFollowLinks: options.maxFollowLinks } : {})
    }),
    ...(options?.signal ? { signal: options.signal } : {})
  })
}

/** 检索本地已深读归档的情报记忆库（SQLite FTS5）。 */
export function searchIntelMemory(
  params: { q: string; platform?: string; limit?: number },
  options?: { signal?: AbortSignal }
): Promise<{ items: IntelMemoryItem[] }> {
  const query = new URLSearchParams()
  query.set('q', params.q.trim())
  if (params.platform?.trim()) query.set('platform', params.platform.trim())
  if (params.limit !== undefined) query.set('limit', String(params.limit))
  return apiFetch<{ items: IntelMemoryItem[] }>(
    `/intel/memory?${query.toString()}`,
    options?.signal ? { signal: options.signal } : undefined
  )
}
