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

export type SourceReputationTier = 'trusted' | 'neutral' | 'caution'

export type SourceReputationEntry = {
  key: string
  kind: 'author' | 'domain'
  label: string
  score: number
  tier: SourceReputationTier
  contradictsCount: number
  supportsCount: number
  contextCount: number
  totalEdges: number
  lastSeenAt: string | null
  latestWarning?: string | null
}

export type QuerySourceReputationInput = {
  author?: string
  domain?: string
  url?: string
  tier?: SourceReputationTier
  limit?: number
}

export type SourceReputationListResult = {
  items: SourceReputationEntry[]
  summary: {
    totalTracked: number
    cautionCount: number
    trustedCount: number
  }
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

/** 查询基于溯源边实时聚合的信源信誉账本（支持按作者、域名、链接或等级筛选）。 */
export function fetchSourceReputation(
  params: QuerySourceReputationInput = {},
  options?: { signal?: AbortSignal }
): Promise<SourceReputationListResult> {
  const query = new URLSearchParams()
  if (params.author?.trim()) query.set('author', params.author.trim())
  if (params.domain?.trim()) query.set('domain', params.domain.trim())
  if (params.url?.trim()) query.set('url', params.url.trim())
  if (params.tier) query.set('tier', params.tier)
  if (params.limit !== undefined) query.set('limit', String(params.limit))
  const qs = query.toString()
  return apiFetch<SourceReputationListResult>(
    qs ? `/intel/reputation?${qs}` : '/intel/reputation',
    options?.signal ? { signal: options.signal } : undefined
  )
}

function yamlScalar(value: string): string {
  return JSON.stringify(value.replace(/\r?\n/g, ' ').trim())
}

function formatLocalYmd(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function toSafeArchiveSlug(raw: string, fallback: string): string {
  const slug = raw
    .replace(/[^0-9A-Za-z\u4e00-\u9fff_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 48)
    .replace(/[-_]+$/g, '')
  return slug || fallback
}

function escapeMdLinkLabel(text: string): string {
  return text.replace(/\r?\n/g, ' ').replace(/[[\]]/g, '').trim()
}

function formatArchiveCommentTag(comment: ReadSourceComment): string {
  const tags: string[] = []
  if (comment.stance === 'contradicts') tags.push('风险/反驳')
  else if (comment.stance === 'supports') tags.push('实证')
  if (comment.tag === 'hot_issue') tags.push('热门 Issue')
  else if (comment.tag === 'recent_issue') tags.push('最新 Issue')
  else if (comment.tag === 'author_reply') tags.push('作者回复')
  else if (comment.tag === 'thread') tags.push('串推')
  return tags.length > 0 ? `[${tags.join(' · ')}] ` : ''
}

/** 将深读结果导出为带 YAML frontmatter 与三要素溯源的归档 Markdown（适配 MyVibe 文档库）。 */
export function buildSourceArchiveMarkdown(
  result: ReadSourceResult,
  fallbackTitle?: string | null
): { filename: string; content: string } {
  const now = new Date()
  const archivedAt = formatExactTime(now.toISOString())
  const title = result.title?.trim() || fallbackTitle?.trim() || result.url
  const platform = result.platform?.trim() || result.kind
  const source = result.source?.trim() || platform
  const rawAuthor = result.author?.trim() ?? ''
  const formattedAuthor = rawAuthor
    ? result.kind === 'x' && !rawAuthor.startsWith('@')
      ? `@${rawAuthor}`
      : rawAuthor
    : ''
  const authorDisplay = formattedAuthor || '未署作者'
  const publishedExact = formatExactTime(result.publishedAt)
  const publishedFrontmatter = publishedExact === '未标日期' ? '' : publishedExact

  const frontmatter = [
    '---',
    `title: ${yamlScalar(title)}`,
    `source_url: ${yamlScalar(result.url)}`,
    `platform: ${yamlScalar(platform)}`,
    `source: ${yamlScalar(source)}`,
    `author: ${yamlScalar(formattedAuthor)}`,
    `published_at: ${yamlScalar(publishedFrontmatter)}`,
    `archived_at: ${yamlScalar(archivedAt)}`,
    `kind: ${yamlScalar(result.kind)}`,
    '---'
  ].join('\n')

  const origin = source !== platform ? `${platform} · ${source}` : platform
  const sections: string[] = [
    frontmatter,
    '',
    `# ${title}`,
    '',
    `> **出处**：${origin} ｜ 作者：${authorDisplay} ｜ 发布时间：${publishedExact}`,
    `> **原链**：${result.url}`,
    '',
    '## 正文',
    '',
    result.content?.trim() || '（暂无独立正文）'
  ]

  const linkedByUrl = new Map(
    (result.linkedSources ?? [])
      .filter((item) => item.ok && safeHttpUrl(item.url))
      .map((item) => [safeHttpUrl(item.url), item])
  )
  const seenLinkUrls = new Set<string>()
  const linkLines: string[] = []
  for (const link of result.links ?? []) {
    const safeUrl = safeHttpUrl(link.url)
    if (!safeUrl || seenLinkUrls.has(safeUrl)) continue
    seenLinkUrls.add(safeUrl)
    const linked = linkedByUrl.get(safeUrl)
    const label = escapeMdLinkLabel(linked?.title || link.text || safeUrl)
    const note = linked?.content?.trim()
      ? ` — ${linked.content.replace(/\s+/g, ' ').trim().slice(0, 120)}`
      : ''
    linkLines.push(`- [${label}](${safeUrl})${note}`)
    if (linkLines.length >= 12) break
  }
  if (linkLines.length > 0) {
    sections.push('', '## 关键外链', '', ...linkLines)
  }

  const topComments = (result.comments ?? []).filter((c) => c.text?.trim()).slice(0, 10)
  if (topComments.length > 0) {
    const commentLines = topComments.map((c) => {
      const cAuthorRaw = c.author?.trim() ?? ''
      const cAuthor = cAuthorRaw
        ? result.kind === 'x' && !cAuthorRaw.startsWith('@')
          ? `@${cAuthorRaw}`
          : cAuthorRaw
        : '匿名用户'
      const cTime = formatExactTime(c.publishedAt)
      const cScore =
        typeof c.score === 'number' && c.score > 0
          ? result.kind === 'telegram'
            ? ` · ${c.score.toLocaleString()} 浏览`
            : ` · ${c.score.toLocaleString()} 赞`
          : ''
      const body = c.text.replace(/\s+/g, ' ').trim()
      const snippet = body.length > 360 ? `${body.slice(0, 360)}…` : body
      const safeCommentUrl = safeHttpUrl(c.url)
      const linkSuffix = safeCommentUrl ? ` ([原评](${safeCommentUrl}))` : ''
      return `- ${formatArchiveCommentTag(c)}**${cAuthor}**（${cTime}${cScore}）：${snippet}${linkSuffix}`
    })
    sections.push('', '## 高信号评论摘要', '', ...commentLines)
  }

  const filename = `goodnews-${formatLocalYmd(now)}-${toSafeArchiveSlug(title, result.kind || 'source')}.md`
  return { filename, content: `${sections.join('\n')}\n` }
}
