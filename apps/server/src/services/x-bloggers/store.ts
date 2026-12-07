import { createHash, randomUUID } from 'node:crypto'
import type {
  XBloggerDigestHighlight,
  XBloggerDigestHistoryEntry,
  XBloggerDigestView,
  XBloggerFeedMode,
  XBloggerPostMetrics,
  XBloggerPostType,
  XBloggerPostView,
  XBloggerTimeRange,
  XBloggerView
} from '@goodnews/contracts'
import type { Db } from '../../infra/db/connection.js'
import type { ParsedXBloggerTweet } from '../hot/x-parser.js'
import { bloggerTimeCutoffMs } from './capture-shared.js'
import {
  buildPostSearchClauses,
  parseBloggerInput,
  RESERVED_X_PATHS,
  type ParsedBloggerInputEntry
} from './store-helpers.js'

export { parseBloggerInput, RESERVED_X_PATHS, type ParsedBloggerInputEntry }

const SEED_SETTING_KEY = 'x_bloggers_seeded_v1'
const MAX_DIGEST_HISTORY = 30

type BloggerRow = {
  id: string
  handle: string
  display_name: string | null
  x_user_id: string | null
  bio: string | null
  followers_count: number | null
  avatar_url: string | null
  group_name: string
  source_account_id: string | null
  enabled: number
  pinned: number
  last_fetched_at: string | null
  last_status: string | null
  last_error: string | null
  created_at: string
  updated_at: string
}

type PostRow = {
  id: string
  tweet_id: string
  mode: XBloggerFeedMode
  source_account_id: string | null
  blogger_handle: string
  blogger_name: string | null
  post_type: XBloggerPostType
  title: string
  summary: string
  zh_brief: string | null
  url: string
  url_hash: string
  published_at: string | null
  fetched_at: string
  metrics_json: string
  quoted_text: string | null
  lang: string | null
}

type DigestRow = {
  id: string
  mode: XBloggerFeedMode
  time_range: XBloggerTimeRange
  account_id: string | null
  group_name: string | null
  summary: string
  highlights_json: string
  post_count: number
  blogger_count: number
  created_at: string
}

function hashUrl(url: string): string {
  return createHash('sha256').update(url).digest('hex').slice(0, 24)
}

function parseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export class XBloggerStore {
  constructor(private readonly db: Db) {}

  /** 首次初始化预置重点博主 `@zhuxufng154415`（BanXian）；若用户后续删空不会强行复活。 */
  seedDefaultIfNeeded(): void {
    const flag = this.db
      .prepare('SELECT value_json FROM settings WHERE key = ?')
      .get(SEED_SETTING_KEY) as { value_json: string } | undefined
    if (flag) return

    const countRow = this.db.prepare('SELECT COUNT(*) AS cnt FROM x_bloggers').get() as {
      cnt: number
    }
    const now = new Date().toISOString()

    this.db.transaction(() => {
      if (countRow.cnt === 0) {
        this.db
          .prepare(
            `INSERT OR IGNORE INTO x_bloggers (
               id, handle, display_name, group_name, enabled, pinned, created_at, updated_at
             ) VALUES (?, ?, ?, ?, 1, 1, ?, ?)`
          )
          .run(randomUUID(), 'zhuxufng154415', 'BanXian', 'AI 羊毛', now, now)
      }
      this.db
        .prepare(
          `INSERT INTO settings (key, value_json, updated_at)
           VALUES (?, '"done"', ?)
           ON CONFLICT(key) DO NOTHING`
        )
        .run(SEED_SETTING_KEY, now)
    })()
  }

  listBloggers(params?: { groupName?: string; enabledOnly?: boolean }): {
    items: XBloggerView[]
    groups: string[]
  } {
    const clauses: string[] = []
    const args: Array<string | number> = []
    if (params?.groupName && params.groupName !== 'all') {
      clauses.push('group_name = ?')
      args.push(params.groupName)
    }
    if (params?.enabledOnly) {
      clauses.push('enabled = 1')
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
    const rows = this.db
      .prepare(
        `SELECT * FROM x_bloggers ${where}
         ORDER BY pinned DESC, enabled DESC, updated_at DESC`
      )
      .all(...args) as BloggerRow[]

    const groupRows = this.db
      .prepare('SELECT DISTINCT group_name FROM x_bloggers ORDER BY group_name ASC')
      .all() as Array<{ group_name: string }>

    return {
      items: rows.map((r) => this.toBloggerView(r)),
      groups: groupRows.map((g) => g.group_name).filter(Boolean)
    }
  }

  listTrackedLowerSet(): Set<string> {
    const rows = this.db.prepare('SELECT LOWER(handle) AS h FROM x_bloggers').all() as Array<{
      h: string
    }>
    return new Set(rows.map((r) => r.h))
  }

  addBloggers(input: {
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
  }): { added: XBloggerView[]; skipped: number } {
    const groupName = input.groupName?.trim() || 'AI 干货'
    const candidates: Array<{
      handle: string
      displayName: string | null
      xUserId?: string | null
      bio?: string | null
      followersCount?: number | null
      avatarUrl?: string | null
      sourceAccountId?: string | null
    }> = []

    if (input.rawText?.trim()) {
      for (const parsed of parseBloggerInput(input.rawText)) {
        candidates.push({ handle: parsed.handle, displayName: parsed.displayName })
      }
    }
    if (input.items) {
      for (const item of input.items) {
        const clean = item.handle.trim().replace(/^@+/, '')
        if (!/^[A-Za-z0-9_]{1,30}$/.test(clean) || RESERVED_X_PATHS.has(clean.toLowerCase())) {
          continue
        }
        candidates.push({
          handle: clean,
          displayName: item.displayName ?? null,
          ...(item.xUserId !== undefined ? { xUserId: item.xUserId } : {}),
          ...(item.bio !== undefined ? { bio: item.bio } : {}),
          ...(item.followersCount !== undefined ? { followersCount: item.followersCount } : {}),
          ...(item.avatarUrl !== undefined ? { avatarUrl: item.avatarUrl } : {}),
          ...(item.sourceAccountId !== undefined ? { sourceAccountId: item.sourceAccountId } : {})
        })
      }
    }

    if (candidates.length === 0) {
      throw Object.assign(new Error('未识别到有效的 X 博主链接或 @用户名'), {
        code: 'INVALID_ARGUMENT',
        statusCode: 400
      })
    }

    const now = new Date().toISOString()
    const added: XBloggerView[] = []
    let skipped = 0

    const findByHandle = this.db.prepare('SELECT * FROM x_bloggers WHERE LOWER(handle) = LOWER(?)')
    const insertStmt = this.db.prepare(
      `INSERT INTO x_bloggers (
         id, handle, display_name, x_user_id, bio, followers_count, avatar_url,
         group_name, source_account_id, enabled, pinned, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?)`
    )
    const updateExistingStmt = this.db.prepare(
      `UPDATE x_bloggers
       SET display_name = COALESCE(?, display_name),
           x_user_id = COALESCE(?, x_user_id),
           bio = COALESCE(?, bio),
           followers_count = COALESCE(?, followers_count),
           avatar_url = COALESCE(?, avatar_url),
           enabled = 1,
           updated_at = ?
       WHERE id = ?`
    )

    this.db.transaction(() => {
      for (const c of candidates) {
        const existing = findByHandle.get(c.handle) as BloggerRow | undefined
        if (existing) {
          updateExistingStmt.run(
            c.displayName ?? null,
            c.xUserId ?? null,
            c.bio ?? null,
            c.followersCount ?? null,
            c.avatarUrl ?? null,
            now,
            existing.id
          )
          skipped += 1
          continue
        }
        const id = randomUUID()
        insertStmt.run(
          id,
          c.handle,
          c.displayName ?? null,
          c.xUserId ?? null,
          c.bio ?? null,
          c.followersCount ?? null,
          c.avatarUrl ?? null,
          groupName,
          c.sourceAccountId ?? null,
          now,
          now
        )
        const row = this.db.prepare('SELECT * FROM x_bloggers WHERE id = ?').get(id) as BloggerRow
        added.push(this.toBloggerView(row))
      }
    })()

    return { added, skipped }
  }

  updateBlogger(
    id: string,
    patch: { displayName?: string; groupName?: string; enabled?: boolean; pinned?: boolean }
  ): XBloggerView {
    const row = this.db.prepare('SELECT * FROM x_bloggers WHERE id = ?').get(id) as
      | BloggerRow
      | undefined
    if (!row) {
      throw Object.assign(new Error('博主记录不存在'), { code: 'NOT_FOUND', statusCode: 404 })
    }

    const now = new Date().toISOString()
    this.db
      .prepare(
        `UPDATE x_bloggers
         SET display_name = ?, group_name = ?, enabled = ?, pinned = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        patch.displayName !== undefined ? patch.displayName.trim() || null : row.display_name,
        patch.groupName !== undefined ? patch.groupName.trim() || row.group_name : row.group_name,
        patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : row.enabled,
        patch.pinned !== undefined ? (patch.pinned ? 1 : 0) : row.pinned,
        now,
        id
      )

    const updated = this.db.prepare('SELECT * FROM x_bloggers WHERE id = ?').get(id) as BloggerRow
    return this.toBloggerView(updated)
  }

  removeBlogger(id: string): boolean {
    const res = this.db.prepare('DELETE FROM x_bloggers WHERE id = ?').run(id)
    return res.changes > 0
  }

  listPosts(params?: {
    mode?: XBloggerFeedMode
    timeRange?: XBloggerTimeRange
    handle?: string
    groupName?: string
    accountId?: string
    postType?: 'all' | 'original_quote' | 'retweet' | 'reply'
    q?: string
    limit?: number
  }): XBloggerPostView[] {
    const mode: XBloggerFeedMode = params?.mode ?? 'tracked'
    const clauses: string[] = ['p.mode = ?']
    const args: Array<string | number> = [mode]

    if (params?.accountId && mode === 'following') {
      clauses.push('p.source_account_id = ?')
      args.push(params.accountId)
    }

    if (params?.timeRange) {
      const cutoffIso = new Date(bloggerTimeCutoffMs(params.timeRange)).toISOString()
      clauses.push('(p.published_at IS NULL OR p.published_at >= ?)')
      args.push(cutoffIso)
    }

    if (params?.handle?.trim()) {
      clauses.push('LOWER(p.blogger_handle) = LOWER(?)')
      args.push(params.handle.trim().replace(/^@+/, ''))
    }

    if (params?.groupName && params.groupName !== 'all' && mode === 'tracked') {
      clauses.push(
        'LOWER(p.blogger_handle) IN (SELECT LOWER(handle) FROM x_bloggers WHERE group_name = ?)'
      )
      args.push(params.groupName)
    }

    if (params?.postType === 'original_quote') {
      clauses.push("p.post_type IN ('original', 'quote')")
    } else if (params?.postType === 'retweet') {
      clauses.push("p.post_type = 'retweet'")
    } else if (params?.postType === 'reply') {
      clauses.push("p.post_type = 'reply'")
    }

    const searchClause = buildPostSearchClauses(params?.q)
    const orderClauses: string[] = []
    if (searchClause.whereClause) {
      clauses.push(searchClause.whereClause)
      args.push(...searchClause.whereArgs)
    }
    if (searchClause.orderClause) {
      orderClauses.push(searchClause.orderClause)
    }
    orderClauses.push('COALESCE(p.published_at, p.fetched_at) DESC', 'p.fetched_at DESC')

    const limit = Math.min(200, Math.max(1, params?.limit ?? 120))
    const rows = this.db
      .prepare(
        `SELECT p.* FROM x_blogger_posts p
         WHERE ${clauses.join(' AND ')}
         ORDER BY ${orderClauses.join(', ')}
         LIMIT ?`
      )
      .all(...args, ...searchClause.orderArgs, limit) as PostRow[]

    return rows.map((r) => this.toPostView(r))
  }

  updateBloggerStatuses(
    bloggers: XBloggerView[],
    countsByHandle: Map<string, number>,
    errorsByHandle: Map<string, string>
  ): void {
    const now = new Date().toISOString()
    const stmt = this.db.prepare(
      `UPDATE x_bloggers
       SET last_fetched_at = ?, last_status = ?, last_error = ?, updated_at = ?
       WHERE id = ?`
    )
    this.db.transaction(() => {
      for (const b of bloggers) {
        const key = b.handle.toLowerCase()
        const err = errorsByHandle.get(key) ?? null
        const cnt = countsByHandle.get(key) ?? 0
        const status = err ? 'failed' : cnt > 0 ? 'ok' : 'empty'
        stmt.run(now, status, err, now, b.id)
      }
    })()
  }

  upsertPosts(
    mode: XBloggerFeedMode,
    sourceAccountId: string | null,
    tweets: ParsedXBloggerTweet[]
  ): { savedPosts: XBloggerPostView[]; newCount: number } {
    if (tweets.length === 0) return { savedPosts: [], newCount: 0 }

    const now = new Date().toISOString()
    const findStmt = this.db.prepare(
      'SELECT id, zh_brief FROM x_blogger_posts WHERE mode = ? AND url_hash = ?'
    )
    const insertStmt = this.db.prepare(
      `INSERT INTO x_blogger_posts (
         id, tweet_id, mode, source_account_id, blogger_handle, blogger_name,
         post_type, title, summary, zh_brief, url, url_hash,
         published_at, fetched_at, metrics_json, quoted_text, lang
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`
    )
    const updateStmt = this.db.prepare(
      `UPDATE x_blogger_posts
       SET blogger_name = COALESCE(?, blogger_name),
           source_account_id = COALESCE(?, source_account_id),
           summary = ?,
           fetched_at = ?,
           metrics_json = ?,
           quoted_text = COALESCE(?, quoted_text)
       WHERE id = ?`
    )
    const fetchOne = this.db.prepare('SELECT * FROM x_blogger_posts WHERE id = ?')

    const savedPosts: XBloggerPostView[] = []
    let newCount = 0

    this.db.transaction(() => {
      for (const tw of tweets) {
        const uHash = hashUrl(tw.url)
        const existing = findStmt.get(mode, uHash) as
          | { id: string; zh_brief: string | null }
          | undefined
        const metricsJson = JSON.stringify(tw.metrics ?? {})

        let rowId: string
        if (existing) {
          rowId = existing.id
          updateStmt.run(
            tw.bloggerName ?? null,
            sourceAccountId,
            tw.summary,
            now,
            metricsJson,
            tw.quotedText ?? null,
            rowId
          )
        } else {
          rowId = randomUUID()
          newCount += 1
          insertStmt.run(
            rowId,
            tw.tweetId,
            mode,
            sourceAccountId,
            tw.bloggerHandle,
            tw.bloggerName ?? null,
            tw.postType,
            tw.title,
            tw.summary,
            tw.url,
            uHash,
            tw.publishedAt,
            now,
            metricsJson,
            tw.quotedText ?? null,
            tw.lang ?? null
          )
        }
        const row = fetchOne.get(rowId) as PostRow | undefined
        if (row) savedPosts.push(this.toPostView(row))
      }
    })()

    return { savedPosts, newCount }
  }

  applyTranslatedBriefs(briefs: Map<string, string>): void {
    const stmt = this.db.prepare('UPDATE x_blogger_posts SET zh_brief = ? WHERE id = ?')
    this.db.transaction(() => {
      for (const [id, brief] of briefs) {
        stmt.run(brief, id)
      }
    })()
  }

  saveDigest(digest: XBloggerDigestView): void {
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO x_blogger_digests (
             id, mode, time_range, account_id, group_name, summary,
             highlights_json, post_count, blogger_count, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          digest.id,
          digest.mode,
          digest.timeRange,
          digest.accountId,
          digest.groupName,
          digest.summary,
          JSON.stringify(digest.highlights),
          digest.postCount,
          digest.bloggerCount,
          digest.createdAt
        )
      this.db
        .prepare(
          `DELETE FROM x_blogger_digests
           WHERE id NOT IN (
             SELECT id FROM x_blogger_digests ORDER BY created_at DESC LIMIT ?
           )`
        )
        .run(MAX_DIGEST_HISTORY)
    })()
  }

  listDigests(limit = 15): { items: XBloggerDigestHistoryEntry[]; latest: XBloggerDigestView | null } {
    const safeLimit = Math.min(30, Math.max(1, limit))
    const rows = this.db
      .prepare('SELECT * FROM x_blogger_digests ORDER BY created_at DESC LIMIT ?')
      .all(safeLimit) as DigestRow[]

    return {
      items: rows.map((r) => ({
        id: r.id,
        mode: r.mode,
        timeRange: r.time_range,
        accountId: r.account_id,
        groupName: r.group_name,
        summary: r.summary,
        postCount: r.post_count,
        bloggerCount: r.blogger_count,
        createdAt: r.created_at
      })),
      latest: rows[0] ? this.toDigestView(rows[0]) : null
    }
  }

  getDigest(id: string): XBloggerDigestView | null {
    const row = this.db.prepare('SELECT * FROM x_blogger_digests WHERE id = ?').get(id) as
      | DigestRow
      | undefined
    return row ? this.toDigestView(row) : null
  }

  deleteDigest(id: string): boolean {
    const res = this.db.prepare('DELETE FROM x_blogger_digests WHERE id = ?').run(id)
    return res.changes > 0
  }

  private toBloggerView(row: BloggerRow): XBloggerView {
    return {
      id: row.id,
      handle: row.handle,
      displayName: row.display_name,
      xUserId: row.x_user_id,
      bio: row.bio,
      followersCount: row.followers_count,
      avatarUrl: row.avatar_url,
      groupName: row.group_name,
      sourceAccountId: row.source_account_id,
      enabled: row.enabled === 1,
      pinned: row.pinned === 1,
      lastFetchedAt: row.last_fetched_at,
      lastStatus: row.last_status,
      lastError: row.last_error,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }
  }

  private toPostView(row: PostRow): XBloggerPostView {
    return {
      id: row.id,
      tweetId: row.tweet_id,
      mode: row.mode,
      sourceAccountId: row.source_account_id,
      bloggerHandle: row.blogger_handle,
      bloggerName: row.blogger_name,
      postType: row.post_type,
      title: row.title,
      summary: row.summary,
      zhBrief: row.zh_brief,
      url: row.url,
      publishedAt: row.published_at,
      fetchedAt: row.fetched_at,
      metrics: parseJson<XBloggerPostMetrics>(row.metrics_json, {}),
      quotedText: row.quoted_text,
      lang: row.lang
    }
  }

  private toDigestView(row: DigestRow): XBloggerDigestView {
    return {
      id: row.id,
      mode: row.mode,
      timeRange: row.time_range,
      accountId: row.account_id,
      groupName: row.group_name,
      summary: row.summary,
      highlights: parseJson<XBloggerDigestHighlight[]>(row.highlights_json, []),
      postCount: row.post_count,
      bloggerCount: row.blogger_count,
      createdAt: row.created_at
    }
  }
}
