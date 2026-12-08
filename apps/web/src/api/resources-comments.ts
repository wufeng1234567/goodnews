import { apiFetch } from './client'
import type {
  CollectRecordSummary,
  CommentHotVoiceSummary,
  CommentInsightScene,
  CommentSortMode,
  CommentThreadDebateItem
} from './social-collect'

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

export type CommentInsightsInput = {
  contentId?: string
  url?: string
  rawText?: string
  sourcePlatform?: CommentInsightSourcePlatform
  productName?: string
  category?: 'auto' | 'daily_care' | 'general'
  sceneOverride?: 'auto' | 'commerce' | 'discussion'
  forceRefresh?: boolean
  maxComments?: number
  includeReplies?: boolean
  sortMode?: CommentSortMode
  maxParentPages?: number
  maxReplyRoots?: number
  maxReplyPagesPerRoot?: number
}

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
    raw: {
      desc?: string
      images?: string[]
      tags?: string[]
      metrics?: Record<string, number>
      stats?: Record<string, number>
      coverUrl?: string | null
    } & Record<string, unknown>
  }
  insights: CommentInsightsResult | null
  insightsUpdatedAt: string | null
}

export function getCollectRecord(recordId: string): Promise<CollectRecordDetail> {
  return apiFetch<CollectRecordDetail>(`/comments/records/${encodeURIComponent(recordId)}`)
}

export function analyzeCommentInsights(
  input: CommentInsightsInput,
  options?: { signal?: AbortSignal }
): Promise<CommentInsightsResult> {
  return apiFetch<CommentInsightsResult>('/comments/insights', {
    method: 'POST',
    body: JSON.stringify(input),
    ...(options?.signal ? { signal: options.signal } : {})
  })
}
