import { randomUUID } from 'node:crypto'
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
}

export type StoredContent = {
  id: string
  platform: string
  contentId: string
  url: string
  title: string
  author: string | null
  publishedAt: string | null
  collectedAt: string
}

export class ContentRepository {
  constructor(private readonly db: Db) {}

  upsertContent(content: CollectedContent): StoredContent {
    const existing = this.db
      .prepare('SELECT * FROM contents WHERE platform = ? AND content_id = ?')
      .get(content.platform, content.contentId) as
      | {
          id: string
          platform: string
          content_id: string
          url: string
          title: string | null
          author: string | null
          published_at: string | null
          collected_at: string
        }
      | undefined

    if (existing) {
      this.db
        .prepare(
          'UPDATE contents SET url = ?, title = ?, author = ?, collected_at = ? WHERE id = ?'
        )
        .run(content.url, content.title, content.author, new Date().toISOString(), existing.id)
      return {
        id: existing.id,
        platform: existing.platform,
        contentId: existing.content_id,
        url: content.url,
        title: content.title,
        author: content.author,
        publishedAt: content.publishedAt,
        collectedAt: new Date().toISOString()
      }
    }

    const id = randomUUID()
    const collectedAt = new Date().toISOString()
    this.db
      .prepare(
        `INSERT INTO contents (id, platform, content_id, url, title, author, published_at, collected_at, raw_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        content.platform,
        content.contentId,
        content.url,
        content.title,
        content.author,
        content.publishedAt,
        collectedAt,
        JSON.stringify(content.raw).slice(0, 200_000)
      )

    return {
      id,
      platform: content.platform,
      contentId: content.contentId,
      url: content.url,
      title: content.title,
      author: content.author,
      publishedAt: content.publishedAt,
      collectedAt
    }
  }

  insertComments(contentLocalId: string, comments: CollectedComment[]): number {
    const insert = this.db.prepare(
      `INSERT OR IGNORE INTO comments (
        id, content_id, platform_comment_id, parent_platform_id, text,
        like_count, reply_count, published_at, depth, collected_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )

    let inserted = 0
    const write = this.db.transaction((items: CollectedComment[]) => {
      for (const comment of items) {
        const result = insert.run(
          randomUUID(),
          contentLocalId,
          comment.platformCommentId,
          comment.parentPlatformCommentId,
          comment.text,
          comment.likeCount,
          comment.replyCount,
          comment.publishedAt,
          comment.depth,
          new Date().toISOString()
        )
        inserted += result.changes
        if (comment.replies.length > 0) {
          for (const reply of comment.replies) {
            const replyResult = insert.run(
              randomUUID(),
              contentLocalId,
              reply.platformCommentId,
              reply.parentPlatformCommentId,
              reply.text,
              reply.likeCount,
              reply.replyCount,
              reply.publishedAt,
              reply.depth,
              new Date().toISOString()
            )
            inserted += replyResult.changes
          }
        }
      }
    })

    write(comments)
    return inserted
  }

  getContent(id: string): StoredContent | null {
    const row = this.db.prepare('SELECT * FROM contents WHERE id = ?').get(id) as
      | {
          id: string
          platform: string
          content_id: string
          url: string
          title: string | null
          author: string | null
          published_at: string | null
          collected_at: string
        }
      | undefined
    if (!row) return null
    return {
      id: row.id,
      platform: row.platform,
      contentId: row.content_id,
      url: row.url,
      title: row.title ?? '',
      author: row.author,
      publishedAt: row.published_at,
      collectedAt: row.collected_at
    }
  }

  listComments(contentLocalId: string, limit = 100_000): StoredComment[] {
    const rows = this.db
      .prepare(
        `SELECT id, platform_comment_id, parent_platform_id, text, like_count, reply_count, published_at, depth
         FROM comments WHERE content_id = ?
         ORDER BY depth ASC, like_count DESC
         LIMIT ?`
      )
      .all(contentLocalId, limit) as Array<{
      id: string
      platform_comment_id: string
      parent_platform_id: string | null
      text: string
      like_count: number
      reply_count: number
      published_at: string | null
      depth: number
    }>

    return rows.map((row) => ({
      id: row.id,
      platformCommentId: row.platform_comment_id,
      parentPlatformCommentId: row.parent_platform_id,
      text: row.text,
      likeCount: row.like_count,
      replyCount: row.reply_count,
      publishedAt: row.published_at,
      depth: row.depth
    }))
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
      .all(limit) as Array<{
      id: string
      platform: string
      content_id: string
      url: string
      title: string | null
      author: string | null
      published_at: string | null
      collected_at: string
    }>

    return rows.map((row) => ({
      id: row.id,
      platform: row.platform,
      contentId: row.content_id,
      url: row.url,
      title: row.title ?? '',
      author: row.author,
      publishedAt: row.published_at,
      collectedAt: row.collected_at
    }))
  }
}
