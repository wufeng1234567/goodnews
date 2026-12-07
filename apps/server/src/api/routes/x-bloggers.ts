import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { XBloggerStreamEvent } from '@goodnews/contracts'
import type { XBloggerService } from '../../services/x-bloggers/service.js'

const SSE_HEADERS = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-cache, no-transform',
  connection: 'keep-alive',
  'x-accel-buffering': 'no'
} as const

function writeEvent(write: (chunk: string) => void, event: XBloggerStreamEvent): void {
  write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
}

const listBloggersQuerySchema = z.object({
  groupName: z.string().max(60).optional(),
  enabledOnly: z.coerce.boolean().optional()
})

const addBloggersSchema = z.object({
  rawText: z.string().max(15_000).optional(),
  items: z
    .array(
      z.object({
        handle: z.string().trim().min(1).max(60),
        displayName: z.string().trim().max(120).nullable().optional(),
        xUserId: z.string().trim().max(40).nullable().optional(),
        bio: z.string().trim().max(500).nullable().optional(),
        followersCount: z.number().int().min(0).nullable().optional(),
        avatarUrl: z.string().trim().max(500).nullable().optional(),
        sourceAccountId: z.string().trim().max(80).nullable().optional()
      })
    )
    .max(300)
    .optional(),
  groupName: z.string().trim().max(60).optional()
})

const patchBloggerSchema = z.object({
  displayName: z.string().trim().max(120).optional(),
  groupName: z.string().trim().max(60).optional(),
  enabled: z.boolean().optional(),
  pinned: z.boolean().optional()
})

const importPresetsSchema = z.object({
  handles: z.array(z.string().trim().min(1).max(60)).max(100).optional()
})

const syncFollowingSchema = z.object({
  accountId: z.string().trim().max(80).optional()
})

const postsQuerySchema = z.object({
  mode: z.enum(['tracked', 'following']).optional(),
  timeRange: z.enum(['24h', '7d', '30d', '90d']).optional(),
  handle: z.string().max(60).optional(),
  groupName: z.string().max(60).optional(),
  accountId: z.string().max(80).optional(),
  postType: z.enum(['all', 'original_quote', 'retweet', 'reply']).optional(),
  q: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional()
})

const captureBodySchema = z.object({
  mode: z.enum(['tracked', 'following']).optional(),
  timeRange: z.enum(['24h', '7d', '30d', '90d']).optional(),
  digestPreset: z.enum(['auto', 'deals', 'releases', 'pitfalls']).optional(),
  customPrompt: z.string().trim().max(240).optional(),
  accountId: z.string().max(80).optional(),
  groupName: z.string().max(60).optional(),
  handles: z.array(z.string().max(60)).max(50).optional(),
  includeRetweets: z.boolean().optional(),
  includeReplies: z.boolean().optional(),
  useLlm: z.boolean().optional()
})

const summarizeBodySchema = z.object({
  mode: z.enum(['tracked', 'following']).optional(),
  timeRange: z.enum(['24h', '7d', '30d', '90d']).optional(),
  digestPreset: z.enum(['auto', 'deals', 'releases', 'pitfalls']).optional(),
  customPrompt: z.string().trim().max(240).optional(),
  accountId: z.string().max(80).optional(),
  groupName: z.string().max(60).optional(),
  handle: z.string().max(60).optional()
})

const digestQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(30).optional()
})

export async function xBloggerRoutes(
  app: FastifyInstance,
  service: XBloggerService
): Promise<void> {
  app.get('/x/bloggers', async (request) => {
    const q = listBloggersQuerySchema.parse(request.query ?? {})
    return service.listBloggers({
      ...(q.groupName ? { groupName: q.groupName } : {}),
      ...(q.enabledOnly !== undefined ? { enabledOnly: q.enabledOnly } : {})
    })
  })

  app.post('/x/bloggers', async (request) => {
    const body = addBloggersSchema.parse(request.body ?? {})
    return service.addBloggers({
      ...(body.rawText !== undefined ? { rawText: body.rawText } : {}),
      ...(body.items ? { items: body.items } : {}),
      ...(body.groupName !== undefined ? { groupName: body.groupName } : {})
    })
  })

  app.get('/x/bloggers/presets', async () => {
    return { items: service.listCuratedPresets() }
  })

  app.post('/x/bloggers/presets/import', async (request) => {
    const body = importPresetsSchema.parse(request.body ?? {})
    return service.importCuratedPresets(body.handles)
  })

  app.patch('/x/bloggers/:id', async (request) => {
    const { id } = request.params as { id: string }
    const body = patchBloggerSchema.parse(request.body ?? {})
    return service.updateBlogger(id, {
      ...(body.displayName !== undefined ? { displayName: body.displayName } : {}),
      ...(body.groupName !== undefined ? { groupName: body.groupName } : {}),
      ...(body.enabled !== undefined ? { enabled: body.enabled } : {}),
      ...(body.pinned !== undefined ? { pinned: body.pinned } : {})
    })
  })

  app.delete('/x/bloggers/:id', async (request) => {
    const { id } = request.params as { id: string }
    return { id, removed: service.removeBlogger(id) }
  })

  app.post('/x/bloggers/sync-following', async (request) => {
    const body = syncFollowingSchema.parse(request.body ?? {})
    return service.syncFollowing(body.accountId)
  })

  app.get('/x/bloggers/posts', async (request) => {
    const q = postsQuerySchema.parse(request.query ?? {})
    const items = service.listPosts({
      ...(q.mode ? { mode: q.mode } : {}),
      ...(q.timeRange ? { timeRange: q.timeRange } : {}),
      ...(q.handle ? { handle: q.handle } : {}),
      ...(q.groupName ? { groupName: q.groupName } : {}),
      ...(q.accountId ? { accountId: q.accountId } : {}),
      ...(q.postType ? { postType: q.postType } : {}),
      ...(q.q ? { q: q.q } : {}),
      ...(q.limit !== undefined ? { limit: q.limit } : {})
    })
    return { items }
  })

  app.post('/x/bloggers/capture/stream', async (request, reply) => {
    const body = captureBodySchema.parse(request.body ?? {})
    const controller = new AbortController()

    reply.hijack()
    reply.raw.writeHead(200, SSE_HEADERS)
    const heartbeat = setInterval(() => {
      if (!reply.raw.writableEnded) reply.raw.write(': ping\n\n')
    }, 15_000)

    reply.raw.on('close', () => {
      if (!reply.raw.writableEnded) controller.abort()
    })

    const send = (event: XBloggerStreamEvent) => {
      if (!reply.raw.writableEnded) {
        writeEvent((chunk) => reply.raw.write(chunk), event)
      }
    }

    try {
      await service.capture(
        {
          ...(body.mode ? { mode: body.mode } : {}),
          ...(body.timeRange ? { timeRange: body.timeRange } : {}),
          ...(body.digestPreset ? { digestPreset: body.digestPreset } : {}),
          ...(body.customPrompt ? { customPrompt: body.customPrompt } : {}),
          ...(body.accountId ? { accountId: body.accountId } : {}),
          ...(body.groupName ? { groupName: body.groupName } : {}),
          ...(body.handles ? { handles: body.handles } : {}),
          ...(body.includeRetweets !== undefined ? { includeRetweets: body.includeRetweets } : {}),
          ...(body.includeReplies !== undefined ? { includeReplies: body.includeReplies } : {}),
          ...(body.useLlm !== undefined ? { useLlm: body.useLlm } : {}),
          signal: controller.signal
        },
        send
      )
    } catch (error) {
      if (!controller.signal.aborted) {
        send({
          type: 'error',
          message: error instanceof Error ? error.message : '关注博主抓取失败'
        })
      }
    } finally {
      clearInterval(heartbeat)
      if (!reply.raw.writableEnded) reply.raw.end()
    }
  })

  app.post('/x/bloggers/summarize', async (request) => {
    const body = summarizeBodySchema.parse(request.body ?? {})
    return service.summarizeStored({
      ...(body.mode ? { mode: body.mode } : {}),
      ...(body.timeRange ? { timeRange: body.timeRange } : {}),
      ...(body.digestPreset ? { digestPreset: body.digestPreset } : {}),
      ...(body.customPrompt ? { customPrompt: body.customPrompt } : {}),
      ...(body.accountId ? { accountId: body.accountId } : {}),
      ...(body.groupName ? { groupName: body.groupName } : {}),
      ...(body.handle ? { handle: body.handle } : {})
    })
  })

  app.get('/x/bloggers/digests', async (request) => {
    const q = digestQuerySchema.parse(request.query ?? {})
    return service.listDigests(q.limit ?? 15)
  })

  app.get('/x/bloggers/digests/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    const digest = service.getDigest(id)
    if (!digest) {
      return reply.code(404).send({
        error: { code: 'NOT_FOUND', message: '未找到该汇总记录' }
      })
    }
    return digest
  })

  app.delete('/x/bloggers/digests/:id', async (request) => {
    const { id } = request.params as { id: string }
    return { id, deleted: service.deleteDigest(id) }
  })
}
