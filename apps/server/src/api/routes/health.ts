import type { FastifyInstance } from 'fastify'
import type { HealthResponse } from '@goodnews/contracts'

const SERVER_VERSION = process.env['npm_package_version'] ?? '0.0.0'

export async function healthRoutes(app: FastifyInstance): Promise<void> {
  app.get('/health', async (): Promise<HealthResponse> => {
    return {
      status: 'ok',
      version: SERVER_VERSION,
      uptimeSec: Math.floor(process.uptime()),
      node: process.version,
      checks: {
        db: 'not_configured',
        fts: 'not_configured',
        llm: 'not_configured',
        graph: 'disabled'
      }
    }
  })
}
