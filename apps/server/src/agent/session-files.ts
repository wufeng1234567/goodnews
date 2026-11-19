import type { Db } from '../infra/db/connection.js'

export type SessionFileRow = {
  id: string
  name: string
  kind: string
  source: string
  description: string | null
  createdAt: string
  url: string
}

/** 读取会话内已上传文件索引；表不存在时返回空数组。 */
export function readSessionFiles(db: Db, sessionId: string, limit: number): SessionFileRow[] {
  try {
    return db
      .prepare(
        `SELECT id, name, kind, source, description, created_at AS createdAt, url
         FROM session_files WHERE session_id = ? ORDER BY rowid DESC LIMIT ?`
      )
      .all(sessionId, limit) as SessionFileRow[]
  } catch {
    return []
  }
}