import { z } from 'zod'

export const socialCollectPlatformSchema = z.enum([
  'bilibili',
  'douyin',
  'xiaohongshu',
  'taobao',
  'jd'
])
export type SocialCollectPlatform = z.infer<typeof socialCollectPlatformSchema>

export const ecommerceCollectModeSchema = z.enum(['safe_probe', 'guarded_comments'])
export type EcommerceCollectMode = z.infer<typeof ecommerceCollectModeSchema>

export const reviewFilterSchema = z.enum(['all_hot', 'negative', 'append', 'with_media'])
export type ReviewFilter = z.infer<typeof reviewFilterSchema>

export const commentSortModeSchema = z.enum(['hot', 'latest'])
export type CommentSortMode = z.infer<typeof commentSortModeSchema>

export const commentFetchBudgetSchema = z.object({
  sortMode: commentSortModeSchema.optional(),
  maxParentPages: z.coerce.number().int().min(1).max(25).optional(),
  maxReplyRoots: z.coerce.number().int().min(0).max(30).optional(),
  maxReplyPagesPerRoot: z.coerce.number().int().min(1).max(5).optional(),
  maxTotalRequests: z.coerce.number().int().min(1).max(80).optional()
})
export type CommentFetchBudget = z.infer<typeof commentFetchBudgetSchema>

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

export type CollectContentKind =
  | 'multi_review'
  | 'pitfall_debunk'
  | 'single_seed'
  | 'official_or_promo'
  | 'general'

export type CollectWorthinessTier = 'recommended' | 'worth_trying' | 'low_value'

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
  platform: SocialCollectPlatform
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

export const discoverSocialVideosOrderSchema = z.enum([
  'smart',
  'comments',
  'pubdate',
  'click',
  'totalrank'
])
export type DiscoverSocialVideosOrder = z.infer<typeof discoverSocialVideosOrderSchema>

export const discoverSocialVideosInputSchema = z.object({
  query: z.string().trim().min(1).max(120),
  order: discoverSocialVideosOrderSchema.optional(),
  limit: z.coerce.number().int().min(1).max(25).optional()
})
export type DiscoverSocialVideosInput = z.infer<typeof discoverSocialVideosInputSchema>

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

export type CommentInsightScene = 'commerce' | 'discussion'

export type CommentThreadDebateKind =
  | 'debunk'
  | 'append_reversal'
  | 'answered_qa'
  | 'echo_pain'
  | 'hot_discussion'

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

export const exportFormatSchema = z.enum(['xlsx', 'csv', 'json', 'md', 'txt'])
export type ExportFormat = z.infer<typeof exportFormatSchema>

export const exportFieldSchema = z.enum([
  'text',
  'images',
  'authorName',
  'authorUid',
  'authorUrl',
  'ipLocation',
  'authorMeta',
  'likeCount',
  'replyCount',
  'publishedAt',
  'depth',
  'platformCommentId',
  'parentPlatformCommentId'
])
export type ExportField = z.infer<typeof exportFieldSchema>

export const exportFilterSchema = z.object({
  level: z.enum(['all', 'parent', 'reply']).optional(),
  q: z.string().trim().max(120).optional(),
  sort: z.enum(['likes', 'replies', 'time']).optional()
})
export type ExportFilter = z.infer<typeof exportFilterSchema>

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
