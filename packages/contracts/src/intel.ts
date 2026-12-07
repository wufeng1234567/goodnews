import { z } from 'zod'

export const intelFeedbackStatusSchema = z.enum(['open', 'applied', 'dismissed'])
export type IntelFeedbackStatus = z.infer<typeof intelFeedbackStatusSchema>

export const createIntelFeedbackSchema = z.object({
  query: z.string().trim().min(1).max(300),
  hostAgent: z.string().trim().max(80).optional(),
  intent: z.string().trim().max(80).optional(),
  usedTools: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
  recallCount: z.number().int().min(0).max(500).optional(),
  qualityScore: z.number().int().min(1).max(5),
  gaps: z.array(z.string().trim().min(1).max(400)).max(20).optional(),
  suggestions: z.array(z.string().trim().min(1).max(400)).max(20).optional(),
  appliedActions: z.array(z.string().trim().min(1).max(300)).max(20).optional()
})
export type CreateIntelFeedbackInput = z.infer<typeof createIntelFeedbackSchema>

export const updateIntelFeedbackSchema = z.object({
  status: intelFeedbackStatusSchema.optional(),
  appliedActions: z.array(z.string().trim().min(1).max(300)).max(20).optional()
})
export type UpdateIntelFeedbackInput = z.infer<typeof updateIntelFeedbackSchema>

export const readXTweetInputSchema = z.object({
  url: z.string().trim().min(1).max(500)
})
export type ReadXTweetInput = z.infer<typeof readXTweetInputSchema>

export const readSourceInputSchema = z.object({
  url: z.string().trim().min(1).max(1000),
  followLinks: z.boolean().optional(),
  maxFollowLinks: z.number().int().min(1).max(4).optional()
})
export type ReadSourceInput = z.infer<typeof readSourceInputSchema>

export const readSourcesBatchInputSchema = z.object({
  urls: z.array(z.string().trim().min(1).max(1000)).min(1).max(6),
  followLinks: z.boolean().optional(),
  maxFollowLinks: z.number().int().min(1).max(3).optional()
})
export type ReadSourcesBatchInput = z.infer<typeof readSourcesBatchInputSchema>

export const cacheImagesInputSchema = z.object({
  urls: z.array(z.string().trim().min(1).max(1500)).min(1).max(12)
})
export type CacheImagesInput = z.infer<typeof cacheImagesInputSchema>

export type CachedImageItem = {
  ok: boolean
  url: string
  fileName?: string
  mime?: string
  bytes?: number
  mediaUrl?: string
  cachePath?: string
  cached?: boolean
  error?: string
}

export type CacheImagesResult = {
  items: CachedImageItem[]
}

export type LocalDownloadedImage = {
  url: string
  localPath: string
  mediaUrl: string
  mime: string
  bytes: number
  source: 'post' | 'comment' | 'linked'
  commentIndex?: number
  author?: string | null
}

export type ReadSourceKind = 'x' | 'hackernews' | 'github' | 'v2ex' | 'telegram' | 'reddit' | 'webpage'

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
  fetchStrategy?: string
  fallbackReason?: string
  error?: string
}

export type ReadSourcesBatchResult = {
  items: ReadSourceResult[]
}

export const searchIntelMemorySchema = z.object({
  q: z.string().trim().min(1).max(200),
  platform: z.string().trim().max(40).optional(),
  limit: z.coerce.number().int().min(1).max(40).optional()
})
export type SearchIntelMemoryInput = z.infer<typeof searchIntelMemorySchema>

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

export type IntelFeedbackEntry = {
  id: string
  query: string
  hostAgent: string
  intent: string | null
  usedTools: string[]
  recallCount: number | null
  qualityScore: number
  gaps: string[]
  suggestions: string[]
  appliedActions: string[]
  status: IntelFeedbackStatus
  createdAt: string
  updatedAt: string
}

export type IntelDiagnosticsSnapshot = {
  generatedAt: string
  xBloggers: {
    total: number
    enabled: number
    fetched: number
    staleOver24h: number
    failedCount: number
    failedHandles: string[]
    emptyCount?: number
    emptyHandles?: string[]
    totalStoredPosts: number
  }
  xSearchConfig: {
    mode: 'zero_login'
    indexProvider: string
    hasIndexApiKey: boolean
    allowLocalCookieFallback: boolean
  }
  xAccountsSummary: {
    total: number
    ready: number
    suspended: number
    expired: number
    cooldown: number
  }
  recentSearches: Array<{
    id: string
    query: string
    scope: string
    timeRange: string
    createdAt: string
    totalItems: number
    xCount: number
    failedChannels: string[]
  }>
  feedbackSummary: {
    openCount: number
    appliedCount: number
    recentOpen: IntelFeedbackEntry[]
  }
  counts: {
    bookmarks: number
    globalHot: number
    sources: number
    intelMemory?: number
  }
}

export type IntelLink = {
  text: string
  url: string
}

export type ReadXTweetResult = {
  ok: boolean
  url: string
  author: string | null
  title: string | null
  publishedAt: string | null
  metrics: {
    likes?: number
    retweets?: number
    comments?: number
    views?: number
  }
  content: string | null
  images?: string[]
  comments?: ReadSourceComment[]
  links: IntelLink[]
  error?: string
}
