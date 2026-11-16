import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { openDatabase, type Db } from '../src/infra/db/connection.js'
import { SecretBox } from '../src/services/credentials/crypto.js'
import { buildApp } from '../src/app.js'
import type { Env } from '../src/config/env.js'

let app: FastifyInstance
let db: Db
let dataDir: string

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'goodnews-platform-'))
  db = openDatabase(':memory:')
  const env: Env = {
    NODE_ENV: 'test',
    PORT: 3000,
    LOG_LEVEL: 'silent',
    DATA_DIR: dataDir,
    LLM_PROVIDER: 'deepseek',
    OPENAI_BASE_URL: 'https://api.deepseek.com/v1',
    OPENAI_API_KEY: '',
    OPENAI_MODEL: 'deepseek-chat'
  }
  app = buildApp(env, { db, secretBox: new SecretBox(dataDir) })
})

afterEach(async () => {
  await app.close()
  db.close()
  rmSync(dataDir, { recursive: true, force: true })
})

const ORIGIN = 'http://127.0.0.1:3000'

describe('platform credential storage', () => {
  it('saves encrypted cookies for all three platforms and masks them', async () => {
    const platforms = ['bilibili', 'douyin', 'xiaohongshu'] as const
    for (const platform of platforms) {
      const response = await app.inject({
        method: 'PUT',
        url: `/api/v1/platforms/${platform}/auth`,
        headers: { origin: ORIGIN },
        payload: {
          cookie: `SESSDATA=${platform}-cookie-value-123456`,
          ...(platform === 'xiaohongshu' ? { xsecToken: 'xsec-token-123456' } : {})
        }
      })
      expect(response.statusCode).toBe(200)
      const body = response.json()
      expect(body.hasCookie).toBe(true)
      expect(body.cookieMasked).toContain('****')
      expect(JSON.stringify(body)).not.toContain(`${platform}-cookie-value-123456`)
    }

    const list = await app.inject({ method: 'GET', url: '/api/v1/platforms' })
    expect(list.statusCode).toBe(200)
    expect(list.json().items).toHaveLength(3)

    const xhs = await app.inject({ method: 'GET', url: '/api/v1/platforms/xiaohongshu/auth' })
    expect(xhs.json().hasXsecToken).toBe(true)

    const row = db
      .prepare('SELECT cookie_encrypted FROM platform_credentials WHERE platform = ?')
      .get('bilibili') as { cookie_encrypted: string }
    expect(row.cookie_encrypted.startsWith('v1:')).toBe(true)
    expect(row.cookie_encrypted).not.toContain('bilibili-cookie-value-123456')
  })

  it('removes a credential', async () => {
    await app.inject({
      method: 'PUT',
      url: '/api/v1/platforms/douyin/auth',
      headers: { origin: ORIGIN },
      payload: { cookie: 'ttwid=test-cookie' }
    })

    const removed = await app.inject({
      method: 'DELETE',
      url: '/api/v1/platforms/douyin/auth',
      headers: { origin: ORIGIN }
    })
    expect(removed.statusCode).toBe(200)

    const view = await app.inject({ method: 'GET', url: '/api/v1/platforms/douyin/auth' })
    expect(view.json().hasCookie).toBe(false)
  })

  it('rejects unsupported platforms', async () => {
    const response = await app.inject({
      method: 'PUT',
      url: '/api/v1/platforms/unknown/auth',
      headers: { origin: ORIGIN },
      payload: { cookie: 'x' }
    })
    expect(response.statusCode).toBe(400)
  })

  it('requires origin for writes', async () => {
    const response = await app.inject({
      method: 'PUT',
      url: '/api/v1/platforms/bilibili/auth',
      payload: { cookie: 'x' }
    })
    expect(response.statusCode).toBe(403)
  })
})
