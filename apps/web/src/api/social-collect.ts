import { apiFetch } from './client'

export type XhsCollectMode = 'safe_note_only' | 'guarded_comments'
export type EcommerceCollectMode = 'safe_probe' | 'guarded_comments'
export type ReviewFilter = 'all_hot' | 'negative' | 'append' | 'with_media'
export type PlatformAuthMode = 'guest_free' | 'guest_first' | 'login_guarded'
export type PlatformRiskLevel = 'low' | 'medium' | 'high'
export type CommentSortMode = 'hot' | 'latest'
export type CollectContentKind =
  | 'multi_review'
  | 'pitfall_debunk'
  | 'single_seed'
  | 'official_or_promo'
  | 'general'
export type CollectWorthinessTier = 'recommended' | 'worth_trying' | 'low_value'
export type DiscoverSocialVideosOrder = 'smart' | 'comments' | 'pubdate' | 'click' | 'totalrank'
export type CommentInsightScene = 'commerce' | 'discussion'
export type CommentThreadDebateKind =
  | 'debunk'
  | 'append_reversal'
  | 'answered_qa'
  | 'echo_pain'
  | 'hot_discussion'

export type CommentFetchStats = {
  sortMode: CommentSortMode
  parentPagesFetched: number
  maxParentPages: number
  replyRootsExpanded: number
  maxReplyRoots: number
  replyRequestsFetched: number
  totalRequestsUsed: number
  requestBudget: number
  parentCommentsCount: number
  replyCommentsCount: number
}

export type CollectCandidateAdvisory = {
  score: number
  tier: CollectWorthinessTier
  contentKind: CollectContentKind
  contentKindLabel: string
  poolLabel: string
  commercialSuspect: boolean
  reason: string
  suggestedBudget: {
    sortMode: CommentSortMode
    maxParentPages: number
    includeReplies: boolean
    maxReplyRoots: number
    maxReplyPagesPerRoot: number
    estimatedRequests: number
  }
}

export type SocialVideoCandidate = {
  platform: 'bilibili' | 'douyin' | 'xiaohongshu' | 'taobao' | 'jd'
  contentId: string
  bvid?: string
  aid?: number
  url: string
  title: string
  description: string
  author: string | null
  authorMid?: string | null
  pic: string | null
  duration: string | null
  publishedAt: string | null
  playCount: number
  commentCount: number
  danmakuCount: number
  favoriteCount: number
  discussionRatePct: number
  advisory: CollectCandidateAdvisory
}

export type DiscoverSocialVideosResult = {
  ok: boolean
  query: string
  order: DiscoverSocialVideosOrder
  totalMatched: number
  recommendedCount: number
  items: SocialVideoCandidate[]
  fetchStrategy: 'wbi_guest' | 'wbi_cookie'
  warnings: string[]
  error?: string
}

export type CommentAuthorMeta = Record<string, string | number | boolean>

export type CommentThreadDebateItem = {
  kind: CommentThreadDebateKind
  kindLabel: string
  rootId: string
  rootText: string
  rootLikeCount: number
  rootReplyCount: number
  rootStance: 'praise' | 'complaint' | 'question' | 'neutral'
  rootAuthor?: string | null
  rootIpLocation?: string | null
  topReplies: Array<{
    id: string
    text: string
    likeCount: number
    stance: 'praise' | 'complaint' | 'question' | 'neutral'
    author?: string | null
    ipLocation?: string | null
  }>
  takeaway: string
}

export type CollectRecordSummary = {
  id: string
  platform: string
  contentId: string
  url: string
  title: string
  author: string | null
  authorUid: string | null
  publishedAt: string | null
  collectedAt: string
  commentCount: number
  parentCount: number
  replyCount: number
  hasInsights: boolean
  scene: CommentInsightScene | null
  fetchStats: CommentFetchStats | null
  warnings: string[]
}

export type ExportFormat = 'xlsx' | 'csv' | 'json' | 'md' | 'txt'

export type ExportField =
  | 'text'
  | 'images'
  | 'authorName'
  | 'authorUid'
  | 'authorUrl'
  | 'ipLocation'
  | 'authorMeta'
  | 'likeCount'
  | 'replyCount'
  | 'publishedAt'
  | 'depth'
  | 'platformCommentId'
  | 'parentPlatformCommentId'

export type ExportFilter = {
  level?: 'all' | 'parent' | 'reply'
  q?: string
  sort?: 'likes' | 'replies' | 'time'
}

export type CommentHotVoiceSummary = {
  totalLikes: number
  likeWeightedPraisePct: number
  likeWeightedComplaintPct: number
  countPraisePct: number
  countComplaintPct: number
  sentimentInverted: boolean
  inversionNote: string | null
  parentEffectiveCount: number
  replyEffectiveCount: number
}

export type PlatformCapabilityItem = {
  id: string
  available: boolean
  reason: string
  authMode?: PlatformAuthMode
  riskLevel?: PlatformRiskLevel
  supportedTargets?: string[]
  safeDefault?: string
  antiBanNotes?: string[]
  cooldownUntil?: string | null
}

export type CapabilitiesResponse = {
  platforms: PlatformCapabilityItem[]
  models: PlatformCapabilityItem[]
}

export function fetchCapabilities(): Promise<CapabilitiesResponse> {
  return apiFetch<CapabilitiesResponse>('/capabilities')
}

export type CommentRow = {
  platformCommentId: string
  parentPlatformCommentId: string | null
  text: string
  likeCount: number
  replyCount: number
  publishedAt: string | null
  depth: number
  images?: string[]
  replies: CommentRow[]
}

export type CollectResponse = {
  content: {
    platform: string
    contentId: string
    url: string
    title: string
    author: string | null
    publishedAt: string | null
    raw?: {
      desc?: string
      images?: string[]
      tags?: string[]
      metrics?: Record<string, number>
      stats?: Record<string, number>
      coverUrl?: string | null
    }
  }
  comments: CommentRow[]
  totalFetched: number
  localContentId: string
  warnings: string[]
  nextCursor?: string | null
  fetchStats?: CommentFetchStats
  /** 后台全量任务完成后的平铺评论（含楼中楼） */
  rows?: StoredCommentRow[]
}

export type StoredCommentRow = {
  id: string
  platformCommentId: string
  parentPlatformCommentId: string | null
  text: string
  likeCount: number
  replyCount: number
  publishedAt: string | null
  depth: number
  authorName: string | null
  authorUid: string | null
  authorAvatar: string | null
  authorUrl: string | null
  ipLocation: string | null
  authorMeta: CommentAuthorMeta
  images?: string[]
}

export type CommentQueryResult = {
  contentId: string
  total: number
  filteredTotal: number
  parentTotal: number
  replyTotal: number
  comments: StoredCommentRow[]
}

export function collectComments(input: {
  url: string
  maxComments: number
  includeReplies: boolean
  xhsMode?: XhsCollectMode
  ecomMode?: EcommerceCollectMode
  reviewFilter?: ReviewFilter
  sortMode?: CommentSortMode
  maxParentPages?: number
  maxReplyRoots?: number
  maxReplyPagesPerRoot?: number
  maxTotalRequests?: number
  interactive?: boolean
  accountId?: string
}): Promise<CollectResponse> {
  return apiFetch<CollectResponse>('/comments/fetch', {
    method: 'POST',
    body: JSON.stringify(input)
  })
}

export function discoverSocialVideos(input: {
  query: string
  order?: DiscoverSocialVideosOrder
  limit?: number
}): Promise<DiscoverSocialVideosResult> {
  return apiFetch<DiscoverSocialVideosResult>('/comments/discover', {
    method: 'POST',
    body: JSON.stringify(input)
  })
}

export type BilibiliCreatorVideoItem = {
  bvid: string
  aid?: number
  title: string
  description: string
  url: string
  pic: string | null
  publishedAt: string | null
  duration: string | null
  playCount: number
  commentCount: number
}

export type BilibiliCreatorFeedResult = {
  ok: boolean
  mid: string
  author: string | null
  profileUrl: string
  total: number
  items: BilibiliCreatorVideoItem[]
  fetchStrategy: 'wbi_guest' | 'wbi_cookie'
  warnings: string[]
  error?: string
}

export function fetchBilibiliCreator(input: {
  url: string
  limit?: number
  keyword?: string
}): Promise<BilibiliCreatorFeedResult> {
  return apiFetch<BilibiliCreatorFeedResult>('/comments/creator', {
    method: 'POST',
    body: JSON.stringify(input)
  })
}

export type CommentJobStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'interrupted'

export type CommentJobView = {
  id: string
  type: string
  status: CommentJobStatus
  progress: number
  total: number
  error: string | null
  cursor: {
    contentId?: string
    statusMessage?: string
    needsHuman?: boolean
    humanReason?: string
    content?: {
      platform: string
      contentId: string
      url: string
      title: string
      author: string | null
      publishedAt: string | null
    }
    warnings?: string[]
  }
  createdAt: string
  updatedAt: string
}

export function createCommentJob(input: {
  url: string
  maxComments: number
  includeReplies: boolean
  xhsMode?: XhsCollectMode
  ecomMode?: EcommerceCollectMode
  reviewFilter?: ReviewFilter
  sortMode?: CommentSortMode
  maxParentPages?: number
  maxReplyRoots?: number
  maxReplyPagesPerRoot?: number
  maxTotalRequests?: number
  interactive?: boolean
  accountId?: string
}): Promise<{ id: string; status: string }> {
  return apiFetch('/comments/jobs', { method: 'POST', body: JSON.stringify(input) })
}

export function getCommentJob(id: string): Promise<CommentJobView> {
  return apiFetch<CommentJobView>(`/comments/jobs/${id}`)
}

export function cancelCommentJob(id: string): Promise<{ id: string; status: string }> {
  return apiFetch(`/comments/jobs/${id}/cancel`, { method: 'POST', body: '{}' })
}

export function listStoredComments(
  contentId: string,
  limit = 100_000
): Promise<{ contentId: string; total: number; comments: StoredCommentRow[] }> {
  return apiFetch(
    `/comments?contentId=${encodeURIComponent(contentId)}&limit=${encodeURIComponent(String(limit))}`
  )
}

export function listCollectRecords(params: {
  platform?: string
  q?: string
  limit?: number
  offset?: number
} = {}): Promise<{ items: CollectRecordSummary[]; total: number }> {
  const qs = new URLSearchParams()
  if (params.platform) qs.set('platform', params.platform)
  if (params.q) qs.set('q', params.q)
  if (params.limit !== undefined) qs.set('limit', String(params.limit))
  if (params.offset !== undefined) qs.set('offset', String(params.offset))
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return apiFetch(`/comments/records${suffix}`)
}

export function queryRecordComments(
  recordId: string,
  params: {
    level?: 'all' | 'parent' | 'reply'
    q?: string
    sort?: 'likes' | 'replies' | 'time'
    limit?: number
    offset?: number
  } = {}
): Promise<CommentQueryResult> {
  const qs = new URLSearchParams()
  if (params.level) qs.set('level', params.level)
  if (params.q) qs.set('q', params.q)
  if (params.sort) qs.set('sort', params.sort)
  if (params.limit !== undefined) qs.set('limit', String(params.limit))
  if (params.offset !== undefined) qs.set('offset', String(params.offset))
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return apiFetch(`/comments/records/${encodeURIComponent(recordId)}/comments${suffix}`)
}

export function deleteCollectRecord(recordId: string): Promise<{ id: string; deleted: boolean }> {
  return apiFetch(`/comments/records/${encodeURIComponent(recordId)}`, { method: 'DELETE' })
}
