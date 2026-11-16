import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { DiagnosisRepository } from '../../infra/db/repositories/diagnosis-repository.js'
import type { DiagnosisService } from '../../services/diagnosis/service.js'

const createSchema = z.object({
  text: z.string().min(1).max(20_000),
  imageUrls: z.array(z.string().url()).max(4).optional()
})

const feedbackSchema = z.object({
  tag: z.enum([
    'context_omission',
    'stale_content',
    'ai_generated',
    'misleading_image',
    'speech_attribution',
    'unverified',
    'no_issue_found'
  ]),
  verdict: z.enum(['confirmed', 'false_positive']),
  note: z.string().max(500).optional(),
  pointId: z.string().uuid().optional()
})

export async function diagnosisRoutes(
  app: FastifyInstance,
  service: DiagnosisService,
  repo: DiagnosisRepository
): Promise<void> {
  app.post('/diagnoses', async (request) => service.diagnose(createSchema.parse(request.body)))

  app.get('/diagnoses', async () => ({ items: repo.list(20) }))

  app.get('/diagnoses/:id', async (request) => {
    const { id } = request.params as { id: string }
    const card = repo.get(id)
    if (!card) {
      throw Object.assign(new Error('诊断记录不存在'), { statusCode: 404 })
    }
    return card
  })

  app.post('/diagnoses/:id/feedback', async (request) => {
    const { id } = request.params as { id: string }
    if (!repo.get(id)) {
      throw Object.assign(new Error('诊断记录不存在'), { statusCode: 404 })
    }
    const input = feedbackSchema.parse(request.body)
    repo.addFeedback({
      diagnosisId: id,
      tag: input.tag,
      verdict: input.verdict,
      ...(input.note ? { note: input.note } : {}),
      ...(input.pointId ? { pointId: input.pointId } : {}),
      createdAt: new Date().toISOString()
    })
    return { id, saved: true }
  })
}