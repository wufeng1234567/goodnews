import Fastify, { type FastifyInstance } from 'fastify'
import { registerSecurity } from './plugins/security.js'
import { registerErrorHandler } from './plugins/error-handler.js'
import { healthRoutes } from './api/routes/health.js'
import type { Env } from './config/env.js'

export function buildApp(env: Env): FastifyInstance {
  const app = Fastify({
    logger: {
      level: env.LOG_LEVEL,
      redact: {
        paths: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
        censor: '[redacted]'
      }
    },
    bodyLimit: 5 * 1024 * 1024
  })

  registerSecurity(app)
  registerErrorHandler(app)

  app.register(healthRoutes, { prefix: '/api/v1' })

  return app
}
