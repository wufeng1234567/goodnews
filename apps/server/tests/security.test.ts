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

function createApp(): FastifyInstance {
  app = buildApp(env)
  return app
}

describe('security plugin', () => {
  it('rejects requests with a non-loopback host', async () => {
    const instance = createApp()
    const response = await instance.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { host: 'evil.example.com' }
    })

    expect(response.statusCode).toBe(403)
    expect(response.json().code).toBe('FORBIDDEN')
  })

  it('allows GET without origin from loopback host', async () => {
    const instance = createApp()
    const response = await instance.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { host: 'localhost:3000' }
    })

    expect(response.statusCode).toBe(200)
  })

  it('allows IPv6 loopback host', async () => {
    const instance = createApp()
    const response = await instance.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { host: '[::1]:3000' }
    })

    expect(response.statusCode).toBe(200)
  })

  it('accepts hostnames case-insensitively', async () => {
    const instance = createApp()
    const response = await instance.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { host: 'LOCALHOST:3000' }
    })

    expect(response.statusCode).toBe(200)
  })

  it('rejects host headers that smuggle userinfo', async () => {
    const instance = createApp()
    const response = await instance.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { host: '127.0.0.1:3000@evil.example.com' }
    })

    expect(response.statusCode).toBe(403)
  })

  it('rejects write requests without origin', async () => {
    const instance = createApp()
    const response = await instance.inject({
      method: 'POST',
      url: '/api/v1/unknown',
      headers: { host: '127.0.0.1:3000' },
      payload: {}
    })

    expect(response.statusCode).toBe(403)
  })

  it('rejects write requests with origin null', async () => {
    const instance = createApp()
    const response = await instance.inject({
      method: 'POST',
      url: '/api/v1/unknown',
      headers: { host: '127.0.0.1:3000', origin: 'null' },
      payload: {}
    })

    expect(response.statusCode).toBe(403)
  })

  it('allows write requests from loopback origin on another port', async () => {
    const instance = createApp()
    const response = await instance.inject({
      method: 'POST',
      url: '/api/v1/unknown',
      headers: { host: '127.0.0.1:3000', origin: 'http://127.0.0.1:5173' },
      payload: {}
    })

    expect(response.statusCode).toBe(404)
  })

  it('rejects write requests with a cross-site origin', async () => {
    const instance = createApp()
    const response = await instance.inject({
      method: 'POST',
      url: '/api/v1/unknown',
      headers: { host: '127.0.0.1:3000', origin: 'https://evil.example.com' },
      payload: {}
    })

    expect(response.statusCode).toBe(403)
  })

  it('rejects origin that only looks like loopback', async () => {
    const instance = createApp()
    const response = await instance.inject({
      method: 'POST',
      url: '/api/v1/unknown',
      headers: { host: '127.0.0.1:3000', origin: 'https://127.0.0.1.evil.example.com' },
      payload: {}
    })

    expect(response.statusCode).toBe(403)
  })

  it('rejects cross-site sec-fetch-site header', async () => {
    const instance = createApp()
    const response = await instance.inject({
      method: 'POST',
      url: '/api/v1/unknown',
      headers: {
        host: '127.0.0.1:3000',
        origin: 'http://127.0.0.1:3000',
        'sec-fetch-site': 'cross-site'
      },
      payload: {}
    })

    expect(response.statusCode).toBe(403)
  })
})
