import { afterEach, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildApp } from '../src/app.js'
import type { Env } from '../src/config/env.js'

const env: Env = { NODE_ENV: 'test', PORT: 3000, LOG_LEVEL: 'silent', DATA_DIR: 'data' }

let app: FastifyInstance | undefined

afterEach(async () => {
  if (app) {
    await app.close()
    app = undefined
  }
})

describe('GET /api/v1/health', () => {
  it('returns ok with configured checks', async () => {
    app = buildApp(env)
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { host: '127.0.0.1:3000' }
    })

    expect(response.statusCode).toBe(200)
    const body = response.json()
    expect(body.status).toBe('ok')
    expect(body.checks.db).toBe('not_configured')
    expect(typeof body.uptimeSec).toBe('number')
    expect(body.node).toContain('v')
  })

  it('returns 404 for unknown route in api error shape', async () => {
    app = buildApp(env)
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
