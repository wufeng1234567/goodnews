import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { HotService } from '../../services/hot/service.js'
import type { Db } from '../../infra/db/connection.js'

const hotSchema = z.object({
  keyword: z.string().min(1).max(100),
  limit: z.number().int().min(1).max(50).default(20)
})

export async function hotRoutes(app: FastifyInstance, service: HotService, db: Db): Promise<void> {
  app.post('/hot', async (request) => {
    const input = hotSchema.parse(request.body)
    return service.fetch(input.keyword, input.limit)
  })

  app.get('/hot/history', async (request) => {
    const { keyword, limit } = request.query as { keyword?: string; limit?: string }
    const parsedLimit = limit ? Math.min(Number(limit) || 20, 100) : 20
    const rows = keyword
      ? db
          .prepare('SELECT * FROM hot_items WHERE keyword = ? ORDER BY fetched_at DESC LIMIT ?')
          .all(keyword, parsedLimit)
      : db.prepare('SELECT * FROM hot_items ORDER BY fetched_at DESC LIMIT ?').all(parsedLimit)
    return { items: rows }
  })
}
