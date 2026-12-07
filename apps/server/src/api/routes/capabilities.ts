import type { FastifyInstance } from 'fastify'
import type { CapabilitiesResponse, SearchCapability } from '@goodnews/contracts'
import { platformCapabilityList } from '../../collectors/capabilities.js'

export type CapabilityDeps = {
  hasApiKey: () => boolean
  supportsVision?: () => Promise<boolean>
  search?: () => SearchCapability
}

export async function capabilitiesRoutes(
  app: FastifyInstance,
  deps: CapabilityDeps
): Promise<void> {
  app.get('/capabilities', async (): Promise<CapabilitiesResponse> => {
    const hasApiKey = deps.hasApiKey()
    const visionOk = deps.supportsVision ? await deps.supportsVision().catch(() => false) : false
    return {
      platforms: platformCapabilityList().map((item) => ({
        id: item.id,
        available: item.available,
        reason: item.reason,
        authMode: item.authMode,
        riskLevel: item.riskLevel,
        supportedTargets: item.supportedTargets,
        safeDefault: item.safeDefault,
        antiBanNotes: item.antiBanNotes,
        cooldownUntil: item.cooldownUntil
      })),
      models: [
        { id: 'text', available: hasApiKey, reason: hasApiKey ? 'ok' : 'not_configured' },
        { id: 'vision', available: visionOk, reason: visionOk ? 'ok' : 'not_configured' }
      ],
      ...(deps.search ? { search: deps.search() } : {})
    }
  })
}
