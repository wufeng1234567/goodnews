import type {
  CollectRecordDetail,
  CommentAuthorMeta,
  DiscoverSocialVideosResult
} from '@goodnews/contracts'
import type { GoodNewsClient } from './client.js'
import {
  buildSourceCitation,
  currentServerTime,
  formatPublishedTimeFields
} from './formatters.js'

export type StoredRecordCommentsPage = {
  contentId: string
  total: number
  filteredTotal: number
  parentTotal: number
  replyTotal: number
  comments: Array<{
    id: string
    platformCommentId: string
    parentPlatformCommentId: string | null
    text: string
    likeCount: number
    replyCount: number
    publishedAt: string | null
    depth: number
    authorName?: string | null
    authorUid?: string | null
    authorUrl?: string | null
    ipLocation?: string | null
    authorMeta?: CommentAuthorMeta
  }>
}

export async function readLocalRecordPayload(params: {
  client: GoodNewsClient
  recordId: string
  nowMs: number
  platformLabels: Record<string, string>
  clipText: (text: string | null | undefined, max?: number) => string
  extractNoteExtras: (raw: Record<string, unknown> | undefined) => Record<string, unknown>
}) {
  const { client, recordId, nowMs, platformLabels, clipText, extractNoteExtras } = params
  const encoded = encodeURIComponent(recordId)
  const detail = await client.requestJson<CollectRecordDetail>('GET', `/comments/records/${encoded}`)
  const page = await client.requestJson<StoredRecordCommentsPage>(
    'GET',
    `/comments/records/${encoded}/comments?level=all&sort=likes&limit=80&offset=0`
  )
  const rec = detail.record
  const platformLabel = platformLabels[rec.platform] ?? rec.platform
  const timeFields = formatPublishedTimeFields(rec.publishedAt, nowMs)

  const byId = new Map(page.comments.map((c) => [c.platformCommentId, clipText(c.text, 60)]))
  const formatItem = (c: StoredRecordCommentsPage['comments'][number]) => ({
    id: c.platformCommentId,
    text: clipText(c.text, 360),
    likeCount: c.likeCount,
    replyCount: c.replyCount,
    isReply: Boolean(c.parentPlatformCommentId),
    ...(c.parentPlatformCommentId
      ? {
          parentCommentId: c.parentPlatformCommentId,
          parentPreview: byId.get(c.parentPlatformCommentId) ?? null
        }
      : {}),
    ...(c.authorName ? { authorName: c.authorName } : {}),
    ...(c.authorUid ? { authorUid: c.authorUid } : {}),
    ...(c.ipLocation ? { ipLocation: c.ipLocation } : {}),
    ...(c.authorUrl ? { authorUrl: c.authorUrl } : {}),
    ...(c.authorMeta && Object.keys(c.authorMeta).length > 0 ? { authorMeta: c.authorMeta } : {}),
    ...formatPublishedTimeFields(c.publishedAt, nowMs)
  })

  const formatted = page.comments.map(formatItem)
  return {
    serverTime: currentServerTime(nowMs),
    mode: 'local_record',
    recordId: rec.id,
    localContentId: rec.id,
    platform: rec.platform,
    platformLabel,
    title: rec.title,
    author: rec.author,
    ...(rec.authorUid ? { authorUid: rec.authorUid } : {}),
    url: rec.url,
    collectedAt: rec.collectedAt,
    hasInsights: rec.hasInsights,
    scene: rec.scene,
    ...timeFields,
    sourceCitation: buildSourceCitation({
      platform: platformLabel,
      source: `${platformLabel} · 本地采集记录`,
      author: rec.author,
      publishedTime: timeFields.publishedTime,
      nowMs
    }),
    totalFetched: rec.commentCount,
    parentCount: rec.parentCount,
    replyCount: rec.replyCount,
    returnedComments: formatted.length,
    ...(rec.fetchStats ? { fetchStats: rec.fetchStats } : {}),
    warnings: rec.warnings ?? [],
    ...extractNoteExtras(rec.raw),
    topParentComments: formatted.filter((c) => !c.isReply).slice(0, 15),
    topSubReplies: formatted.filter((c) => c.isReply).slice(0, 15),
    comments: formatted
  }
}

export type DiscoverResult = DiscoverSocialVideosResult
