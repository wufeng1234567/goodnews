import { z } from 'zod'
import {
  commentSortModeSchema,
  ecommerceCollectModeSchema,
  reviewFilterSchema,
  socialCollectPlatformSchema,
  type CommentHotVoiceSummary,
  type CommentInsightScene,
  type CommentThreadDebateItem,
  type CollectRecordSummary,
  type EcommerceCollectMode,
  type ReviewFilter,
  type SocialCollectPlatform
} from './social-collect.js'
export {
  ecommerceCollectModeSchema,
  reviewFilterSchema,
  socialCollectPlatformSchema,
  type EcommerceCollectMode,
  type ReviewFilter,
  type SocialCollectPlatform
}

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

export type TraceRelation =
  | 'root'
  | 'parent'
  | 'quote'
  | 'comment_branch'
  | 'comment_link'
  | 'post_link'
  | 'author_history'

export type TraceStance = 'supports' | 'contradicts' | 'context' | 'unverified'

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
    traceEdges?: number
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
  parentUrl?: string | null
  quotedUrl?: string | null
  collapsedLowSignalCount?: number
  comments?: ReadSourceComment[]
  links: IntelLink[]
  error?: string
}

export const authorHistoryPlatformSchema = z.enum(['x', 'github', 'v2ex', 'reddit'])
export type AuthorHistoryPlatform = z.infer<typeof authorHistoryPlatformSchema>

export const authorHistoryInputSchema = z.object({
  platform: authorHistoryPlatformSchema.default('x'),
  author: z.string().trim().min(1).max(100),
  q: z.string().trim().max(200).optional(),
  timeRange: z.enum(['7d', '30d', '90d', 'all']).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
  includeReplies: z.boolean().optional(),
  includeRetweets: z.boolean().optional(),
  expandTopComments: z.coerce.number().int().min(0).max(4).optional()
})
export type AuthorHistoryInput = z.infer<typeof authorHistoryInputSchema>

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

export const traceSourceInputSchema = z.object({
  url: z.string().trim().min(1).max(1000),
  focusQuery: z.string().trim().max(200).optional(),
  maxDepth: z.coerce.number().int().min(1).max(2).optional(),
  maxBranches: z.coerce.number().int().min(1).max(8).optional(),
  includeParent: z.boolean().optional(),
  includeCommentLinks: z.boolean().optional(),
  expandCommentBranches: z.coerce.number().int().min(0).max(3).optional(),
  includeAuthorHistory: z.boolean().optional(),
  authorHistoryLimit: z.coerce.number().int().min(5).max(30).optional(),
  saveEdges: z.boolean().optional()
})
export type TraceSourceInput = z.infer<typeof traceSourceInputSchema>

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

export const queryTraceEdgesSchema = z.object({
  url: z.string().trim().max(1000).optional(),
  author: z.string().trim().max(100).optional(),
  sessionId: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional()
})
export type QueryTraceEdgesInput = z.infer<typeof queryTraceEdgesSchema>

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

export const querySourceReputationSchema = z.object({
  author: z.string().trim().max(120).optional(),
  domain: z.string().trim().max(200).optional(),
  url: z.string().trim().max(1000).optional(),
  tier: z.enum(['trusted', 'neutral', 'caution']).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional()
})
export type QuerySourceReputationInput = z.infer<typeof querySourceReputationSchema>

export type SourceReputationListResult = {
  items: SourceReputationEntry[]
  summary: {
    totalTracked: number
    cautionCount: number
    trustedCount: number
  }
}

export type CommentInsightStance = 'praise' | 'complaint' | 'question' | 'neutral'

export type CommentInsightSourcePlatform =
  | 'bilibili'
  | 'douyin'
  | 'xiaohongshu'
  | 'taobao'
  | 'jd'
  | 'pasted'
  | 'other'

export type CommentInsightSnippet = {
  id: string
  text: string
  author?: string | null
  authorUid?: string | null
  ipLocation?: string | null
  likeCount: number
  replyCount: number
  stance: CommentInsightStance
  dimensions: string[]
  isReply?: boolean
  parentId?: string | null
  parentQuote?: string | null
}

export type CommentInsightDimensionSummary = {
  key: string
  label: string
  totalHits: number
  praiseCount: number
  complaintCount: number
  questionCount: number
  sampleQuotes: string[]
}

export type CommentInsightTopicIdea = {
  angle: string
  hookTitle: string
  targetPain: string
  evidenceCount: number
}

export type CommentInsightFaqItem = {
  question: string
  frequency: number
  sampleComment: string
}

export const commentInsightsInputSchema = z
  .object({
    contentId: z.string().trim().min(1).max(120).optional(),
    url: z.string().trim().min(5).max(2000).optional(),
    rawText: z.string().trim().min(1).max(120_000).optional(),
    sourcePlatform: z
      .enum(['bilibili', 'douyin', 'xiaohongshu', 'taobao', 'jd', 'pasted', 'other'])
      .optional(),
    productName: z.string().trim().max(120).optional(),
    category: z.enum(['auto', 'daily_care', 'general']).optional(),
    sceneOverride: z.enum(['auto', 'commerce', 'discussion']).optional(),
    forceRefresh: z.boolean().optional(),
    maxComments: z.coerce.number().int().min(10).max(2000).optional(),
    includeReplies: z.boolean().optional(),
    sortMode: commentSortModeSchema.optional(),
    ecomMode: ecommerceCollectModeSchema.optional(),
    reviewFilter: reviewFilterSchema.optional(),
    maxParentPages: z.coerce.number().int().min(1).max(25).optional(),
    maxReplyRoots: z.coerce.number().int().min(0).max(30).optional(),
    maxReplyPagesPerRoot: z.coerce.number().int().min(1).max(5).optional()
  })
  .refine((v) => Boolean(v.contentId || v.url || v.rawText), {
    message: '请至少提供 contentId、url 或 rawText 之一'
  })
export type CommentInsightsInput = z.infer<typeof commentInsightsInputSchema>

export type CommentInsightsResult = {
  ok: boolean
  source: {
    mode: 'content_id' | 'url_collect' | 'pasted_text'
    platform: CommentInsightSourcePlatform
    title: string
    url: string | null
    author: string | null
    contentId: string | null
    productName: string | null
    category: 'daily_care' | 'general'
    scene?: CommentInsightScene
  }
  stats: {
    totalRaw: number
    effectiveCount: number
    collapsedWaterCount: number
    praiseCount: number
    complaintCount: number
    questionCount: number
    neutralCount: number
  }
  dimensions: CommentInsightDimensionSummary[]
  topPraises: CommentInsightSnippet[]
  topComplaints: CommentInsightSnippet[]
  topQuestions: CommentInsightSnippet[]
  faqItems: CommentInsightFaqItem[]
  topicIdeas: CommentInsightTopicIdea[]
  complianceReminders: string[]
  warnings: string[]
  markdownBrief: string
  generatedAt: string
  hotVoice?: CommentHotVoiceSummary
  topParentHot?: CommentInsightSnippet[]
  topReplyHot?: CommentInsightSnippet[]
  threadDebates?: CommentThreadDebateItem[]
}

export type CollectRecordDetail = {
  record: CollectRecordSummary & {
    raw: Record<string, unknown>
  }
  insights: CommentInsightsResult | null
  insightsUpdatedAt: string | null
}

export const xhsCollectModeSchema = z.enum(['safe_note_only', 'guarded_comments'])
export type XhsCollectMode = z.infer<typeof xhsCollectModeSchema>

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
