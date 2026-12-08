import { randomUUID } from 'node:crypto'
import type {
  CollectRecordDetail,
  CollectRecordSummary,
  CommentAuthorMeta,
  CommentFetchStats,
  CommentInsightsResult
} from '@goodnews/contracts'
import type { Db } from '../connection.js'
import type { CollectedComment, CollectedContent } from '../../../collectors/types.js'

export type StoredComment = {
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
  images: string[]
}

export type StoredContent = {
  id: string
  platform: string
  contentId: string
  url: string
  title: string
  author: string | null
  authorUid: string | null
  publishedAt: string | null
  collectedAt: string
}

type ContentRow = {
  id: string
  platform: string
  content_id: string
  url: string
  title: string | null
  author: string | null
  author_uid: string | null
  published_at: string | null
  collected_at: string
  raw_json?: string | null
  fetch_stats_json?: string | null
  warnings_json?: string | null
  insights_json?: string | null
  insights_updated_at?: string | null
}

type RecordListRow = ContentRow & {
  comment_count: number
  parent_count: number
  reply_count: number
}

type CommentRowDb = {
  id: string
  platform_comment_id: string
  parent_platform_id: string | null
  text: string
  like_count: number
  reply_count: number
  published_at: string | null
  depth: number
  author_name: string | null
  author_uid: string | null
  author_avatar: string | null
  author_url: string | null
  ip_location: string | null
  author_meta_json: string | null
  images_json?: string | null
}

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function mapCommentRow(row: CommentRowDb): StoredComment {
  const rawImages = safeParseJson<unknown>(row.images_json, [])
  const images = Array.isArray(rawImages)
    ? rawImages.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((s) => s.trim())
    : []
  return {
    id: row.id,
    platformCommentId: row.platform_comment_id,
    parentPlatformCommentId: row.parent_platform_id,
    text: row.text,
    likeCount: row.like_count,
    replyCount: row.reply_count,
    publishedAt: row.published_at,
    depth: row.depth,
    authorName: row.author_name ?? null,
    authorUid: row.author_uid ?? null,
    authorAvatar: row.author_avatar ?? null,
    authorUrl: row.author_url ?? null,
    ipLocation: row.ip_location ?? null,
    authorMeta: safeParseJson<CommentAuthorMeta>(row.author_meta_json, {}),
    images
  }
}

function mapRecordSummary(row: RecordListRow): CollectRecordSummary {
  const insights = safeParseJson<CommentInsightsResult | null>(row.insights_json, null)
  const fetchStats = safeParseJson<CommentFetchStats | null>(row.fetch_stats_json, null)
  const warnings = safeParseJson<string[]>(row.warnings_json, [])
  return {
    id: row.id,
    platform: row.platform,
    contentId: row.content_id,
    url: row.url,
    title: row.title ?? '',
    author: row.author,
    authorUid: row.author_uid ?? null,
    publishedAt: row.published_at,
    collectedAt: row.collected_at,
    commentCount: Number(row.comment_count ?? 0),
    parentCount: Number(row.parent_count ?? 0),
    replyCount: Number(row.reply_count ?? 0),
    hasInsights: Boolean(insights),
    scene: insights?.source?.scene ?? null,
    fetchStats,
    warnings: Array.isArray(warnings) ? warnings : []
  }
}

function escapeLikePattern(q: string): string {
  return q.replace(/[\\%_]/g, (ch) => `\\${ch}`)
}

function isPlaceholderContentTitle(title: string | null | undefined): boolean {
  const trimmed = (title ?? '').trim()
  if (!trimmed) return true
  return (
    /^(?:抖音视频|小红书笔记|淘宝\/天猫商品|天猫商品|淘宝商品|京东商品)(?:\s+\S+)?$/.test(trimmed) ||
    trimmed === '小红书笔记（详情接口未返回）' ||
    trimmed === '未命名视频' ||
    trimmed === '商品详情页'
  )
}

function serializeSafeRawJson(raw: Record<string, unknown>, maxLen = 200_000): string {
  const initial = JSON.stringify(raw)
  if (initial.length <= maxLen) return initial
  const trimmed: Record<string, unknown> = { ...raw }
  const entries = Object.entries(trimmed)
    .map(([key, val]) => [key, JSON.stringify(val)?.length ?? 0] as const)
    .sort((a, b) => b[1] - a[1])
  for (const [key] of entries) {
    const val = trimmed[key]
    if (typeof val === 'string' && val.length > 2_000) {
      trimmed[key] = `${val.slice(0, 2_000)}…`
    } else if (Array.isArray(val) && val.length > 20) {
      trimmed[key] = val.slice(0, 20)
    } else if (val && typeof val === 'object') {
      trimmed[key] = '[truncated]'
    }
    const next = JSON.stringify(trimmed)
    if (next.length <= maxLen) return next
  }
  if (typeof trimmed.desc === 'string') {
    return JSON.stringify({ desc: trimmed.desc.slice(0, 1_000), truncated: true })
  }
  return JSON.stringify({ truncated: true })
}

export class ContentRepository {
  constructor(private readonly db: Db) {}

  upsertContent(
    content: CollectedContent,
    meta?: { fetchStats?: CommentFetchStats; warnings?: string[] }
  ): StoredContent {
    const existing = this.db
      .prepare('SELECT id, title, author, author_uid, published_at, raw_json FROM contents WHERE platform = ? AND content_id = ?')
      .get(content.platform, content.contentId) as
      | {
          id: string
          title: string | null
          author: string | null
          author_uid: string | null
          published_at: string | null
          raw_json: string | null
        }
      | undefined

    const collectedAt = new Date().toISOString()

    if (existing) {
      const prevRaw = safeParseJson<Record<string, unknown>>(existing.raw_json, {})
      const incomingRaw = content.raw && typeof content.raw === 'object' ? content.raw : {}
      const mergedRaw =
        Object.keys(incomingRaw).length === 0
          ? prevRaw
          : {
              ...prevRaw,
              ...Object.fromEntries(Object.entries(incomingRaw).filter(([, v]) => v !== undefined))
            }
      const rawJson = serializeSafeRawJson(mergedRaw)
      const nextTitle =
        isPlaceholderContentTitle(content.title) &&
        existing.title &&
        !isPlaceholderContentTitle(existing.title)
          ? existing.title
          : content.title
      const nextAuthor = content.author ?? existing.author ?? null

      const sets = [
        'url = ?',
        'title = ?',
        'author = COALESCE(?, author)',
        'author_uid = COALESCE(?, author_uid)',
        'published_at = COALESCE(?, published_at)',
        'collected_at = ?',
        'raw_json = ?'
      ]
      const params: unknown[] = [
        content.url,
        nextTitle,
        content.author,
        content.authorUid ?? null,
        content.publishedAt,
        collectedAt,
        rawJson
      ]
      if (meta?.fetchStats !== undefined) {
        sets.push('fetch_stats_json = ?')
        params.push(JSON.stringify(meta.fetchStats))
      }
      if (meta?.warnings !== undefined) {
        sets.push('warnings_json = ?')
        params.push(JSON.stringify(meta.warnings))
      }
      params.push(existing.id)
      this.db.prepare(`UPDATE contents SET ${sets.join(', ')} WHERE id = ?`).run(...params)

      return {
        id: existing.id,
        platform: content.platform,
        contentId: content.contentId,
        url: content.url,
        title: nextTitle,
        author: nextAuthor,
        authorUid: content.authorUid ?? existing.author_uid ?? null,
        publishedAt: content.publishedAt ?? existing.published_at ?? null,
        collectedAt
      }
    }

    const rawJson = serializeSafeRawJson(content.raw ?? {})
    const id = randomUUID()
    this.db
      .prepare(
        `INSERT INTO contents (
          id, platform, content_id, url, title, author, author_uid, published_at,
          collected_at, raw_json, fetch_stats_json, warnings_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        content.platform,
        content.contentId,
        content.url,
        content.title,
        content.author,
        content.authorUid ?? null,
        content.publishedAt,
        collectedAt,
        rawJson,
        meta?.fetchStats ? JSON.stringify(meta.fetchStats) : null,
        JSON.stringify(meta?.warnings ?? [])
      )

    return {
      id,
      platform: content.platform,
      contentId: content.contentId,
      url: content.url,
      title: content.title,
      author: content.author,
      authorUid: content.authorUid ?? null,
      publishedAt: content.publishedAt,
      collectedAt
    }
  }

  insertComments(contentLocalId: string, comments: CollectedComment[]): number {
    // 冲突时保留更高互动指标并用 COALESCE 补全评论者用户信息（升级旧历史采集）
    const upsert = this.db.prepare(
      `INSERT INTO comments (
        id, content_id, platform_comment_id, parent_platform_id, text,
        like_count, reply_count, published_at, depth, collected_at,
        author_name, author_uid, author_avatar, author_url, ip_location, author_meta_json, images_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(content_id, platform_comment_id) DO UPDATE SET
        like_count = MAX(comments.like_count, excluded.like_count),
        reply_count = MAX(comments.reply_count, excluded.reply_count),
        author_name = COALESCE(excluded.author_name, comments.author_name),
        author_uid = COALESCE(excluded.author_uid, comments.author_uid),
        author_avatar = COALESCE(excluded.author_avatar, comments.author_avatar),
        author_url = COALESCE(excluded.author_url, comments.author_url),
        ip_location = COALESCE(excluded.ip_location, comments.ip_location),
        author_meta_json = CASE
          WHEN excluded.author_meta_json <> '{}' THEN excluded.author_meta_json
          ELSE comments.author_meta_json
        END,
        images_json = CASE
          WHEN excluded.images_json <> '[]' THEN excluded.images_json
          ELSE comments.images_json
        END`
    )

    const now = new Date().toISOString()
    const runOne = (comment: CollectedComment): number => {
      const metaJson =
        comment.authorMeta && Object.keys(comment.authorMeta).length > 0
          ? JSON.stringify(comment.authorMeta)
          : '{}'
      const imagesJson =
        Array.isArray(comment.images) && comment.images.length > 0
          ? JSON.stringify(comment.images.filter((u) => typeof u === 'string' && u.trim().length > 0))
          : '[]'
      const result = upsert.run(
        randomUUID(),
        contentLocalId,
        comment.platformCommentId,
        comment.parentPlatformCommentId,
        comment.text,
        comment.likeCount,
        comment.replyCount,
        comment.publishedAt,
        comment.depth,
        now,
        comment.authorName ?? null,
        comment.authorUid ?? null,
        comment.authorAvatar ?? null,
        comment.authorUrl ?? null,
        comment.ipLocation ?? null,
        metaJson,
        imagesJson
      )
      return result.changes
    }

    let inserted = 0
    const write = this.db.transaction((items: CollectedComment[]) => {
      for (const comment of items) {
        inserted += runOne(comment)
        for (const reply of comment.replies) inserted += runOne(reply)
      }
      if (inserted > 0) {
        this.db
          .prepare('UPDATE contents SET insights_json = NULL, insights_updated_at = NULL WHERE id = ?')
          .run(contentLocalId)
      }
    })

    write(comments)
    return inserted
  }

  saveInsights(contentLocalId: string, insights: CommentInsightsResult): void {
    this.db
      .prepare('UPDATE contents SET insights_json = ?, insights_updated_at = ? WHERE id = ?')
      .run(JSON.stringify(insights), new Date().toISOString(), contentLocalId)
  }

  getContent(id: string): StoredContent | null {
    const row = this.db.prepare('SELECT * FROM contents WHERE id = ?').get(id) as ContentRow | undefined
    if (!row) return null
    return {
      id: row.id,
      platform: row.platform,
      contentId: row.content_id,
      url: row.url,
      title: row.title ?? '',
      author: row.author,
      authorUid: row.author_uid ?? null,
      publishedAt: row.published_at,
      collectedAt: row.collected_at
    }
  }

  listRecords(params: {
    platform?: string
    q?: string
    limit?: number
    offset?: number
  }): { items: CollectRecordSummary[]; total: number } {
    const conds: string[] = []
    const binds: unknown[] = []
    if (params.platform?.trim()) {
      conds.push('c.platform = ?')
      binds.push(params.platform.trim())
    }
    if (params.q?.trim()) {
      const pat = `%${escapeLikePattern(params.q.trim())}%`
      conds.push(
        "(COALESCE(c.title, '') LIKE ? ESCAPE '\\' OR COALESCE(c.author, '') LIKE ? ESCAPE '\\' OR COALESCE(c.author_uid, '') LIKE ? ESCAPE '\\' OR c.url LIKE ? ESCAPE '\\' OR c.content_id LIKE ? ESCAPE '\\' OR c.id LIKE ? ESCAPE '\\')"
      )
      binds.push(pat, pat, pat, pat, pat, pat)
    }
    const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : ''
    const totalRow = this.db
      .prepare(`SELECT COUNT(*) AS count FROM contents c ${where}`)
      .get(...binds) as { count: number }

    const limit = Math.min(Math.max(1, params.limit ?? 30), 100)
    const offset = Math.max(0, params.offset ?? 0)
    const rows = this.db
      .prepare(
        `SELECT
          c.*,
          COALESCE(s.comment_count, 0) AS comment_count,
          COALESCE(s.parent_count, 0) AS parent_count,
          COALESCE(s.reply_count, 0) AS reply_count
        FROM contents c
        LEFT JOIN (
          SELECT
            content_id,
            COUNT(*) AS comment_count,
            SUM(CASE WHEN parent_platform_id IS NULL THEN 1 ELSE 0 END) AS parent_count,
            SUM(CASE WHEN parent_platform_id IS NOT NULL THEN 1 ELSE 0 END) AS reply_count
          FROM comments
          GROUP BY content_id
        ) s ON s.content_id = c.id
        ${where}
        ORDER BY c.collected_at DESC
        LIMIT ? OFFSET ?`
      )
      .all(...binds, limit, offset) as RecordListRow[]

    return { items: rows.map(mapRecordSummary), total: Number(totalRow.count ?? 0) }
  }

  getRecordDetail(id: string): CollectRecordDetail | null {
    const row = this.db
      .prepare(
        `SELECT
          c.*,
          COALESCE(s.comment_count, 0) AS comment_count,
          COALESCE(s.parent_count, 0) AS parent_count,
          COALESCE(s.reply_count, 0) AS reply_count
        FROM contents c
        LEFT JOIN (
          SELECT
            content_id,
            COUNT(*) AS comment_count,
            SUM(CASE WHEN parent_platform_id IS NULL THEN 1 ELSE 0 END) AS parent_count,
            SUM(CASE WHEN parent_platform_id IS NOT NULL THEN 1 ELSE 0 END) AS reply_count
          FROM comments
          GROUP BY content_id
        ) s ON s.content_id = c.id
        WHERE c.id = ?`
      )
      .get(id) as RecordListRow | undefined
    if (!row) return null

    const summary = mapRecordSummary(row)
    const raw = safeParseJson<Record<string, unknown>>(row.raw_json, {})
    const insights = safeParseJson<CommentInsightsResult | null>(row.insights_json, null)
    return {
      record: { ...summary, raw },
      insights,
      insightsUpdatedAt: row.insights_updated_at ?? null
    }
  }

  listComments(contentLocalId: string, limit = 100_000): StoredComment[] {
    const safeLimit = Number.isFinite(limit)
      ? Math.min(Math.max(1, Math.floor(limit)), 100_000)
      : 100_000
    const rows = this.db
      .prepare(
        `SELECT
          id, platform_comment_id, parent_platform_id, text, like_count, reply_count,
          published_at, depth, author_name, author_uid, author_avatar, author_url,
          ip_location, author_meta_json, images_json
         FROM comments WHERE content_id = ?
         ORDER BY depth ASC, like_count DESC
         LIMIT ?`
      )
      .all(contentLocalId, safeLimit) as CommentRowDb[]

    return rows.map(mapCommentRow)
  }

  queryComments(
    contentLocalId: string,
    params: {
      level?: 'all' | 'parent' | 'reply'
      q?: string
      sort?: 'likes' | 'replies' | 'time'
      limit?: number
      offset?: number
    } = {}
  ): {
    total: number
    filteredTotal: number
    parentTotal: number
    replyTotal: number
    comments: StoredComment[]
  } {
    const counts = this.db
      .prepare(
        `SELECT
          COUNT(*) AS total,
          COALESCE(SUM(CASE WHEN parent_platform_id IS NULL THEN 1 ELSE 0 END), 0) AS parent_total,
          COALESCE(SUM(CASE WHEN parent_platform_id IS NOT NULL THEN 1 ELSE 0 END), 0) AS reply_total
         FROM comments WHERE content_id = ?`
      )
      .get(contentLocalId) as { total: number; parent_total: number; reply_total: number }

    const conds: string[] = ['content_id = ?']
    const binds: unknown[] = [contentLocalId]
    if (params.level === 'parent') conds.push('parent_platform_id IS NULL')
    else if (params.level === 'reply') conds.push('parent_platform_id IS NOT NULL')

    if (params.q?.trim()) {
      const pat = `%${escapeLikePattern(params.q.trim())}%`
      conds.push(
        "(text LIKE ? ESCAPE '\\' OR COALESCE(author_name, '') LIKE ? ESCAPE '\\' OR COALESCE(author_uid, '') LIKE ? ESCAPE '\\' OR COALESCE(ip_location, '') LIKE ? ESCAPE '\\' OR COALESCE(author_meta_json, '') LIKE ? ESCAPE '\\')"
      )
      binds.push(pat, pat, pat, pat, pat)
    }

    const where = conds.join(' AND ')
    const filteredRow = this.db
      .prepare(`SELECT COUNT(*) AS count FROM comments WHERE ${where}`)
      .get(...binds) as { count: number }

    const orderBy =
      params.sort === 'replies'
        ? 'reply_count DESC, like_count DESC'
        : params.sort === 'time'
          ? "CASE WHEN published_at IS NULL OR published_at = '' THEN 1 ELSE 0 END ASC, published_at DESC, like_count DESC"
          : 'like_count DESC, reply_count DESC'

    const limit = Math.min(Math.max(1, params.limit ?? 50), 100_000)
    const offset = Math.max(0, params.offset ?? 0)
    const rows = this.db
      .prepare(
        `SELECT
          id, platform_comment_id, parent_platform_id, text, like_count, reply_count,
          published_at, depth, author_name, author_uid, author_avatar, author_url,
          ip_location, author_meta_json, images_json
         FROM comments
         WHERE ${where}
         ORDER BY ${orderBy}
         LIMIT ? OFFSET ?`
      )
      .all(...binds, limit, offset) as CommentRowDb[]

    return {
      total: Number(counts.total ?? 0),
      filteredTotal: Number(filteredRow.count ?? 0),
      parentTotal: Number(counts.parent_total ?? 0),
      replyTotal: Number(counts.reply_total ?? 0),
      comments: rows.map(mapCommentRow)
    }
  }

  countComments(contentLocalId: string): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS count FROM comments WHERE content_id = ?')
      .get(contentLocalId) as { count: number }
    return row.count
  }

  listRecent(limit = 1): StoredContent[] {
    const rows = this.db
      .prepare('SELECT * FROM contents ORDER BY collected_at DESC LIMIT ?')
      .all(limit) as ContentRow[]

    return rows.map((row) => ({
      id: row.id,
      platform: row.platform,
      contentId: row.content_id,
      url: row.url,
      title: row.title ?? '',
      author: row.author,
      authorUid: row.author_uid ?? null,
      publishedAt: row.published_at,
      collectedAt: row.collected_at
    }))
  }

  deleteContent(id: string): boolean {
    const res = this.db.prepare('DELETE FROM contents WHERE id = ?').run(id)
    return res.changes > 0
  }
}
