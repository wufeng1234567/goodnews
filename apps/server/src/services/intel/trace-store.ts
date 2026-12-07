import type {
  IntelTraceEdge,
  QueryTraceEdgesInput,
  TraceRelation,
  TraceStance
} from '@goodnews/contracts'
import type { Db } from '../../infra/db/connection.js'
import { normalizeGlobalUrl, sha256Hex } from '../hot/triage/layer1-clean.js'

type TraceEdgeRow = {
  id: string
  session_id: string
  root_url: string
  parent_url: string
  child_url: string
  relation: string
  stance: string
  author: string | null
  child_title: string | null
  note: string | null
  published_at: string | null
  created_at: string
  updated_at: string
}

export type UpsertTraceEdgeInput = {
  sessionId: string
  rootUrl: string
  parentUrl: string
  childUrl: string
  relation: TraceRelation
  stance: TraceStance
  author?: string | null
  childTitle?: string | null
  note?: string | null
  publishedAt?: string | null
}

function cleanAuthorHandle(raw: string | null | undefined): string | null {
  if (!raw) return null
  const cleaned = raw.trim().replace(/^@+/, '').trim()
  return cleaned ? cleaned.slice(0, 120) : null
}

function cleanOptionalField(raw: string | null | undefined, maxLen: number): string | null {
  if (!raw) return null
  const cleaned = raw.trim()
  return cleaned ? cleaned.slice(0, maxLen) : null
}

function toTraceEdge(row: TraceEdgeRow): IntelTraceEdge {
  return {
    id: row.id,
    sessionId: row.session_id,
    rootUrl: row.root_url,
    parentUrl: row.parent_url,
    childUrl: row.child_url,
    relation: row.relation as TraceRelation,
    stance: row.stance as TraceStance,
    author: row.author,
    childTitle: row.child_title,
    note: row.note,
    publishedAt: row.published_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

/**
 * 本地证据链关系持久化存储（对应 SQLite `intel_trace_edges` 表）：
 * 记录多跳溯源中发现的上下游脉络、评论分支与反驳/佐证立场，并在后续重复遇到同一链接或作者时立即发出历史预警。
 */
export class IntelTraceStore {
  constructor(private readonly db: Db) {}

  /** 批量写入或更新证据链有向边，按 `(parent_url, child_url, relation)` 幂等合并并保留已有非空元数据。 */
  upsertEdges(edges: UpsertTraceEdgeInput[]): IntelTraceEdge[] {
    if (edges.length === 0) return []

    const upsertStmt = this.db.prepare(
      `INSERT INTO intel_trace_edges (
         id, session_id, root_url, parent_url, child_url, relation, stance,
         author, child_title, note, published_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(parent_url, child_url, relation) DO UPDATE SET
         session_id = excluded.session_id,
         root_url = excluded.root_url,
         stance = excluded.stance,
         author = COALESCE(excluded.author, intel_trace_edges.author),
         child_title = COALESCE(excluded.child_title, intel_trace_edges.child_title),
         note = COALESCE(excluded.note, intel_trace_edges.note),
         published_at = COALESCE(excluded.published_at, intel_trace_edges.published_at),
         updated_at = excluded.updated_at`
    )
    const selectStmt = this.db.prepare(
      `SELECT * FROM intel_trace_edges
       WHERE parent_url = ? AND child_url = ? AND relation = ?`
    )

    const now = new Date().toISOString()

    const tx = this.db.transaction((): IntelTraceEdge[] => {
      const savedById = new Map<string, IntelTraceEdge>()

      for (const edge of edges) {
        const sessionId = edge.sessionId.trim()
        const rootUrl = normalizeGlobalUrl(edge.rootUrl.trim())
        const parentUrl = normalizeGlobalUrl(edge.parentUrl.trim())
        const childUrl = normalizeGlobalUrl(edge.childUrl.trim())
        if (!sessionId || !rootUrl || !parentUrl || !childUrl) continue

        const edgeId = `edge_${sha256Hex(`${parentUrl}\n${childUrl}\n${edge.relation}`).slice(0, 24)}`
        const author = cleanAuthorHandle(edge.author)
        const childTitle = cleanOptionalField(edge.childTitle, 300)
        const note = cleanOptionalField(edge.note, 600)
        const publishedAt = cleanOptionalField(edge.publishedAt, 64)

        upsertStmt.run(
          edgeId,
          sessionId,
          rootUrl,
          parentUrl,
          childUrl,
          edge.relation,
          edge.stance,
          author,
          childTitle,
          note,
          publishedAt,
          now,
          now
        )

        const row = selectStmt.get(parentUrl, childUrl, edge.relation) as TraceEdgeRow | undefined
        if (row) {
          savedById.set(row.id, toTraceEdge(row))
        }
      }

      return [...savedById.values()]
    })

    return tx()
  }

  /** 按归一化 URL、作者（忽略大小写）或会话 ID 检索历史证据边，默认按最近更新时间倒序返回。 */
  query(input: QueryTraceEdgesInput = {}): IntelTraceEdge[] {
    const conditions: string[] = []
    const params: Array<string | number> = []

    const rawUrl = input.url?.trim()
    if (rawUrl) {
      const normalizedUrl = normalizeGlobalUrl(rawUrl)
      conditions.push('(root_url = ? OR parent_url = ? OR child_url = ?)')
      params.push(normalizedUrl, normalizedUrl, normalizedUrl)
    }

    const author = cleanAuthorHandle(input.author)
    if (author) {
      conditions.push('LOWER(author) = LOWER(?)')
      params.push(author)
    }

    const sessionId = input.sessionId?.trim()
    if (sessionId) {
      conditions.push('session_id = ?')
      params.push(sessionId)
    }

    const safeLimit = Math.min(100, Math.max(1, Math.floor(input.limit ?? 30)))
    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
    const sql = `
      SELECT * FROM intel_trace_edges
      ${whereClause}
      ORDER BY updated_at DESC, created_at DESC
      LIMIT ?
    `

    const rows = this.db.prepare(sql).all(...params, safeLimit) as TraceEdgeRow[]
    return rows.map(toTraceEdge)
  }

  /**
   * 历史风险召回：匹配归一化 URL 或同一作者（忽略大小写）的既有证据边，
   * 优先返回 `stance = 'contradicts'` 的反驳/踩坑记录，其次按最近更新时间排序，便于二次遇到时即时预警。
   */
  getPriorWarningsForUrlOrAuthor(
    url: string,
    author?: string | null,
    limit = 10
  ): IntelTraceEdge[] {
    const normalizedUrl = url.trim() ? normalizeGlobalUrl(url.trim()) : ''
    const cleanedAuthor = cleanAuthorHandle(author)
    if (!normalizedUrl && !cleanedAuthor) return []

    const safeLimit = Math.min(50, Math.max(1, Math.floor(limit)))
    const clauses: string[] = []
    const params: Array<string | number> = []

    if (normalizedUrl) {
      clauses.push('(root_url = ? OR parent_url = ? OR child_url = ?)')
      params.push(normalizedUrl, normalizedUrl, normalizedUrl)
    }
    if (cleanedAuthor) {
      clauses.push('LOWER(author) = LOWER(?)')
      params.push(cleanedAuthor)
    }

    const sql = `
      SELECT * FROM intel_trace_edges
      WHERE ${clauses.join(' OR ')}
      ORDER BY
        CASE WHEN stance = 'contradicts' THEN 0 ELSE 1 END ASC,
        updated_at DESC
      LIMIT ?
    `

    try {
      const rows = this.db.prepare(sql).all(...params, safeLimit) as TraceEdgeRow[]
      return rows.map(toTraceEdge)
    } catch {
      return []
    }
  }

  /** 统计已沉淀的证据边总数；若表尚未迁移或读取异常则安全返回 0。 */
  count(): number {
    try {
      const row = this.db
        .prepare('SELECT COUNT(*) AS cnt FROM intel_trace_edges')
        .get() as { cnt: number } | undefined
      return row?.cnt ?? 0
    } catch {
      return 0
    }
  }
}
