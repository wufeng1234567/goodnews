import type { FastifyInstance } from 'fastify'
import { xSearchConfigInputSchema } from '@goodnews/contracts'
import type { XSearchApiConfigService } from '../../services/x-public/search-api-config.js'

export async function xSearchConfigRoutes(
  app: FastifyInstance,
  service: XSearchApiConfigService
): Promise<void> {
  app.get('/x-search-config', async () => service.getPublic())

  app.put('/x-search-config', async (request) => {
    const input = xSearchConfigInputSchema.parse(request.body)
    return service.update(input)
  })

  app.post('/x-search-config/test', async () => service.test())
}
