import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { KeywordSearchStreamEvent } from '@goodnews/contracts'
import type { KeywordSearchService } from '../../services/search/service.js'

const SSE_HEADERS = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-cache, no-transform',
  connection: 'keep-alive',
  'x-accel-buffering': 'no'
} as const

const searchBodySchema = z.object({
  query: z.string().trim().min(1, '请输入搜索关键词').max(200),
  scope: z.enum(['all', 'overseas', 'domestic']).optional(),
  timeRange: z.enum(['24h', '7d', '30d', '90d', 'all']).optional(),
  focusPreset: z.enum(['auto', 'deals', 'learn', 'pitfalls', 'alternatives', 'tech_updates']).optional(),
  customPrompt: z.string().trim().max(240).optional(),
  channels: z
    .array(z.enum(['x', 'reddit', 'web', 'bilibili', 'domestic_news', 'zh_guides', 'github', 'hn']))
    .min(1)
    .max(8)
    .optional(),
  xSort: z.enum(['top', 'live']).optional(),
  useLlm: z.boolean().optional()
})

const historyQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(30).optional()
})

function writeEvent(write: (chunk: string) => void, event: KeywordSearchStreamEvent): void {
  write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
}

export async function keywordSearchRoutes(
  app: FastifyInstance,
  service: KeywordSearchService
): Promise<void> {
  app.post('/search', async (request) => {
    const body = searchBodySchema.parse(request.body ?? {})
    return service.search({
      query: body.query,
      ...(body.scope ? { scope: body.scope } : {}),
      ...(body.timeRange ? { timeRange: body.timeRange } : {}),
      ...(body.focusPreset ? { focusPreset: body.focusPreset } : {}),
      ...(body.customPrompt ? { customPrompt: body.customPrompt } : {}),
      ...(body.channels ? { channels: body.channels } : {}),
      ...(body.xSort ? { xSort: body.xSort } : {}),
      ...(body.useLlm !== undefined ? { useLlm: body.useLlm } : {})
    })
  })

  app.post('/search/stream', async (request, reply) => {
    const body = searchBodySchema.parse(request.body ?? {})
    const controller = new AbortController()

    reply.hijack()
    reply.raw.writeHead(200, SSE_HEADERS)
    const heartbeat = setInterval(() => {
      if (!reply.raw.writableEnded) reply.raw.write(': ping\n\n')
    }, 15_000)

    reply.raw.on('close', () => {
      if (!reply.raw.writableEnded) controller.abort()
    })

    const send = (event: KeywordSearchStreamEvent) => {
      if (!reply.raw.writableEnded) {
        writeEvent((chunk) => reply.raw.write(chunk), event)
      }
    }

    try {
      await service.search(
        {
          query: body.query,
          ...(body.scope ? { scope: body.scope } : {}),
          ...(body.timeRange ? { timeRange: body.timeRange } : {}),
          ...(body.focusPreset ? { focusPreset: body.focusPreset } : {}),
          ...(body.customPrompt ? { customPrompt: body.customPrompt } : {}),
          ...(body.channels ? { channels: body.channels } : {}),
          ...(body.xSort ? { xSort: body.xSort } : {}),
          ...(body.useLlm !== undefined ? { useLlm: body.useLlm } : {}),
          signal: controller.signal
        },
        send
      )
    } catch (error) {
      if (!controller.signal.aborted) {
        send({
          type: 'error',
          message: error instanceof Error ? error.message : '全网关键词搜索失败'
        })
      }
    } finally {
      clearInterval(heartbeat)
      if (!reply.raw.writableEnded) reply.raw.end()
    }
  })

  app.get('/search/history', async (request) => {
    const q = historyQuerySchema.parse(request.query ?? {})
    return {
      items: service.listHistory(q.limit ?? 15),
      latest: service.getLatest()
    }
  })

  app.get('/search/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    const report = service.getById(id)
    if (!report) {
      return reply.code(404).send({
        error: { code: 'NOT_FOUND', message: '未找到该搜索记录' }
      })
    }
    return report
  })

  app.delete('/search/:id', async (request) => {
    const { id } = request.params as { id: string }
    return { deleted: service.deleteById(id) }
  })
}
