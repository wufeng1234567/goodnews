import type { FastifyInstance } from 'fastify'
import { modelConfigInputSchema } from '@goodnews/contracts'
import type { ModelConfigService } from '../../services/model-config/service.js'

export async function modelRoutes(
  app: FastifyInstance,
  service: ModelConfigService
): Promise<void> {
  app.get('/models', async () => service.getPublic())

  app.put('/models', async (request) => {
    const input = modelConfigInputSchema.parse(request.body)
    return service.update(input)
  })

  app.post('/models/test', async () => service.test())
}
