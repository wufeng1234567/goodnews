import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { InspectStreamEvent } from '@goodnews/contracts'
import type { InspectService } from '../../services/inspect/service.js'

const SSE_HEADERS = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-cache, no-transform',
  connection: 'keep-alive',
  'x-accel-buffering': 'no'
} as const

function writeInspectEvent(write: (chunk: string) => void, event: InspectStreamEvent): void {
  write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
}

const createInspectSchema = z.object({
  url: z.string().trim().min(1).max(2048),
  title: z.string().trim().min(1).max(400),
  summary: z.string().max(3000).optional(),
  sourceName: z.string().max(120).optional(),
  forceRefresh: z.boolean().optional()
})

const listQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional()
})

const byUrlQuerySchema = z.object({
  url: z.string().trim().min(1).max(2048)
})

export async function inspectRoutes(app: FastifyInstance, service: InspectService): Promise<void> {
  app.post('/inspect', async (request) => {
    const body = createInspectSchema.parse(request.body ?? {})
    return service.inspect({
      url: body.url,
      title: body.title,
      ...(body.summary !== undefined ? { summary: body.summary } : {}),
      ...(body.sourceName !== undefined ? { sourceName: body.sourceName } : {}),
      ...(body.forceRefresh !== undefined ? { forceRefresh: body.forceRefresh } : {})
    })
  })

  app.post('/inspect/stream', async (request, reply) => {
    const body = createInspectSchema.parse(request.body ?? {})
    const controller = new AbortController()

    reply.hijack()
    reply.raw.writeHead(200, SSE_HEADERS)
    const heartbeat = setInterval(() => {
      if (!reply.raw.writableEnded) reply.raw.write(': ping\n\n')
    }, 15_000)

    reply.raw.on('close', () => {
      if (!reply.raw.writableEnded) controller.abort()
    })

    const send = (event: InspectStreamEvent) => {
      if (!reply.raw.writableEnded) {
        writeInspectEvent((chunk) => reply.raw.write(chunk), event)
      }
    }

    try {
      const item = await service.inspect(
        {
          url: body.url,
          title: body.title,
          ...(body.summary !== undefined ? { summary: body.summary } : {}),
          ...(body.sourceName !== undefined ? { sourceName: body.sourceName } : {}),
          ...(body.forceRefresh !== undefined ? { forceRefresh: body.forceRefresh } : {})
        },
        {
          onProgress: (step, message) => send({ type: 'progress', step, message }),
          signal: controller.signal
        }
      )
      send({ type: 'done', item })
    } catch (error) {
      if (!controller.signal.aborted) {
        send({
          type: 'error',
          message: error instanceof Error ? error.message : '内容鉴定失败'
        })
      }
    } finally {
      clearInterval(heartbeat)
      if (!reply.raw.writableEnded) reply.raw.end()
    }
  })

  app.get('/inspect', async (request) => {
    const query = listQuerySchema.parse(request.query ?? {})
    return { items: service.list(query.limit ?? 50) }
  })

  app.get('/inspect/by-url', async (request) => {
    const query = byUrlQuerySchema.parse(request.query ?? {})
    return { item: service.getByUrl(query.url) }
  })

  app.delete('/inspect/:id', async (request) => {
    const { id } = request.params as { id: string }
    return { deleted: service.remove(id) }
  })
}
