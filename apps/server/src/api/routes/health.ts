import type { FastifyInstance } from 'fastify'
import type { HealthCheck, HealthResponse } from '@goodnews/contracts'
import type { FtsProbe } from '../../infra/db/probe.js'

export type HealthDeps = {
  probe: FtsProbe
  hasApiKey: () => boolean
  graphEnabled: boolean
}

const SERVER_VERSION = process.env['npm_package_version'] ?? '0.0.0'

export async function healthRoutes(app: FastifyInstance, deps: HealthDeps): Promise<void> {
  app.get('/health', async (): Promise<HealthResponse> => {
    const llm: HealthCheck = deps.hasApiKey() ? 'ok' : 'not_configured'
    return {
      status: 'ok',
      version: SERVER_VERSION,
      uptimeSec: Math.floor(process.uptime()),
      node: process.version,
      checks: {
        db: 'ok',
        fts: deps.probe.trigram ? 'ok' : 'error',
        llm,
        graph: deps.graphEnabled ? 'ok' : 'disabled'
      }
    }
  })
}
