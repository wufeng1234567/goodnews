import type { Db } from '../infra/db/connection.js'
import type { LlmMessage } from '../services/llm/client.js'

export type RecentMessage = { role: string; content: string; createdAt: string }

export function readRecentMessages(db: Db, sessionId: string, limit: number): RecentMessage[] {
  try {
    const rows = db
      .prepare(
        `SELECT role, content, created_at AS createdAt FROM agent_messages
         WHERE session_id = ? ORDER BY rowid DESC LIMIT ?`
      )
      .all(sessionId, limit) as RecentMessage[]

    return rows.reverse()
  } catch {
    return []
  }
}

export function readHistory(db: Db, sessionId: string, limit = 20): LlmMessage[] {
  return readRecentMessages(db, sessionId, limit).map((row) => ({
    role: row.role === 'assistant' ? 'assistant' : 'user',
    content: row.content.slice(0, 2_000)
  }))
}