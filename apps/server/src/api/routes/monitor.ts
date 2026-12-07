import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { MonitorService } from '../../services/monitor/service.js'

const configSchema = z.object({
  enabled: z.boolean().optional(),
  intervalMinutes: z.number().int().min(15).max(1440).optional(),
  includeGlobal: z.boolean().optional(),
  includeDomestic: z.boolean().optional(),
  keywords: z.array(z.string().trim().min(1).max(40)).max(12).optional()
})

const briefsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(30).optional()
})

export async function monitorRoutes(
  app: FastifyInstance,
  service: MonitorService
): Promise<void> {
  app.get('/monitor/status', async () => service.getStatus())

  app.put('/monitor/config', async (request) => {
    const body = configSchema.parse(request.body ?? {})
    return service.updateConfig({
      ...(body.enabled !== undefined ? { enabled: body.enabled } : {}),
      ...(body.intervalMinutes !== undefined ? { intervalMinutes: body.intervalMinutes } : {}),
      ...(body.includeGlobal !== undefined ? { includeGlobal: body.includeGlobal } : {}),
      ...(body.includeDomestic !== undefined ? { includeDomestic: body.includeDomestic } : {}),
      ...(body.keywords !== undefined ? { keywords: body.keywords } : {})
    })
  })

  app.post('/monitor/run', async () => {
    const brief = await service.runNow('manual')
    return {
      brief,
      status: service.getStatus()
    }
  })

  app.get('/monitor/briefs', async (request) => {
    const query = briefsQuerySchema.parse(request.query ?? {})
    return {
      items: service.listBriefs(query.limit)
    }
  })
}
