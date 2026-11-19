import type { FastifyInstance } from 'fastify'
import type { CapabilitiesResponse, SearchCapability } from '@goodnews/contracts'
import { platformCapabilityList } from '../../collectors/capabilities.js'

export type CapabilityDeps = {
  hasApiKey: () => boolean
  search?: () => SearchCapability
}

export async function capabilitiesRoutes(
  app: FastifyInstance,
  deps: CapabilityDeps
): Promise<void> {
  app.get('/capabilities', async (): Promise<CapabilitiesResponse> => {
    const hasApiKey = deps.hasApiKey()
    return {
      platforms: platformCapabilityList().map((item) => ({
        id: item.id,
        available: item.available,
        reason: item.reason
      })),
      models: [
        { id: 'text', available: hasApiKey, reason: hasApiKey ? 'ok' : 'not_configured' },
        { id: 'vision', available: false, reason: 'not_configured' }
      ],
      ...(deps.search ? { search: deps.search() } : {})
    }
  })
}
