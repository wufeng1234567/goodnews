import { randomUUID } from 'node:crypto'
import type { Db } from '../../infra/db/connection.js'
import { cleanText, hashUrl, normalizeUrl, stripHtml } from './clean.js'
import { parseFeed } from './rss.js'
import { parseWeiboHot, SEED_SOURCES } from './sources.js'
import type { CollectSummary, ManagedSource, StoredDocument } from './types.js'

const UA = 'Mozilla/5.0 (compatible; goodnews/1.0)'
const FETCH_TIMEOUT_MS = 15_000
const MAX_ITEMS = 30

type SourceRow = {
  id: string
  name: string
  platform: string
  kind: ManagedSource['kind']
  url: string
  enabled: number
  interval_minutes: number
  last_cursor: string | null
  last_run_at: string | null
  last_status: string | null
  last_error: string | null
}

type DocumentRow = {
  id: string
  sourceId: string
  platform: string
  title: string
  content: string
  author: string | null
  publishedAt: string | null
  url: string
  fetchedAt: string
  status: 'new' | 'duplicate'
}

function toSource(row: SourceRow): ManagedSource {
  return {
    id: row.id,
    name: row.name,
    platform: row.platform,
    kind: row.kind,
    url: row.url,
    enabled: row.enabled === 1,
    intervalMinutes: row.interval_minutes,
    lastCursor: row.last_cursor,
    lastRunAt: row.last_run_at,
    lastStatus: row.last_status,
    lastError: row.last_error
  }
}

export class IngestService {
  constructor(private readonly db: Db) {
    this.seed()
  }

  private seed(): void {
    const now = new Date().toISOString()
    const insert = this.db.prepare(
      `INSERT OR IGNORE INTO sources
         (id, name, platform, kind, url, enabled, interval_minutes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )

    for (const source of SEED_SOURCES) {
      insert.run(
        source.id,
        source.name,
        source.platform,
        source.kind,
        source.url,
        source.enabled ? 1 : 0,
        source.intervalMinutes,
        now,
        now
      )
    }

  }

  listSources(): ManagedSource[] {
    const rows = this.db
      .prepare('SELECT * FROM sources ORDER BY name')
      .all() as SourceRow[]
    return rows.map(toSource)
  }

  setEnabled(id: string, enabled: boolean): ManagedSource | null {
    this.db
      .prepare('UPDATE sources SET enabled = ?, updated_at = ? WHERE id = ?')
      .run(enabled ? 1 : 0, new Date().toISOString(), id)
    return this.getSource(id)
  }

  private getSource(id: string): ManagedSource | null {
    const row = this.db.prepare('SELECT * FROM sources WHERE id = ?').get(id) as
      | SourceRow
      | undefined
    return row ? toSource(row) : null
  }

  private markRun(id: string, status: string, error: string | null): void {
    this.db
      .prepare(
        'UPDATE sources SET last_run_at = ?, last_status = ?, last_error = ?, updated_at = ? WHERE id = ?'
      )
      .run(new Date().toISOString(), status, error, new Date().toISOString(), id)
  }

  private async fetchItems(source: ManagedSource) {
    const headers: Record<string, string> = {
      'user-agent': UA,
      accept:
        source.kind === 'rss'
          ? 'application/rss+xml, application/xml, text/xml, */*'
          : 'application/json, */*'
    }
    // 微博热搜需要站内 Referer，否则直接 403
    if (source.platform === 'weibo') headers.referer = 'https://weibo.com/'

    const response = await fetch(source.url, {
      headers,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
    })

    if (!response.ok) throw new Error(`HTTP ${response.status}`)

    if (source.kind === 'rss') {
      return parseFeed(await response.text(), MAX_ITEMS)
    }
    return parseWeiboHot(await response.json().catch(() => null), MAX_ITEMS)
  }

  async collectSource(id: string): Promise<CollectSummary | null> {
    const source = this.getSource(id)
    if (!source) return null

    const summary: CollectSummary = {
      sourceId: source.id,
      sourceName: source.name,
      fetched: 0,
      inserted: 0,
      duplicated: 0,
      failed: 0
    }

    try {
      const items = await this.fetchItems(source)
      summary.fetched = items.length
      if (items.length === 0) throw new Error('该源没有返回条目')

      const now = new Date().toISOString()
      const insertRaw = this.db.prepare(
        'INSERT INTO raw_items (id, source_id, url, payload, fetched_at) VALUES (?, ?, ?, ?, ?)'
      )
      const findDoc = this.db.prepare('SELECT id FROM documents WHERE url_hash = ?')
      const updateDoc = this.db.prepare(
        `UPDATE documents
         SET title = ?, content = ?, author = ?, published_at = ?, fetched_at = ?,
             last_status = 'duplicate', last_seen_at = ?
         WHERE id = ?`
      )
      const insertDoc = this.db.prepare(
        `INSERT INTO documents
           (id, source_id, platform, title, content, author, published_at, url, url_hash,
            fetched_at, last_status, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?)`
      )

      const write = this.db.transaction(() => {
        for (const item of items.slice(0, MAX_ITEMS)) {
          const url = normalizeUrl(item.url)
          const content = cleanText(stripHtml(item.content || item.title))
          insertRaw.run(randomUUID(), source.id, url, JSON.stringify(item), now)

          const existing = findDoc.get(hashUrl(url)) as { id: string } | undefined
          if (existing) {
            // 重复条目只刷新清洗结果，不新增行，重复计数照常累加
            updateDoc.run(item.title, content, item.author, item.publishedAt, now, now, existing.id)
            summary.duplicated += 1
            continue
          }

          insertDoc.run(
            randomUUID(),
            source.id,
            source.platform,
            item.title,
            content,
            item.author,
            item.publishedAt,
            url,
            hashUrl(url),
            now,
            now
          )
          summary.inserted += 1
        }
      })
      write()

      this.markRun(source.id, 'ok', null)
    } catch (error) {
      summary.failed = 1
      summary.error = error instanceof Error ? error.message : '采集失败'
      this.markRun(source.id, 'failed', summary.error)
    }

    return summary
  }

  async collectAll(): Promise<CollectSummary[]> {
    const sources = this.listSources().filter((source) => source.enabled)
    const results: CollectSummary[] = []

    for (const source of sources) {
      const summary = await this.collectSource(source.id)
      if (summary) results.push(summary)
    }

    return results
  }

  listDocuments(keyword: string, limit = 50, platform = ''): StoredDocument[] {
    const terms = keyword.trim().split(/\s+/).filter(Boolean)
    const clauses: string[] = []
    const params: Array<string | number> = []

    if (platform.trim()) {
      clauses.push('platform = ?')
      params.push(platform.trim())
    }
    // 多词 AND：每个词都要出现在标题或正文里
    for (const term of terms) {
      clauses.push('(title LIKE ? OR content LIKE ?)')
      params.push(`%${term}%`, `%${term}%`)
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
    params.push(Math.min(Math.max(limit, 1), 200))

    const rows = this.db
      .prepare(
        `SELECT id, source_id AS sourceId, platform, title, content, author,
                published_at AS publishedAt, url, fetched_at AS fetchedAt,
                last_status AS status
         FROM documents
         ${where}
         ORDER BY COALESCE(published_at, fetched_at) DESC
         LIMIT ?`
      )
      .all(...params) as DocumentRow[]

    return rows
  }
}