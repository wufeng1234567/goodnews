import { apiFetch } from './client'

export type XhsCollectMode = 'safe_note_only' | 'guarded_comments'
export type PlatformAuthMode = 'guest_free' | 'guest_first' | 'login_guarded'
export type PlatformRiskLevel = 'low' | 'medium' | 'high'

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
}

export function collectComments(input: {
  url: string
  maxComments: number
  includeReplies: boolean
  xhsMode?: XhsCollectMode
}): Promise<CollectResponse> {
  return apiFetch<CollectResponse>('/comments/fetch', {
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
