import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { openDatabase } from '../src/infra/db/connection.js'
import { SecretBox } from '../src/services/credentials/crypto.js'
import type { Env } from '../src/config/env.js'

function createApp() {
  const dataDir = mkdtempSync(join(tmpdir(), 'goodnews-session-'))
  const db = openDatabase(':memory:')
  const env: Env = {
    NODE_ENV: 'test',
    PORT: 3000,
    LOG_LEVEL: 'silent',
    DATA_DIR: dataDir,
    LLM_PROVIDER: 'openai-compatible',
    OPENAI_BASE_URL: '',
    OPENAI_API_KEY: '',
    OPENAI_MODEL: 'deepseek-flash'
  }
  const app = buildApp(env, { db, secretBox: new SecretBox(dataDir) })
  return { app, db, dataDir }
}

const SESSION_ID = '22222222-2222-4222-8222-222222222222'

describe('agent session delete', () => {
  it('deletes a session and its messages', async () => {
    const { app, db, dataDir } = createApp()
    const now = new Date().toISOString()

    try {
      db.prepare(
        'INSERT INTO agent_sessions (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)'
      ).run(SESSION_ID, '待删除', now, now)
      db.prepare(
        'INSERT INTO agent_messages (id, session_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)'
      ).run('m-1', SESSION_ID, 'user', '你好', now)

      const response = await app.inject({
        method: 'DELETE',
        url: `/api/v1/agent/sessions/${SESSION_ID}`,
        headers: { origin: 'http://localhost:5173' }
      })

      expect(response.statusCode).toBe(200)
      expect((response.json() as { deleted: boolean }).deleted).toBe(true)

      const sessions = db
        .prepare('SELECT COUNT(*) AS count FROM agent_sessions WHERE id = ?')
        .get(SESSION_ID) as { count: number }
      const messages = db
        .prepare('SELECT COUNT(*) AS count FROM agent_messages WHERE session_id = ?')
        .get(SESSION_ID) as { count: number }

      expect(sessions.count).toBe(0)
      expect(messages.count).toBe(0)
    } finally {
      await app.close()
      db.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('returns 404 for an unknown session', async () => {
    const { app, db, dataDir } = createApp()

    try {
      const response = await app.inject({
        method: 'DELETE',
        url: '/api/v1/agent/sessions/33333333-3333-4333-8333-333333333333',
        headers: { origin: 'http://localhost:5173' }
      })

      expect(response.statusCode).toBe(404)
    } finally {
      await app.close()
      db.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })
})