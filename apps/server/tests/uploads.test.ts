import { describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildApp } from '../src/app.js'
import { openDatabase } from '../src/infra/db/connection.js'
import { SecretBox } from '../src/services/credentials/crypto.js'
import type { Env } from '../src/config/env.js'

const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

function createApp() {
  const dataDir = mkdtempSync(join(tmpdir(), 'goodnews-upload-'))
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

describe('uploads', () => {
  it('stores and serves an image', async () => {
    const { app, db, dataDir } = createApp()

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/uploads',
        headers: { origin: 'http://localhost:5173' },
        payload: { name: 'a.png', mime: 'image/png', data: PNG }
      })

      expect(response.statusCode).toBe(200)
      const body = response.json() as { id: string; url: string; size: number }
      expect(body.url).toBe(`/api/v1/uploads/${body.id}`)
      expect(body.size).toBeGreaterThan(0)

      const fileResponse = await app.inject({ method: 'GET', url: body.url })
      expect(fileResponse.statusCode).toBe(200)
      expect(fileResponse.headers['content-type']).toContain('image/png')
    } finally {
      await app.close()
      db.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('rejects unsupported mime types', async () => {
    const { app, db, dataDir } = createApp()

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/uploads',
        headers: { origin: 'http://localhost:5173' },
        payload: { name: 'a.exe', mime: 'application/octet-stream', data: 'aGVsbG8=' }
      })

      expect(response.statusCode).toBe(400)
    } finally {
      await app.close()
      db.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('parses an uploaded markdown document', async () => {
    const { app, db, dataDir } = createApp()

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/uploads',
        headers: { origin: 'http://localhost:5173' },
        payload: {
          name: 'note.md',
          mime: 'text/markdown',
          data: Buffer.from('# 标题\n\n正文内容').toString('base64')
        }
      })

      expect(response.statusCode).toBe(200)
      const body = response.json() as { kind: string; docKind: string; text: string }
      expect(body.kind).toBe('document')
      expect(body.docKind).toBe('markdown')
      expect(body.text).toContain('正文内容')
    } finally {
      await app.close()
      db.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('records uploads into the session file index', async () => {
    const { app, db, dataDir } = createApp()
    const sessionId = '11111111-1111-4111-8111-111111111111'
    const now = new Date().toISOString()
    db.prepare('INSERT INTO agent_sessions (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)').run(
      sessionId,
      'test',
      now,
      now
    )

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/uploads',
        headers: { origin: 'http://localhost:5173' },
        payload: { name: 'a.png', mime: 'image/png', data: PNG, sessionId }
      })

      expect(response.statusCode).toBe(200)
      const rows = db
        .prepare('SELECT name, source FROM session_files WHERE session_id = ?')
        .all(sessionId) as Array<{ name: string; source: string }>
      expect(rows).toHaveLength(1)
      expect(rows[0]?.source).toBe('upload')
    } finally {
      await app.close()
      db.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('rejects malformed file ids', async () => {
    const { app, db, dataDir } = createApp()

    try {
      const response = await app.inject({
        method: 'GET',
        url: '/api/v1/uploads/..%2F..%2Fsecret'
      })

      expect(response.statusCode).toBe(400)
    } finally {
      await app.close()
      db.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('returns empty ocr text when ocr is disabled', async () => {
    const { app, db, dataDir } = createApp()

    try {
      const upload = await app.inject({
        method: 'POST',
        url: '/api/v1/uploads',
        headers: { origin: 'http://localhost:5173' },
        payload: { name: 'a.png', mime: 'image/png', data: PNG }
      })
      const id = (upload.json() as { id: string }).id

      const response = await app.inject({
        method: 'POST',
        url: `/api/v1/uploads/${id}/ocr`,
        headers: { origin: 'http://localhost:5173' },
        payload: {}
      })

      expect(response.statusCode).toBe(200)
      expect((response.json() as { ocrText: string }).ocrText).toBe('')
    } finally {
      await app.close()
      db.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('rejects malformed ids on the ocr route', async () => {
    const { app, db, dataDir } = createApp()

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/uploads/not-a-uuid/ocr',
        headers: { origin: 'http://localhost:5173' },
        payload: {}
      })

      expect(response.statusCode).toBe(400)
    } finally {
      await app.close()
      db.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })
})