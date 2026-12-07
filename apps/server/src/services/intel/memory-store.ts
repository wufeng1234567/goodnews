import type { IntelMemoryItem, ReadSourceResult } from '@goodnews/contracts'
import type { Db } from '../../infra/db/connection.js'
import { normalizeGlobalUrl, sha256Hex } from '../hot/triage/layer1-clean.js'
import { cleanText } from '../ingest/clean.js'

type MemoryDocRow = {
  id: string
  url: string
  url_hash: string
  platform: string
  source: string
  author: string | null
  title: string
  summary: string
  content: string
  published_at: string | null
  first_seen_at: string
  updated_at: string
  hit_count: number
}

export type UpsertIntelMemoryDocInput = {
  url: string
  platform: string
  source: string
  author?: string | null
  title?: string | null
  summary?: string | null
  content?: string | null
  publishedAt?: string | null
}

function normalizePlatform(raw: string): string {
  const key = raw.trim().toLowerCase()
  if (!key) return 'web'
  if (key === 'twitter' || key === 'x') return 'x'
  if (key === 'gh' || key === 'github') return 'github'
  if (key === 'hn' || key === 'hackernews' || key === 'hacker news') return 'hackernews'
  if (key === 'v2ex') return 'v2ex'
  if (key === 'tg' || key === 'telegram') return 'telegram'
  if (key === 'web' || key === 'webpage') return 'web'
  return key
}

function extractFtsTokens(rawQuery: string): string[] {
  const matches = rawQuery.match(/[A-Za-z0-9_]+|[\u3400-\u9fff]+/g) ?? []
  const seen = new Set<string>()
  const tokens: string[] = []
  for (const m of matches) {
    const cleaned = m.replace(/"/g, '').trim()
    if (!cleaned) continue
    const lower = cleaned.toLowerCase()
    if (seen.has(lower)) continue
    seen.add(lower)
    tokens.push(cleaned)
    if (tokens.length >= 16) break
  }
  return tokens
}

/**
 * 将任意用户输入安全转换为 SQLite FTS5 MATCH 表达式：
 * 仅保留字母数字与中日韩词元并包裹双引号以 `OR` 连接，彻底杜绝 `+86`、`/path`、`403:` 等特殊符号触发语法报错。
 */
export function buildSafeFts5MatchQuery(rawQuery: string): string | null {
  const tokens = extractFtsTokens(rawQuery)
  if (tokens.length === 0) return null
  return tokens.map((token) => `"${token}"`).join(' OR ')
}

function escapeSqlLike(term: string): string {
  return term.replace(/[\\%_]/g, (ch) => `\\${ch}`)
}

function extractLikeTerms(rawQuery: string): string[] {
  const seen = new Set<string>()
  const terms: string[] = []
  const push = (val: string): void => {
    const t = val.trim()
    if (t.length < 2) return
    const k = t.toLowerCase()
    if (seen.has(k)) return
    seen.add(k)
    terms.push(t)
  }

  for (const part of rawQuery.split(/\s+/)) {
    if (part.trim().length >= 2 && part.trim().length <= 80) {
      push(part)
    }
  }
  for (const token of extractFtsTokens(rawQuery)) {
    push(token)
  }
  return terms.slice(0, 12)
}

function buildContentSnippet(content: string, summary: string, terms: string[]): string {
  const base = content || summary || ''
  if (!base) return ''
  if (base.length <= 260) return base

  const lower = base.toLowerCase()
  for (const term of terms) {
    const idx = lower.indexOf(term.toLowerCase())
    if (idx >= 0) {
      const start = Math.max(0, idx - 70)
      const end = Math.min(base.length, idx + 190)
      const prefix = start > 0 ? '…' : ''
      const suffix = end < base.length ? '…' : ''
      return `${prefix}${base.slice(start, end).trim()}${suffix}`
    }
  }
  return `${base.slice(0, 256).trim()}…`
}

function toMemoryItem(row: MemoryDocRow, snippetTerms: string[] = []): IntelMemoryItem {
  return {
    id: row.id,
    url: row.url,
    platform: row.platform,
    source: row.source,
    author: row.author,
    title: row.title,
    summary: row.summary,
    contentSnippet: buildContentSnippet(row.content, row.summary, snippetTerms),
    publishedAt: row.published_at,
    updatedAt: row.updated_at,
    hitCount: row.hit_count
  }
}

/** 本地持久情报记忆库（SQLite + FTS5 全文索引）：沉淀深读过的一手帖文、GitHub Issue/PR 与高价值评论。 */
export class IntelMemoryStore {
  constructor(private readonly db: Db) {}

  upsertDoc(input: UpsertIntelMemoryDocInput): IntelMemoryItem | null {
    const rawUrl = input.url.trim()
    if (!rawUrl) return null

    const url = normalizeGlobalUrl(rawUrl)
    if (!url) return null

    const urlHash = sha256Hex(url)
    const candidateId = `mem_${urlHash.slice(0, 24)}`
    const now = new Date().toISOString()
    const platform = normalizePlatform(input.platform)
    const source = input.source.trim() || platform
    const author = input.author?.trim() || null
    const title = (input.title?.trim() || source || url).slice(0, 400)
    const content = (input.content ?? '').trim().slice(0, 16_000)
    const summary = cleanText(input.summary?.trim() || content || title).slice(0, 400)
    const publishedAt = input.publishedAt?.trim() || null

    const tx = this.db.transaction((): MemoryDocRow => {
      this.db
        .prepare(
          `INSERT INTO intel_memory_docs (
             id, url, url_hash, platform, source, author, title, summary, content,
             published_at, first_seen_at, updated_at, hit_count
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
           ON CONFLICT(url) DO UPDATE SET
             platform = CASE WHEN excluded.platform != '' THEN excluded.platform ELSE intel_memory_docs.platform END,
             source = CASE WHEN excluded.source != '' THEN excluded.source ELSE intel_memory_docs.source END,
             author = COALESCE(NULLIF(excluded.author, ''), intel_memory_docs.author),
             title = CASE
               WHEN excluded.title != '' AND excluded.title != excluded.url THEN excluded.title
               ELSE COALESCE(NULLIF(intel_memory_docs.title, ''), excluded.title)
             END,
             summary = CASE
               WHEN excluded.summary != '' THEN excluded.summary
               ELSE intel_memory_docs.summary
             END,
             content = CASE
               WHEN excluded.content != '' AND (
                 intel_memory_docs.content = ''
                 OR length(excluded.content) >= length(intel_memory_docs.content)
                 OR length(excluded.content) >= 120
               ) THEN excluded.content
               ELSE intel_memory_docs.content
             END,
             published_at = COALESCE(excluded.published_at, intel_memory_docs.published_at),
             updated_at = excluded.updated_at,
             hit_count = intel_memory_docs.hit_count + 1`
        )
        .run(
          candidateId,
          url,
          urlHash,
          platform,
          source,
          author,
          title,
          summary,
          content,
          publishedAt,
          now,
          now
        )

      const saved = this.db
        .prepare('SELECT * FROM intel_memory_docs WHERE url = ?')
        .get(url) as MemoryDocRow

      this.db.prepare('DELETE FROM intel_memory_fts WHERE doc_id = ?').run(saved.id)
      this.db
        .prepare(
          `INSERT INTO intel_memory_fts (doc_id, title, summary, content, source, author)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(
          saved.id,
          saved.title,
          saved.summary,
          saved.content,
          saved.source,
          saved.author ?? ''
        )

      return saved
    })

    const row = tx()
    return toMemoryItem(row)
  }

  upsertFromReadResult(res: ReadSourceResult): IntelMemoryItem | null {
    if (!res.ok || !res.url) return null

    const commentLines = res.comments
      .slice(0, 30)
      .map((c) => `${c.author ? `@${c.author}: ` : ''}${c.text.trim()}`)
      .filter(Boolean)

    const combinedContent = [res.content?.trim() ?? '', ...commentLines]
      .filter(Boolean)
      .join('\n')
      .slice(0, 16_000)

    const summarySeed = cleanText(res.content || res.title || commentLines[0] || '').slice(0, 360)

    return this.upsertDoc({
      url: res.url,
      platform: res.kind || res.platform,
      source: res.source || res.platform,
      author: res.author,
      title: res.title || res.source || res.url,
      summary: summarySeed,
      content: combinedContent,
      publishedAt: res.publishedAt
    })
  }

  search(q: string, opts?: { platform?: string; limit?: number }): IntelMemoryItem[] {
    const trimmed = q.trim()
    if (!trimmed) return []

    const safeLimit = Math.min(40, Math.max(1, opts?.limit ?? 12))
    const platformFilter = opts?.platform?.trim() ? normalizePlatform(opts.platform) : null
    const likeTerms = extractLikeTerms(trimmed)
    const rowsById = new Map<string, MemoryDocRow>()

    const ftsMatch = buildSafeFts5MatchQuery(trimmed)
    if (ftsMatch) {
      try {
        const ftsRows = platformFilter
          ? (this.db
              .prepare(
                `SELECT d.*
                 FROM intel_memory_fts
                 JOIN intel_memory_docs d ON d.id = intel_memory_fts.doc_id
                 WHERE intel_memory_fts MATCH ? AND d.platform = ?
                 ORDER BY bm25(intel_memory_fts) ASC, d.updated_at DESC
                 LIMIT ?`
              )
              .all(ftsMatch, platformFilter, safeLimit) as MemoryDocRow[])
          : (this.db
              .prepare(
                `SELECT d.*
                 FROM intel_memory_fts
                 JOIN intel_memory_docs d ON d.id = intel_memory_fts.doc_id
                 WHERE intel_memory_fts MATCH ?
                 ORDER BY bm25(intel_memory_fts) ASC, d.updated_at DESC
                 LIMIT ?`
              )
              .all(ftsMatch, safeLimit) as MemoryDocRow[])

        for (const r of ftsRows) {
          rowsById.set(r.id, r)
        }
      } catch {
        // 若遇到极端分词边界情况，静默降级至参数化 LIKE 检索，绝不抛出 SQLite 语法异常
      }
    }

    if (rowsById.size < safeLimit && likeTerms.length > 0) {
      const termConditions: string[] = []
      const scoreExprs: string[] = []
      const whereParams: Array<string | number> = []
      const scoreParams: Array<string | number> = []

      for (const term of likeTerms) {
        const pat = `%${escapeSqlLike(term)}%`
        const clause = `(
          title LIKE ? ESCAPE '\\'
          OR summary LIKE ? ESCAPE '\\'
          OR content LIKE ? ESCAPE '\\'
          OR source LIKE ? ESCAPE '\\'
          OR COALESCE(author, '') LIKE ? ESCAPE '\\'
        )`
        termConditions.push(clause)
        scoreExprs.push(`(CASE WHEN ${clause} THEN 1 ELSE 0 END)`)
        whereParams.push(pat, pat, pat, pat, pat)
        scoreParams.push(pat, pat, pat, pat, pat)
      }

      const platformSql = platformFilter ? 'AND platform = ?' : ''
      const sql = `
        SELECT *, (${scoreExprs.join(' + ')}) AS hit_terms
        FROM intel_memory_docs
        WHERE (${termConditions.join(' OR ')}) ${platformSql}
        ORDER BY hit_terms DESC, updated_at DESC
        LIMIT ?
      `
      const params: Array<string | number> = [
        ...scoreParams,
        ...whereParams,
        ...(platformFilter ? [platformFilter] : []),
        safeLimit
      ]

      const fallbackRows = this.db.prepare(sql).all(...params) as MemoryDocRow[]
      for (const r of fallbackRows) {
        if (rowsById.size >= safeLimit) break
        if (!rowsById.has(r.id)) {
          rowsById.set(r.id, r)
        }
      }
    }

    return [...rowsById.values()].slice(0, safeLimit).map((row) => toMemoryItem(row, likeTerms))
  }

  count(): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM intel_memory_docs')
      .get() as { cnt: number }
    return row.cnt
  }
}
