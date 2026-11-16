import type { FastifyInstance } from 'fastify'
import type { CapabilitiesResponse } from '@goodnews/contracts'

export type CapabilityDeps = {
  hasApiKey: () => boolean
}

export async function capabilitiesRoutes(
  app: FastifyInstance,
  deps: CapabilityDeps
): Promise<void> {
  app.get('/capabilities', async (): Promise<CapabilitiesResponse> => {
    const hasApiKey = deps.hasApiKey()
    return {
      platforms: [
        { id: 'bilibili', available: false, reason: 'not_configured' },
        { id: 'douyin', available: false, reason: 'not_configured' },
        { id: 'xiaohongshu', available: false, reason: 'not_installed' }
      ],
      models: [
        { id: 'text', available: hasApiKey, reason: hasApiKey ? 'ok' : 'not_configured' },
        { id: 'vision', available: false, reason: 'not_configured' }
      ]
    }
  })
}
