import { createReadStream, existsSync } from 'node:fs'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { exportFieldSchema, exportFilterSchema, exportFormatSchema } from '@goodnews/contracts'
import type { ExportService } from '../../services/export/service.js'

const createSchema = z.object({
  targetType: z.literal('content'),
  targetId: z.string().min(1),
  format: exportFormatSchema,
  fields: z.array(exportFieldSchema).max(20).optional(),
  filter: exportFilterSchema.optional()
})

const MIME: Record<string, string> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv; charset=utf-8',
  json: 'application/json; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  txt: 'text/plain; charset=utf-8'
}

export async function exportRoutes(app: FastifyInstance, service: ExportService): Promise<void> {
  app.post('/exports', async (request, reply) => {
    const input = createSchema.parse(request.body)
    const id = service.create({
      targetType: input.targetType,
      targetId: input.targetId,
      format: input.format,
      ...(input.fields ? { fields: input.fields } : {}),
      ...(input.filter ? { filter: input.filter } : {})
    })
    return reply.code(202).send({ id, status: 'queued' })
  })

  app.get('/exports/:id', async (request) => {
    const { id } = request.params as { id: string }
    const view = service.get(id)
    if (!view) throw Object.assign(new Error('导出任务不存在'), { statusCode: 404 })
    return view
  })

  app.get('/exports/:id/download', async (request, reply) => {
    const { id } = request.params as { id: string }
    const view = service.get(id)
    if (!view) throw Object.assign(new Error('导出任务不存在'), { statusCode: 404 })
    if (view.status !== 'completed') {
      throw Object.assign(new Error('导出尚未完成'), { statusCode: 409 })
    }

    const filePath = service.filePathOf(id)
    if (!filePath || !existsSync(filePath)) {
      throw Object.assign(new Error('导出文件不存在'), { statusCode: 404 })
    }

    reply.header('content-disposition', `attachment; filename="goodnews-${id}.${view.format}"`)
    reply.type(MIME[view.format] ?? 'application/octet-stream')
    return reply.send(createReadStream(filePath))
  })
}
