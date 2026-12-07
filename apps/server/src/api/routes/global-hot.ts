import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { GlobalHotService } from '../../services/hot/global-service.js'
import type { GlobalHotStreamEvent } from '../../services/hot/triage/types.js'

const SSE_HEADERS = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-cache, no-transform',
  connection: 'keep-alive',
  'x-accel-buffering': 'no'
} as const

function writeStreamEvent(write: (chunk: string) => void, event: GlobalHotStreamEvent): void {
  write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
}

const listQuerySchema = z.object({
  category: z.enum(['all', 'ai', 'tech', 'politics', 'other']).optional(),
  platform: z.string().max(40).optional(),
  status: z.enum(['kept', 'dropped', 'all']).optional(),
  q: z.string().max(200).optional(),
  sort: z.enum(['score', 'latest', 'heat']).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional()
})

const refreshBodySchema = z.object({
  category: z.enum(['all', 'ai', 'tech', 'politics', 'other']).optional(),
  sourceIds: z.array(z.string().min(1)).max(30).optional(),
  includeX: z.boolean().optional(),
  useLlm: z.boolean().optional(),
  limit: z.number().int().min(1).max(200).optional()
})

const patchSourceSchema = z.object({
  enabled: z.boolean()
})

export async function globalHotRoutes(
  app: FastifyInstance,
  service: GlobalHotService
): Promise<void> {
  app.get('/global-hot', async (request) => {
    const q = listQuerySchema.parse(request.query ?? {})
    return service.listItems({
      ...(q.category ? { category: q.category } : {}),
      ...(q.platform ? { platform: q.platform } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.q ? { q: q.q } : {}),
      ...(q.sort ? { sort: q.sort } : {}),
      ...(q.limit !== undefined ? { limit: q.limit } : {})
    })
  })

  app.post('/global-hot/refresh', async (request) => {
    const body = refreshBodySchema.parse(request.body ?? {})
    return service.refresh({
      ...(body.category ? { category: body.category } : {}),
      ...(body.sourceIds ? { sourceIds: body.sourceIds } : {}),
      ...(body.includeX !== undefined ? { includeX: body.includeX } : {}),
      ...(body.useLlm !== undefined ? { useLlm: body.useLlm } : {}),
      ...(body.limit !== undefined ? { limit: body.limit } : {})
    })
  })

  app.post('/global-hot/refresh/stream', async (request, reply) => {
    const body = refreshBodySchema.parse(request.body ?? {})
    const controller = new AbortController()

    reply.hijack()
    reply.raw.writeHead(200, SSE_HEADERS)
    const heartbeat = setInterval(() => {
      if (!reply.raw.writableEnded) reply.raw.write(': ping\n\n')
    }, 15_000)

    // 客户端中断连接（停止抓取 / 切走页面）时立即取消底层抓取与 Flash 请求
    reply.raw.on('close', () => {
      if (!reply.raw.writableEnded) controller.abort()
    })

    const send = (event: GlobalHotStreamEvent) => {
      if (!reply.raw.writableEnded) {
        writeStreamEvent((chunk) => reply.raw.write(chunk), event)
      }
    }

    try {
      await service.refresh(
        {
          ...(body.category ? { category: body.category } : {}),
          ...(body.sourceIds ? { sourceIds: body.sourceIds } : {}),
          ...(body.includeX !== undefined ? { includeX: body.includeX } : {}),
          ...(body.useLlm !== undefined ? { useLlm: body.useLlm } : {}),
          ...(body.limit !== undefined ? { limit: body.limit } : {}),
          signal: controller.signal
        },
        send
      )
    } catch (error) {
      if (!controller.signal.aborted) {
        send({
          type: 'error',
          message: error instanceof Error ? error.message : '外网热点流式抓取失败'
        })
      }
    } finally {
      clearInterval(heartbeat)
      if (!reply.raw.writableEnded) reply.raw.end()
    }
  })

  app.get('/global-hot/sources', async () => ({
    items: service.listSources(),
    proxy: service.getProxyStatus(),
    xAuth: service.getXAuthStatus()
  }))

  app.patch('/global-hot/sources/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    const input = patchSourceSchema.parse(request.body ?? {})
    const updated = service.setSourceEnabled(id, input.enabled)
    if (!updated) {
      return reply.code(404).send({ code: 'NOT_FOUND', message: '外网热点源不存在' })
    }
    return updated
  })
}
