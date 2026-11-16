import type { Db } from '../connection.js'
import type {
  EvaluationResult,
  HistoryItem,
  HistoryListResponse,
  HistoryQuery
} from '@goodnews/contracts'

type EvaluationRow = {
  id: string
  platform: string | null
  content_id: string | null
  source_url: string | null
  title: string | null
  fact_status: string
  overall: number | null
  confidence: number | null
  summary: string
  snapshot_json: string
  created_at: string
}

export class EvaluationRepository {
  constructor(private readonly db: Db) {}

  save(result: EvaluationResult): void {
    const insertEvaluation = this.db.prepare(`
      INSERT INTO evaluations (
        id, platform, content_id, source_url, title, fact_status,
        overall, confidence, summary, snapshot_json, created_at
      ) VALUES (
        @id, @platform, @contentId, @sourceUrl, @title, @factStatus,
        @overall, @confidence, @summary, @snapshot, @createdAt
      )
    `)

    const insertDimension = this.db.prepare(`
      INSERT INTO evaluation_dimensions (
        evaluation_id, dimension_key, score, status, label, intensity, elements_json, note
      ) VALUES (
        @evaluationId, @key, @score, @status, @label, @intensity, @elements, @note
      )
    `)

    const insertClaim = this.db.prepare(`
      INSERT INTO claims (id, evaluation_id, text, fact_status)
      VALUES (@id, @evaluationId, @text, @factStatus)
    `)

    const snapshot = JSON.stringify(result)
    const write = this.db.transaction(() => {
      insertEvaluation.run({
        id: result.id,
        platform: result.platform,
        contentId: result.contentId,
        sourceUrl: result.sourceUrl,
        title: result.title,
        factStatus: result.factStatus,
        overall: result.overall,
        confidence: result.confidence,
        summary: result.summary,
        snapshot,
        createdAt: result.createdAt
      })

      for (const dimension of result.dimensions) {
        insertDimension.run({
          evaluationId: result.id,
          key: dimension.key,
          score: dimension.score,
          status: dimension.status,
          label: dimension.label ?? null,
          intensity: dimension.intensity ?? null,
          elements: JSON.stringify(dimension.elements),
          note: dimension.note ?? null
        })
      }

      for (const claim of result.claims) {
        insertClaim.run({
          id: `${result.id}:${claim.id}`,
          evaluationId: result.id,
          text: claim.text,
          factStatus: claim.factStatus
        })
      }
    })

    write()
  }

  getById(id: string): EvaluationResult | null {
    const row = this.db.prepare('SELECT snapshot_json FROM evaluations WHERE id = ?').get(id) as
      { snapshot_json: string } | undefined
    if (!row) return null
    return JSON.parse(row.snapshot_json) as EvaluationResult
  }

  list(query: HistoryQuery): HistoryListResponse {
    const where: string[] = []
    const params: unknown[] = []

    if (query.platform) {
      where.push('platform = ?')
      params.push(query.platform)
    }
    if (query.from) {
      where.push('created_at >= ?')
      params.push(query.from)
    }
    if (query.to) {
      where.push('created_at <= ?')
      params.push(query.to)
    }
    if (query.q) {
      where.push('(title LIKE ? OR summary LIKE ? OR source_url LIKE ?)')
      const like = `%${query.q}%`
      params.push(like, like, like)
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''
    const totalRow = this.db
      .prepare(`SELECT COUNT(*) AS count FROM evaluations ${whereSql}`)
      .get(...params) as { count: number }

    const rows = this.db
      .prepare(
        `SELECT id, platform, title, source_url, fact_status, overall, created_at
         FROM evaluations ${whereSql}
         ORDER BY created_at DESC
         LIMIT ?`
      )
      .all(...params, query.limit) as Array<
      Omit<EvaluationRow, 'content_id' | 'confidence' | 'summary' | 'snapshot_json'>
    >

    const items: HistoryItem[] = rows.map((row) => ({
      id: row.id,
      platform: row.platform,
      title: row.title,
      sourceUrl: row.source_url,
      factStatus: row.fact_status as HistoryItem['factStatus'],
      overall: row.overall,
      createdAt: row.created_at
    }))

    return { items, total: totalRow.count }
  }
}
