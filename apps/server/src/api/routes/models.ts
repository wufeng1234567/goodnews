import type { FastifyInstance } from 'fastify'
import { modelConfigInputSchema } from '@goodnews/contracts'
import type { ModelConfigService } from '../../services/model-config/service.js'

export async function modelRoutes(
  app: FastifyInstance,
  service: ModelConfigService
): Promise<void> {
  app.get('/models', async () => service.getPublic())

  app.get('/models/available', async (request) => {
    const query = (request.query as { baseUrl?: string } | null) ?? {}
    const rawBaseUrl = typeof query.baseUrl === 'string' ? query.baseUrl.trim() : ''
    if (rawBaseUrl) {
      let parsed: URL
      try {
        parsed = new URL(rawBaseUrl)
      } catch {
        return { models: [], error: 'Base URL 格式无效' }
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { models: [], error: '仅支持 http/https 接口地址' }
      }
    }
    return service.listAvailableModels(rawBaseUrl || undefined)
  })

  app.get('/models/profiles', async () => service.getProfiles())

  app.put('/models/profile', async (request) => {
    const body = request.body as { id?: string } | null
    return service.activateProfile(String(body?.id ?? ''))
  })

  app.put('/models', async (request) => {
    const input = modelConfigInputSchema.parse(request.body)
    return service.update(input)
  })

  app.post('/models/test', async () => service.test())
}
