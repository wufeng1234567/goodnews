import { apiFetch } from './client'
import { readPostSse } from './sse'

export type XBloggerFeedMode = 'tracked' | 'following'
export type XBloggerPostType = 'original' | 'quote' | 'retweet' | 'reply'
export type XBloggerTimeRange = '24h' | '7d' | '30d' | '90d'
export type XBloggerDigestPreset = 'auto' | 'deals' | 'releases' | 'pitfalls'

export type XBloggerView = {
  id: string
  handle: string
  displayName: string | null
  xUserId: string | null
  bio: string | null
  followersCount: number | null
  avatarUrl: string | null
  groupName: string
  sourceAccountId: string | null
  enabled: boolean
  pinned: boolean
  lastFetchedAt: string | null
  lastStatus: string | null
  lastError: string | null
  createdAt: string
  updatedAt: string
}

export type XFollowingCandidate = {
  handle: string
  displayName: string | null
  xUserId: string | null
  bio: string | null
  followersCount: number | null
  avatarUrl: string | null
  alreadyTracked: boolean
}

export type XBloggerPostMetrics = {
  likes?: number
  retweets?: number
  replies?: number
  bookmarks?: number
  views?: number
}

export type XBloggerPostView = {
  id: string
  tweetId: string
  mode: XBloggerFeedMode
  sourceAccountId: string | null
  bloggerHandle: string
  bloggerName: string | null
  postType: XBloggerPostType
  title: string
  summary: string
  zhBrief: string | null
  url: string
  publishedAt: string | null
  fetchedAt: string
  metrics: XBloggerPostMetrics
  quotedText: string | null
  lang: string | null
}

export type XBloggerDigestHighlight = {
  topic: string
  summary: string
  bloggers: string[]
  urls: string[]
  tag?: string
}

export type XBloggerDigestView = {
  id: string
  mode: XBloggerFeedMode
  timeRange: XBloggerTimeRange
  digestPreset?: XBloggerDigestPreset
  accountId: string | null
  groupName: string | null
  summary: string
  highlights: XBloggerDigestHighlight[]
  postCount: number
  bloggerCount: number
  createdAt: string
}

export type XBloggerDigestHistoryEntry = {
  id: string
  mode: XBloggerFeedMode
  timeRange: XBloggerTimeRange
  accountId: string | null
  groupName: string | null
  summary: string
  postCount: number
  bloggerCount: number
  createdAt: string
}

export type XBloggerCaptureResult = {
  mode: XBloggerFeedMode
  timeRange: XBloggerTimeRange
  posts: XBloggerPostView[]
  fetchedCount: number
  newCount: number
  usedAccounts: string[]
  warnings: string[]
  digest: XBloggerDigestView | null
}

export type XBloggerStreamEvent =
  | {
      type: 'stage'
      stage: 'prepare' | 'fetch' | 'summarize' | 'done'
      label: string
      detail?: string
    }
  | {
      type: 'batch_start'
      batchId: string
      label: string
      accountHandle: string | null
      handles: string[]
    }
  | {
      type: 'batch_done'
      batchId: string
      label: string
      accountHandle: string | null
      status: 'ok' | 'failed' | 'skipped' | 'fallback'
      count: number
      error?: string
    }
  | {
      type: 'posts'
      items: XBloggerPostView[]
    }
  | {
      type: 'digest'
      digest: XBloggerDigestView
    }
  | {
      type: 'done'
      result: XBloggerCaptureResult
    }
  | {
      type: 'error'
      message: string
    }

export function listXBloggers(params?: {
  groupName?: string
  enabledOnly?: boolean
}): Promise<{ items: XBloggerView[]; groups: string[] }> {
  const q = new URLSearchParams()
  if (params?.groupName && params.groupName !== 'all') q.set('groupName', params.groupName)
  if (params?.enabledOnly !== undefined) q.set('enabledOnly', String(params.enabledOnly))
  const suffix = q.toString() ? `?${q.toString()}` : ''
  return apiFetch<{ items: XBloggerView[]; groups: string[] }>(`/x/bloggers${suffix}`)
}

export function addXBloggers(input: {
  rawText?: string
  items?: Array<{
    handle: string
    displayName?: string | null
    xUserId?: string | null
    bio?: string | null
    followersCount?: number | null
    avatarUrl?: string | null
    sourceAccountId?: string | null
  }>
  groupName?: string
}): Promise<{ added: XBloggerView[]; skipped: number }> {
  return apiFetch<{ added: XBloggerView[]; skipped: number }>('/x/bloggers', {
    method: 'POST',
    body: JSON.stringify(input)
  })
}

export function updateXBlogger(
  id: string,
  patch: {
    displayName?: string
    groupName?: string
    enabled?: boolean
    pinned?: boolean
  }
): Promise<XBloggerView> {
  return apiFetch<XBloggerView>(`/x/bloggers/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch)
  })
}

export function deleteXBlogger(id: string): Promise<{ id: string; removed: boolean }> {
  return apiFetch<{ id: string; removed: boolean }>(`/x/bloggers/${encodeURIComponent(id)}`, {
    method: 'DELETE'
  })
}

export function syncXAccountFollowing(accountId?: string): Promise<{
  accountId: string
  accountHandle: string | null
  users: XFollowingCandidate[]
  warnings: string[]
}> {
  return apiFetch('/x/bloggers/sync-following', {
    method: 'POST',
    body: JSON.stringify(accountId ? { accountId } : {})
  })
}

export function listXBloggerPosts(params?: {
  mode?: XBloggerFeedMode
  timeRange?: XBloggerTimeRange
  handle?: string
  groupName?: string
  accountId?: string
  postType?: 'all' | 'original_quote' | 'retweet' | 'reply'
  q?: string
  limit?: number
}): Promise<{ items: XBloggerPostView[] }> {
  const q = new URLSearchParams()
  if (params?.mode) q.set('mode', params.mode)
  if (params?.timeRange) q.set('timeRange', params.timeRange)
  if (params?.handle) q.set('handle', params.handle)
  if (params?.groupName && params.groupName !== 'all') q.set('groupName', params.groupName)
  if (params?.accountId) q.set('accountId', params.accountId)
  if (params?.postType) q.set('postType', params.postType)
  if (params?.q?.trim()) q.set('q', params.q.trim())
  if (params?.limit !== undefined) q.set('limit', String(params.limit))
  return apiFetch<{ items: XBloggerPostView[] }>(`/x/bloggers/posts?${q.toString()}`)
}

export function streamXBloggerCapture(
  input: {
    mode?: XBloggerFeedMode
    timeRange?: XBloggerTimeRange
    digestPreset?: XBloggerDigestPreset
    accountId?: string
    groupName?: string
    handles?: string[]
    includeRetweets?: boolean
    includeReplies?: boolean
    useLlm?: boolean
  },
  onEvent: (event: XBloggerStreamEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  return readPostSse<XBloggerStreamEvent>('/x/bloggers/capture/stream', input, {
    onEvent,
    ...(signal ? { signal } : {}),
    errorMessage: '关注博主抓取流式接口不可用'
  })
}

export function summarizeStoredBloggerPosts(input: {
  mode?: XBloggerFeedMode
  timeRange?: XBloggerTimeRange
  digestPreset?: XBloggerDigestPreset
  accountId?: string
  groupName?: string
  handle?: string
}): Promise<{ digest: XBloggerDigestView; posts: XBloggerPostView[]; warning?: string }> {
  return apiFetch('/x/bloggers/summarize', {
    method: 'POST',
    body: JSON.stringify(input)
  })
}

export function listXBloggerDigests(limit = 15): Promise<{
  items: XBloggerDigestHistoryEntry[]
  latest: XBloggerDigestView | null
}> {
  return apiFetch(`/x/bloggers/digests?limit=${limit}`)
}

export function getXBloggerDigest(id: string): Promise<XBloggerDigestView> {
  return apiFetch<XBloggerDigestView>(`/x/bloggers/digests/${encodeURIComponent(id)}`)
}

export function deleteXBloggerDigest(id: string): Promise<{ id: string; deleted: boolean }> {
  return apiFetch<{ id: string; deleted: boolean }>(
    `/x/bloggers/digests/${encodeURIComponent(id)}`,
    { method: 'DELETE' }
  )
}

export type CuratedXBloggerPreset = {
  handle: string
  displayName: string
  groupName: string
  bio: string
  alreadyTracked: boolean
}

export function listCuratedXBloggers(): Promise<{ items: CuratedXBloggerPreset[] }> {
  return apiFetch<{ items: CuratedXBloggerPreset[] }>('/x/bloggers/presets')
}

export function importCuratedXBloggers(
  handles?: string[]
): Promise<{ added: XBloggerView[]; skipped: number }> {
  return apiFetch<{ added: XBloggerView[]; skipped: number }>('/x/bloggers/presets/import', {
    method: 'POST',
    body: JSON.stringify(handles && handles.length > 0 ? { handles } : {})
  })
}
