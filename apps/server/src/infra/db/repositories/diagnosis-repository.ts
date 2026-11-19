import { randomUUID } from 'node:crypto'
import type { Db } from '../connection.js'
import type {
  DiagnosisCard,
  DiagnosisDetector,
  DiagnosisTag
} from '@goodnews/contracts'

type CardRow = { card_json: string }

export class DiagnosisRepository {
  constructor(private readonly db: Db) {}

  save(card: DiagnosisCard): void {
    const insertDiagnosis = this.db.prepare(`
      INSERT INTO diagnoses (
        id, input_text, image_urls_json, headline, tags_json,
        next_steps_json, needs_human_review, card_json, created_at
      ) VALUES (
        @id, @inputText, @imageUrls, @headline, @tags,
        @nextSteps, @needsHumanReview, @card, @createdAt
      )
      ON CONFLICT(id) DO UPDATE SET
        headline = excluded.headline,
        tags_json = excluded.tags_json,
        next_steps_json = excluded.next_steps_json,
        needs_human_review = excluded.needs_human_review,
        card_json = excluded.card_json
    `)

    const insertEntity = this.db.prepare(`
      INSERT INTO diagnosis_entities (id, diagnosis_id, name, entity_type, created_at)
      VALUES (@id, @diagnosisId, @name, @type, @createdAt)
    `)
    const insertClaim = this.db.prepare(`
      INSERT INTO diagnosis_claims (id, diagnosis_id, text, created_at)
      VALUES (@id, @diagnosisId, @text, @createdAt)
    `)
    const insertEvidence = this.db.prepare(`
      INSERT INTO diagnosis_evidence (
        id, diagnosis_id, claim_id, source_name, url, title,
        published_at, excerpt, relation, source_tier, retrieved_at
      ) VALUES (
        @id, @diagnosisId, @claimId, @sourceName, @url, @title,
        @publishedAt, @excerpt, @relation, @sourceTier, @retrievedAt
      )
    `)
    const insertDetector = this.db.prepare(`
      INSERT INTO diagnosis_detectors (
        id, diagnosis_id, detector_key, status, duration_ms, message, created_at
      ) VALUES (
        @id, @diagnosisId, @key, @status, @durationMs, @message, @createdAt
      )
    `)

    const write = this.db.transaction(() => {
      insertDiagnosis.run({
        id: card.id,
        inputText: card.inputText,
        imageUrls: JSON.stringify(card.imageUrls),
        headline: card.headline,
        tags: JSON.stringify(card.tags),
        nextSteps: JSON.stringify(card.nextSteps),
        needsHumanReview: card.needsHumanReview ? 1 : 0,
        card: JSON.stringify(card),
        createdAt: card.createdAt
      })

      for (const entity of card.entities) {
        insertEntity.run({
          id: randomUUID(),
          diagnosisId: card.id,
          name: entity.name,
          type: entity.type,
          createdAt: card.createdAt
        })
      }
      for (const claim of card.claims) {
        insertClaim.run({
          id: randomUUID(),
          diagnosisId: card.id,
          text: claim.text,
          createdAt: card.createdAt
        })
      }
      for (const evidence of card.evidence) {
        insertEvidence.run({
          id: randomUUID(),
          diagnosisId: card.id,
          claimId: evidence.claimId,
          sourceName: evidence.sourceName,
          url: evidence.url,
          title: evidence.title,
          publishedAt: evidence.publishedAt,
          excerpt: evidence.excerpt,
          relation: evidence.relation,
          sourceTier: evidence.sourceTier,
          retrievedAt: card.createdAt
        })
      }
      for (const detector of card.detectors) {
        insertDetector.run({
          id: randomUUID(),
          diagnosisId: card.id,
          key: detector.key,
          status: detector.status,
          durationMs: detector.durationMs,
          message: detector.message,
          createdAt: card.createdAt
        })
      }
    })

    write()
  }

  get(id: string): DiagnosisCard | null {
    const row = this.db
      .prepare('SELECT card_json FROM diagnoses WHERE id = ?')
      .get(id) as CardRow | undefined
    return row ? (JSON.parse(row.card_json) as DiagnosisCard) : null
  }

  list(limit = 20): DiagnosisCard[] {
    const rows = this.db
      .prepare('SELECT card_json FROM diagnoses ORDER BY created_at DESC LIMIT ?')
      .all(limit) as CardRow[]
    return rows.map((row) => JSON.parse(row.card_json) as DiagnosisCard)
  }

  addFeedback(input: {
    diagnosisId: string
    tag: DiagnosisTag
    verdict: 'confirmed' | 'false_positive'
    note?: string
    pointId?: string
    createdAt: string
  }): void {
    this.db
      .prepare(
        `INSERT INTO diagnosis_feedback (id, diagnosis_id, tag, verdict, note, point_id, created_at)
         VALUES (@id, @diagnosisId, @tag, @verdict, @note, @pointId, @createdAt)`
      )
      .run({
        id: randomUUID(),
        diagnosisId: input.diagnosisId,
        tag: input.tag,
        verdict: input.verdict,
        note: input.note ?? null,
        pointId: input.pointId ?? null,
        createdAt: input.createdAt
      })
  }

  getCache<T>(key: string, now: string): T | null {
    const row = this.db
      .prepare('SELECT payload_json FROM search_cache WHERE cache_key = ? AND expires_at > ?')
      .get(key, now) as { payload_json: string } | undefined
    return row ? (JSON.parse(row.payload_json) as T) : null
  }

  setCache(key: string, payload: unknown, expiresAt: string, createdAt: string): void {
    this.db
      .prepare(
        `INSERT INTO search_cache (cache_key, payload_json, expires_at, created_at)
         VALUES (@key, @payload, @expiresAt, @createdAt)
         ON CONFLICT(cache_key) DO UPDATE SET
           payload_json = excluded.payload_json,
           expires_at = excluded.expires_at,
           created_at = excluded.created_at`
      )
      .run({ key, payload: JSON.stringify(payload), expiresAt, createdAt })
  }

  /** 物理删除过期缓存行，返回删除条数。 */
  purgeExpiredCache(now: string): number {
    const result = this.db.prepare('DELETE FROM search_cache WHERE expires_at <= ?').run(now)
    return Number(result.changes)
  }

  /** 保存本次分析快照，供同会话追问时复用证据。 */
  saveSnapshot(sessionId: string, card: DiagnosisCard): void {
    try {
      this.db
        .prepare(
          `INSERT INTO diagnosis_snapshots (id, session_id, input_text, card_json, created_at)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(randomUUID(), sessionId, card.inputText, JSON.stringify(card), card.createdAt)
    } catch {
      // 快照写入失败不影响本次分析结果
    }
  }

  /** 读取同会话最近一次分析快照；没有时返回 null。 */
  loadLatestSnapshot(sessionId: string): DiagnosisCard | null {
    try {
      const row = this.db
        .prepare(
          `SELECT card_json FROM diagnosis_snapshots
           WHERE session_id = ? ORDER BY rowid DESC LIMIT 1`
        )
        .get(sessionId) as CardRow | undefined
      return row ? (JSON.parse(row.card_json) as DiagnosisCard) : null
    } catch {
      return null
    }
  }
}

export type { DiagnosisDetector }