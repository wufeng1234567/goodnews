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
const SESSION_FILE_HINTS =
  /(上传|传了|传过|发过|发给我|刚发|刚才.{0,6}(文件|图片|附件)|之前.{0,6}(文件|图片|附件)|哪些(文件|图片|附件)|会话文件|文件列表|附件列表)/

/**
 * 判断用户是否真的在询问本会话上传过什么。
 * 仅仅随消息附带附件不等于询问会话文件，此时不应调用 list_session_files。
 */
export function shouldListSessionFiles(message: string): boolean {
  return SESSION_FILE_HINTS.test(message)
}