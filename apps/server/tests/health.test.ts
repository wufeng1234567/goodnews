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
  dataDir = mkdtempSync(join(tmpdir(), 'goodnews-health-'))
  db = openDatabase(':memory:')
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
  app = buildApp(env, { db, secretBox: new SecretBox(dataDir) })
})

afterEach(async () => {
  await app.close()
  db.close()
  rmSync(dataDir, { recursive: true, force: true })
})

describe('GET /api/v1/health', () => {
  it('returns ok with configured checks', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { host: '127.0.0.1:3000' }
    })

    expect(response.statusCode).toBe(200)
    const body = response.json()
    expect(body.status).toBe('ok')
    expect(body.checks.db).toBe('ok')
    expect(body.checks.fts).toBe('ok')
    expect(typeof body.uptimeSec).toBe('number')
    expect(body.node).toContain('v')
  })

  it('returns 404 for unknown route in api error shape', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/unknown',
      headers: { host: '127.0.0.1:3000' }
    })

    expect(response.statusCode).toBe(404)
    expect(response.json().code).toBe('NOT_FOUND')
    expect(response.json().retryable).toBe(false)
  })
})
