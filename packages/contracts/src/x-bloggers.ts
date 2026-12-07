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
