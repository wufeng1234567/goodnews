import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { BookmarkService } from '../../services/bookmarks/service.js'

const tagSchema = z.enum(['羊毛', '工具', '教程', '避坑', '其他'])
const sourceTypeSchema = z.enum(['search', 'hot', 'blogger', 'domestic', 'monitor', 'manual'])

const createSchema = z.object({
  url: z.string().trim().min(1).max(2000),
  title: z.string().trim().min(1).max(300),
  summary: z.string().max(1000).optional(),
  sourceName: z.string().max(100).optional(),
  sourceType: sourceTypeSchema.optional(),
  tag: tagSchema.optional(),
  note: z.string().max(500).optional()
})

const patchSchema = z.object({
  tag: tagSchema.optional(),
  note: z.string().max(500).optional()
})

const listQuerySchema = z.object({
  tag: z.string().optional(),
  q: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(300).optional()
})

const removeByUrlSchema = z.object({
  url: z.string().trim().min(1).max(2000)
})

export async function bookmarkRoutes(
  app: FastifyInstance,
  service: BookmarkService
): Promise<void> {
  app.get('/bookmarks', async (request) => {
    const query = listQuerySchema.parse(request.query ?? {})
    return {
      items: service.list({
        ...(query.tag ? { tag: query.tag } : {}),
        ...(query.q ? { q: query.q } : {}),
        ...(query.limit !== undefined ? { limit: query.limit } : {})
      })
    }
  })

  app.get('/bookmarks/urls', async () => ({
    urls: service.listUrls()
  }))

  app.post('/bookmarks', async (request) => {
    const body = createSchema.parse(request.body ?? {})
    return service.upsert({
      url: body.url,
      title: body.title,
      ...(body.summary !== undefined ? { summary: body.summary } : {}),
      ...(body.sourceName !== undefined ? { sourceName: body.sourceName } : {}),
      ...(body.sourceType !== undefined ? { sourceType: body.sourceType } : {}),
      ...(body.tag !== undefined ? { tag: body.tag } : {}),
      ...(body.note !== undefined ? { note: body.note } : {})
    })
  })

  app.patch('/bookmarks/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    const body = patchSchema.parse(request.body ?? {})
    const updated = service.update(id, {
      ...(body.tag !== undefined ? { tag: body.tag } : {}),
      ...(body.note !== undefined ? { note: body.note } : {})
    })
    if (!updated) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: '收藏条目不存在' } })
    }
    return updated
  })

  app.delete('/bookmarks/:id', async (request) => {
    const { id } = request.params as { id: string }
    return { deleted: service.remove(id) }
  })

  app.delete('/bookmarks/by-url', async (request) => {
    const body = removeByUrlSchema.parse(request.body ?? {})
    return { deleted: service.removeByUrl(body.url) }
  })
}
