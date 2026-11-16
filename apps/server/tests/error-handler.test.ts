import { afterEach, describe, expect, it } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { ZodError } from 'zod'
import { registerErrorHandler } from '../src/plugins/error-handler.js'

let app: FastifyInstance | undefined

afterEach(async () => {
  if (app) {
    await app.close()
    app = undefined
  }
})

function createApp(): FastifyInstance {
  app = Fastify({ logger: false })
  registerErrorHandler(app)

  app.post('/zod', async () => {
    throw new ZodError([
      {
        code: 'custom',
        path: ['content'],
        message: '不能为空'
      }
    ])
  })

  app.post('/boom', async () => {
    throw new Error('secret internal detail C:\\private\\path')
  })

  return app
}

describe('error handler', () => {
  it('maps ZodError to 400 with issue paths', async () => {
    const instance = createApp()
    const response = await instance.inject({ method: 'POST', url: '/zod' })

    expect(response.statusCode).toBe(400)
    const body = response.json()
    expect(body.code).toBe('INVALID_ARGUMENT')
    expect(body.details).toEqual([{ path: 'content', message: '不能为空' }])
  })

  it('does not leak internal error details', async () => {
    const instance = createApp()
    const response = await instance.inject({ method: 'POST', url: '/boom' })

    expect(response.statusCode).toBe(500)
    const body = response.json()
    expect(body.code).toBe('INTERNAL')
    expect(body.message).toBe('内部错误')
    expect(JSON.stringify(body)).not.toContain('secret')
  })

  it('maps unknown routes to NOT_FOUND', async () => {
    const instance = createApp()
    const response = await instance.inject({ method: 'GET', url: '/missing' })

    expect(response.statusCode).toBe(404)
    expect(response.json().code).toBe('NOT_FOUND')
  })
})
