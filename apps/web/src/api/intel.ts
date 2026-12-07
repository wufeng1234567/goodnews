import { apiFetch } from './client'

export type ReadSourceKind = 'x' | 'hackernews' | 'github' | 'v2ex' | 'telegram' | 'reddit' | 'webpage'

export type TraceRelation =
  | 'root'
  | 'parent'
  | 'quote'
  | 'comment_branch'
  | 'comment_link'
  | 'post_link'
  | 'author_history'

export type TraceStance = 'supports' | 'contradicts' | 'context' | 'unverified'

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
  links?: IntelLink[]
  replyCount?: number
  stance?: TraceStance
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
  parentUrl?: string | null
  quotedUrl?: string | null
  collapsedLowSignalCount?: number
  comments: ReadSourceComment[]
  links: IntelLink[]
  linkedSources?: ReadLinkedSourceSummary[]
  fetchStrategy?: string
  fallbackReason?: string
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

export type IntelTraceEdge = {
  id: string
  sessionId: string
  rootUrl: string
  parentUrl: string
  childUrl: string
  relation: TraceRelation
  stance: TraceStance
  author: string | null
  childTitle: string | null
  note: string | null
  publishedAt: string | null
  createdAt: string
  updatedAt: string
}

export type AuthorHistoryPlatform = 'x' | 'github' | 'v2ex' | 'reddit'

export type AuthorHistoryInput = {
  platform?: AuthorHistoryPlatform
  author: string
  q?: string
  timeRange?: '7d' | '30d' | '90d' | 'all'
  limit?: number
  includeReplies?: boolean
  includeRetweets?: boolean
  expandTopComments?: number
}

export type AuthorHistoryExpandedDetail = {
  content: string | null
  comments: ReadSourceComment[]
  collapsedLowSignalCount?: number
  images?: string[]
  links?: IntelLink[]
}

export type AuthorHistoryItem = {
  id: string
  platform: AuthorHistoryPlatform
  author: string
  postType: 'original' | 'quote' | 'reply' | 'retweet' | 'issue' | 'repo' | 'topic' | 'post'
  title: string
  summary: string
  url: string
  publishedAt: string | null
  metrics: ReadSourceMetrics
  quotedText?: string | null
  quotedUrl?: string | null
  images?: string[]
  links?: IntelLink[]
  matchedKeywords?: string[]
  expandedDetail?: AuthorHistoryExpandedDetail
}

export type AuthorHistoryResult = {
  ok: boolean
  platform: AuthorHistoryPlatform
  author: string
  authorName: string | null
  profileUrl: string
  totalScanned: number
  totalMatched: number
  timeRange: '7d' | '30d' | '90d' | 'all'
  query: string | null
  items: AuthorHistoryItem[]
  priorTraceWarnings?: IntelTraceEdge[]
  error?: string
}

export type TraceSourceInput = {
  url: string
  focusQuery?: string
  maxDepth?: number
  maxBranches?: number
  includeParent?: boolean
  includeCommentLinks?: boolean
  expandCommentBranches?: number
  includeAuthorHistory?: boolean
  authorHistoryLimit?: number
  saveEdges?: boolean
}

export type TraceEvidenceNode = {
  id: string
  parentId: string | null
  depth: number
  relation: TraceRelation
  stance: TraceStance
  stanceReason?: string
  signalScore: number
  ok: boolean
  kind: ReadSourceKind
  platform: string
  source: string
  url: string
  author: string | null
  title: string | null
  publishedAt: string | null
  excerpt: string | null
  metrics?: ReadSourceMetrics
  images?: string[]
  links?: IntelLink[]
  topComments?: ReadSourceComment[]
  collapsedLowSignalCount?: number
  error?: string
}

export type TraceKeyFinding = {
  stance: TraceStance
  nodeId: string
  relation: TraceRelation
  author: string | null
  summary: string
  url: string
  publishedAt: string | null
}

export type TraceAttentionSummary = {
  headline: string
  riskLevel: 'low' | 'caution' | 'high' | 'unknown'
  totalNodesVisited: number
  keptHighSignalNodes: number
  collapsedLowSignalComments: number
  contradictIds: string[]
  supportIds: string[]
  contextIds: string[]
  keyFindings: TraceKeyFinding[]
}

export type TraceSourceResult = {
  ok: boolean
  sessionId: string
  rootUrl: string
  focusQuery: string | null
  budget: {
    maxDepth: number
    maxBranches: number
    visitedCount: number
  }
  summary: TraceAttentionSummary
  nodes: TraceEvidenceNode[]
  edges: IntelTraceEdge[]
  priorWarnings: IntelTraceEdge[]
  authorProfile?: {
    platform: AuthorHistoryPlatform
    author: string
    totalScanned: number
    relevantCount: number
  }
  error?: string
}

export type QueryTraceEdgesParams = {
  url?: string
  author?: string
  sessionId?: string
  limit?: number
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

/** 检索指定平台博主的历史公开动态与过往溯源预警。 */
export function fetchAuthorHistory(
  input: AuthorHistoryInput,
  options?: { signal?: AbortSignal }
): Promise<AuthorHistoryResult> {
  return apiFetch<AuthorHistoryResult>('/intel/author-history', {
    method: 'POST',
    body: JSON.stringify(input),
    ...(options?.signal ? { signal: options.signal } : {})
  })
}

/** 对目标链接执行多层溯源核验（上游父帖、引用、评论分支与博主过往）。 */
export function traceSource(
  input: TraceSourceInput,
  options?: { signal?: AbortSignal }
): Promise<TraceSourceResult> {
  return apiFetch<TraceSourceResult>('/intel/trace', {
    method: 'POST',
    body: JSON.stringify(input),
    ...(options?.signal ? { signal: options.signal } : {})
  })
}

/** 查询已持久化的溯源关系边（支持按链接、作者或会话筛选）。 */
export function queryTraceEdges(
  params: QueryTraceEdgesParams,
  options?: { signal?: AbortSignal }
): Promise<{ items: IntelTraceEdge[] }> {
  const query = new URLSearchParams()
  if (params.url?.trim()) query.set('url', params.url.trim())
  if (params.author?.trim()) query.set('author', params.author.trim())
  if (params.sessionId?.trim()) query.set('sessionId', params.sessionId.trim())
  if (params.limit !== undefined) query.set('limit', String(params.limit))
  const qs = query.toString()
  return apiFetch<{ items: IntelTraceEdge[] }>(
    qs ? `/intel/trace-edges?${qs}` : '/intel/trace-edges',
    options?.signal ? { signal: options.signal } : undefined
  )
}
