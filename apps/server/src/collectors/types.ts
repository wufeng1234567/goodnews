import type { CommentFetchStats } from '@goodnews/contracts'

export type Platform = 'bilibili' | 'douyin' | 'xiaohongshu' | 'taobao' | 'jd'

export type CollectedContent = {
  platform: Platform
  contentId: string
  url: string
  title: string
  author: string | null
  publishedAt: string | null
  raw: Record<string, unknown>
}

export type CollectedComment = {
  platformCommentId: string
  parentPlatformCommentId: string | null
  text: string
  likeCount: number
  replyCount: number
  publishedAt: string | null
  depth: number
  replies: CollectedComment[]
}

export type CollectResult = {
  content: CollectedContent
  comments: CollectedComment[]
  totalFetched: number
  warnings: string[]
  fetchStats?: CommentFetchStats
}
