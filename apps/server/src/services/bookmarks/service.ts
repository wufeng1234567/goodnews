import { randomUUID } from 'node:crypto'
import type { Db } from '../../infra/db/connection.js'
import { normalizeGlobalUrl, sha256Hex } from '../hot/triage/layer1-clean.js'

export type BookmarkTag = '羊毛' | '工具' | '教程' | '避坑' | '其他'
export type BookmarkSourceType = 'search' | 'hot' | 'blogger' | 'domestic' | 'monitor' | 'manual'

export type BookmarkView = {
  id: string
  url: string
  title: string
  summary: string
  sourceName: string
  sourceType: BookmarkSourceType
  tag: BookmarkTag
  note: string
  createdAt: string
  updatedAt: string
}

export type CreateBookmarkInput = {
  url: string
  title: string
  summary?: string
  sourceName?: string
  sourceType?: BookmarkSourceType
  tag?: BookmarkTag
  note?: string
}

type BookmarkRow = {
  id: string
  url: string
  url_hash: string
  title: string
  summary: string
  source_name: string
  source_type: BookmarkSourceType
  tag: BookmarkTag
  note: string
  created_at: string
  updated_at: string
}

export const BOOKMARK_TAGS: BookmarkTag[] = ['羊毛', '工具', '教程', '避坑', '其他']

export function inferBookmarkTag(title: string, summary = ''): BookmarkTag {
  const combined = `${title} ${summary}`
  if (/羊毛|免费|白嫖|优惠|折扣|学生|额度|token|promo|deal|discount/i.test(combined)) return '羊毛'
  if (/避坑|封号|风控|骗局|冻结|停服|警告|caveat|ban/i.test(combined)) return '避坑'
  if (/github\.com|开源|mcp|agent|tool|cli|工具|插件|脚本|sdk/i.test(combined)) return '工具'
  if (/教程|攻略|指南|howto|how\s+to|guide|setup|步骤|部署/i.test(combined)) return '教程'
  return '其他'
}

function toView(row: BookmarkRow): BookmarkView {
  return {
    id: row.id,
    url: row.url,
    title: row.title,
    summary: row.summary,
    sourceName: row.source_name,
    sourceType: row.source_type,
    tag: row.tag,
    note: row.note,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

export class BookmarkService {
  constructor(private readonly db: Db) {}

  list(params: { tag?: string; q?: string; limit?: number } = {}): BookmarkView[] {
    const clauses: string[] = []
    const args: unknown[] = []
    if (params.tag?.trim() && params.tag !== '全部') {
      clauses.push('tag = ?')
      args.push(params.tag.trim())
    }
    const q = params.q?.trim() ?? ''
    if (q) {
      const terms = q.split(/\s+/).filter(Boolean).slice(0, 6)
      for (const term of terms) {
        clauses.push('(title LIKE ? OR summary LIKE ? OR source_name LIKE ? OR note LIKE ?)')
        const pat = `%${term}%`
        args.push(pat, pat, pat, pat)
      }
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
    const safeLimit = Math.min(Math.max(1, params.limit ?? 100), 300)
    const rows = this.db
      .prepare(`SELECT * FROM bookmarks ${where} ORDER BY created_at DESC LIMIT ?`)
      .all(...args, safeLimit) as BookmarkRow[]
    return rows.map(toView)
  }

  listUrls(): string[] {
    const rows = this.db.prepare('SELECT url FROM bookmarks ORDER BY created_at DESC').all() as Array<{
      url: string
    }>
    return rows.map((r) => r.url)
  }

  upsert(input: CreateBookmarkInput): BookmarkView {
    const url = normalizeGlobalUrl(input.url.trim())
    const urlHash = sha256Hex(url)
    const existing = this.db
      .prepare('SELECT * FROM bookmarks WHERE url_hash = ?')
      .get(urlHash) as BookmarkRow | undefined

    const now = new Date().toISOString()
    const title = input.title.trim().slice(0, 300) || url
    const summary = (input.summary ?? '').trim().slice(0, 800)
    const sourceName = (input.sourceName ?? '').trim().slice(0, 80)
    const sourceType: BookmarkSourceType = input.sourceType ?? 'manual'
    const tag: BookmarkTag = input.tag ?? inferBookmarkTag(title, summary)

    if (existing) {
      const nextNote = input.note !== undefined ? input.note.trim().slice(0, 500) : existing.note
      const nextTag = input.tag ?? existing.tag
      this.db
        .prepare(
          `UPDATE bookmarks
           SET url = ?, title = ?, summary = ?, source_name = ?, tag = ?, note = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(
          url,
          title,
          summary || existing.summary,
          sourceName || existing.source_name,
          nextTag,
          nextNote,
          now,
          existing.id
        )
      return toView(
        this.db.prepare('SELECT * FROM bookmarks WHERE id = ?').get(existing.id) as BookmarkRow
      )
    }

    const id = randomUUID()
    const note = (input.note ?? '').trim().slice(0, 500)
    this.db
      .prepare(
        `INSERT INTO bookmarks (id, url, url_hash, title, summary, source_name, source_type, tag, note, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, url, urlHash, title, summary, sourceName, sourceType, tag, note, now, now)
    return toView(this.db.prepare('SELECT * FROM bookmarks WHERE id = ?').get(id) as BookmarkRow)
  }

  update(id: string, patch: { tag?: BookmarkTag; note?: string }): BookmarkView | null {
    const existing = this.db.prepare('SELECT * FROM bookmarks WHERE id = ?').get(id) as
      | BookmarkRow
      | undefined
    if (!existing) return null
    const now = new Date().toISOString()
    const nextTag = patch.tag ?? existing.tag
    const nextNote = patch.note !== undefined ? patch.note.trim().slice(0, 500) : existing.note
    this.db
      .prepare('UPDATE bookmarks SET tag = ?, note = ?, updated_at = ? WHERE id = ?')
      .run(nextTag, nextNote, now, id)
    return toView(this.db.prepare('SELECT * FROM bookmarks WHERE id = ?').get(id) as BookmarkRow)
  }

  remove(id: string): boolean {
    return this.db.prepare('DELETE FROM bookmarks WHERE id = ?').run(id).changes > 0
  }

  removeByUrl(rawUrl: string): boolean {
    const urlHash = sha256Hex(normalizeGlobalUrl(rawUrl.trim()))
    return this.db.prepare('DELETE FROM bookmarks WHERE url_hash = ?').run(urlHash).changes > 0
  }
}
