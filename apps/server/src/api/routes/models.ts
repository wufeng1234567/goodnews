import type { FastifyInstance } from 'fastify'
import { modelConfigInputSchema } from '@goodnews/contracts'
import type { ModelConfigService } from '../../services/model-config/service.js'

export async function modelRoutes(
  app: FastifyInstance,
  service: ModelConfigService
): Promise<void> {
  app.get('/models', async () => service.getPublic())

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
