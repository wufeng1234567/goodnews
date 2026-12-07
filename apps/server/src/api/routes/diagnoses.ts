import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { DiagnosisCard, DiagnosisReview } from '@goodnews/contracts'
import type { DiagnosisRepository } from '../../infra/db/repositories/diagnosis-repository.js'
import type { DiagnosisService } from '../../services/diagnosis/service.js'

const SSE_HEADERS = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-cache, no-transform',
  connection: 'keep-alive',
  'x-accel-buffering': 'no'
} as const

type DiagnosisStreamEvent =
  | { type: 'progress'; message: string }
  | { type: 'review'; review: DiagnosisReview }
  | { type: 'done'; card: DiagnosisCard }
  | { type: 'error'; message: string }

function writeDiagnosisEvent(write: (chunk: string) => void, event: DiagnosisStreamEvent): void {
  write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
}

const imageUrlOrPathSchema = z
  .string()
  .min(1)
  .max(2048)
  .refine(
    (value) => value.startsWith('/api/v1/uploads/') || /^https?:\/\//i.test(value),
    '仅支持 http(s) 图片链接或本地上传图片路径'
  )

export const diagnosisCreateSchema = z
  .object({
    text: z.string().max(20_000).default(''),
    imageUrls: z.array(imageUrlOrPathSchema).max(4).optional(),
    imageIds: z.array(z.string().uuid()).max(4).optional()
  })
  .refine(
    (value) =>
      value.text.trim().length > 0 ||
      (value.imageIds?.length ?? 0) > 0 ||
      (value.imageUrls?.length ?? 0) > 0,
    '请输入待核查文本或上传图片'
  )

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
  app.post('/diagnoses', async (request) =>
    service.diagnose(diagnosisCreateSchema.parse(request.body))
  )

  app.post('/diagnoses/stream', async (request, reply) => {
    const input = diagnosisCreateSchema.parse(request.body)
    const controller = new AbortController()

    reply.hijack()
    reply.raw.writeHead(200, SSE_HEADERS)
    const heartbeat = setInterval(() => {
      if (!reply.raw.writableEnded) reply.raw.write(': ping\n\n')
    }, 15_000)

    reply.raw.on('close', () => {
      if (!reply.raw.writableEnded) controller.abort()
    })

    const send = (event: DiagnosisStreamEvent) => {
      if (!reply.raw.writableEnded) {
        writeDiagnosisEvent((chunk) => reply.raw.write(chunk), event)
      }
    }

    try {
      const card = await service.diagnose(input, {
        onProgress: (message) => send({ type: 'progress', message }),
        onReview: (review) => send({ type: 'review', review }),
        signal: controller.signal
      })
      send({ type: 'done', card })
    } catch (error) {
      if (!controller.signal.aborted) {
        send({
          type: 'error',
          message: error instanceof Error ? error.message : '信息核查失败'
        })
      }
    } finally {
      clearInterval(heartbeat)
      if (!reply.raw.writableEnded) reply.raw.end()
    }
  })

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