import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { IngestService } from '../../services/ingest/service.js'

const patchSchema = z.object({ enabled: z.boolean() })

const querySchema = z.object({
  keyword: z.string().optional(),
  platform: z.string().max(40).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional()
})

export async function sourceRoutes(app: FastifyInstance, ingest: IngestService): Promise<void> {
  app.get('/sources', async () => ({ items: ingest.listSources() }))

  app.patch('/sources/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    const input = patchSchema.parse(request.body ?? {})
    const source = ingest.setEnabled(id, input.enabled)
    if (!source) {
      return reply.code(404).send({ code: 'NOT_FOUND', message: '采集源不存在' })
    }
    return source
  })

  app.post('/sources/collect-all', async () => {
    const items = await ingest.collectAll()
    return { items }
  })

  app.post('/sources/:id/collect', async (request, reply) => {
    const { id } = request.params as { id: string }
    const summary = await ingest.collectSource(id)
    if (!summary) {
      return reply.code(404).send({ code: 'NOT_FOUND', message: '采集源不存在' })
    }
    return summary
  })

  app.get('/documents', async (request) => {
    const query = querySchema.parse(request.query ?? {})
    return {
      items: ingest.listDocuments(query.keyword ?? '', query.limit ?? 50, query.platform ?? '')
    }
  })
}