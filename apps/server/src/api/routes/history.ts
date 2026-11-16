import type { FastifyInstance } from 'fastify'
import { historyQuerySchema } from '@goodnews/contracts'
import type { EvaluationRepository } from '../../infra/db/repositories/evaluation-repository.js'

export async function historyRoutes(
  app: FastifyInstance,
  repo: EvaluationRepository
): Promise<void> {
  app.get('/history', async (request) => {
    const query = historyQuerySchema.parse(request.query)
    return repo.list(query)
  })

  app.get('/history/:id', async (request) => {
    const { id } = request.params as { id: string }
    const result = repo.getById(id)
    if (!result) {
      throw Object.assign(new Error('记录不存在'), { statusCode: 404 })
    }
    return result
  })
}
