import type { FastifyInstance } from 'fastify'
import { evaluationInputSchema } from '@goodnews/contracts'
import type { EvaluationRepository } from '../../infra/db/repositories/evaluation-repository.js'
import { evaluate } from '../../services/evaluation/engine.js'

export async function evaluationRoutes(
  app: FastifyInstance,
  repo: EvaluationRepository
): Promise<void> {
  app.post('/evaluations', async (request, reply) => {
    const input = evaluationInputSchema.parse(request.body)
    const result = evaluate(input)
    repo.save(result)
    return reply.code(201).send(result)
  })

  app.get('/evaluations/:id', async (request) => {
    const { id } = request.params as { id: string }
    const result = repo.getById(id)
    if (!result) {
      throw Object.assign(new Error('评价不存在'), { statusCode: 404 })
    }
    return result
  })
}
