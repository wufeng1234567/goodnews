import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { openDatabase, type Db } from '../src/infra/db/connection.js'
import { SecretBox } from '../src/services/credentials/crypto.js'
import { buildApp } from '../src/app.js'
import type { Env } from '../src/config/env.js'

let db: Db
let app: FastifyInstance
let dataDir: string

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'goodnews-api-'))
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

const sampleBody = {
  content: {
    type: 'text',
    text: '示例内容',
    author: '作者',
    publishedAt: '2026-10-01T00:00:00.000Z',
    sourceUrls: ['https://example.com/a'],
    hasOriginalMaterial: true
  },
  claims: [{ text: '核心说法', status: 'partially_supported', evidenceIds: ['e1'] }]
}

describe('api routes', () => {
  it('exposes health with db and fts ok', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/v1/health' })
    expect(response.statusCode).toBe(200)
    const body = response.json()
    expect(body.checks.db).toBe('ok')
    expect(body.checks.fts).toBe('ok')
  })

  it('creates an evaluation and reads it back from history', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/evaluations',
      headers: { origin: 'http://127.0.0.1:3000' },
      payload: sampleBody
    })
    expect(created.statusCode).toBe(201)
    const evaluation = created.json()
    expect(evaluation.factStatus).toBe('partially_supported')

    const detail = await app.inject({ method: 'GET', url: `/api/v1/evaluations/${evaluation.id}` })
    expect(detail.statusCode).toBe(200)

    const history = await app.inject({ method: 'GET', url: '/api/v1/history?limit=10' })
    expect(history.statusCode).toBe(200)
    expect(history.json().total).toBe(1)
  })

  it('keeps /factcheck as a compatible alias', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/factcheck',
      headers: { origin: 'http://127.0.0.1:3000' },
      payload: sampleBody
    })

    expect(response.statusCode).toBe(201)
    const body = response.json()
    expect(body.verdict).toBe('partially_true')
    expect(body.evaluation.factStatus).toBe('partially_supported')
    expect(body.confidence).toBeGreaterThanOrEqual(0)
  })

  it('returns 404 for unknown evaluation ids', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/v1/evaluations/missing' })
    expect(response.statusCode).toBe(404)
    expect(response.json().code).toBe('NOT_FOUND')
  })

  it('saves model config with masked key', async () => {
    const saved = await app.inject({
      method: 'PUT',
      url: '/api/v1/models',
      headers: { origin: 'http://127.0.0.1:3000' },
      payload: {
        provider: 'openai-compatible',
        baseUrl: 'http://127.0.0.1:3425/v1',
        model: 'workbuddy/deepseek-v4.1-flash',
        apiKey: 'magpie-test-key'
      }
    })

    expect(saved.statusCode).toBe(200)
    const body = saved.json()
    expect(body.hasApiKey).toBe(true)
    expect(body.apiKeyMasked).toContain('****')
    expect(JSON.stringify(body)).not.toContain('magpie-test-key')

    const capabilities = await app.inject({ method: 'GET', url: '/api/v1/capabilities' })
    const models = capabilities.json().models as Array<{ id: string; available: boolean }>
    expect(models.find((model) => model.id === 'text')?.available).toBe(true)

    const search = capabilities.json().search as {
      providers: Array<{ id: string; available: boolean; requiresKey: boolean }>
      activeProvider: string | null
    }
    expect(search.providers.map((provider) => provider.id)).toEqual([
      'deepseek-tools',
      'llm-web-search',
      'html-engines',
      'manual-links'
    ])
    expect(search.providers.find((provider) => provider.id === 'deepseek-tools')?.available).toBe(
      false
    )
    expect(search.providers.find((provider) => provider.id === 'llm-web-search')?.available).toBe(
      true
    )
    expect(search.activeProvider).toBe('llm-web-search')
  })

  it('rejects write requests without origin', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/evaluations',
      payload: sampleBody
    })
    expect(response.statusCode).toBe(403)
  })

  it('requires login for xiaohongshu instead of faking success', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/comments/fetch',
      headers: { origin: 'http://127.0.0.1:3000' },
      payload: {
        url: 'https://www.xiaohongshu.com/explore/abc123',
        xhsMode: 'guarded_comments',
        maxComments: 10,
        includeReplies: false
      }
    })

    expect(response.statusCode).toBe(401)
    expect(response.json().code).toBe('AUTH_REQUIRED')
  })
})
