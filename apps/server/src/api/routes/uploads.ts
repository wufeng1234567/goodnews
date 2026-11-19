import { randomUUID } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'

const ALLOWED: Record<string, { ext: string }> = {
  'image/png': { ext: 'png' },
  'image/jpeg': { ext: 'jpg' },
  'image/webp': { ext: 'webp' },
  'image/gif': { ext: 'gif' }
}

const MAX_BYTES = 8 * 1024 * 1024
const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export type UploadedFile = {
  id: string
  name: string
  mime: string
  size: number
  url: string
  createdAt: string
}

export async function uploadRoutes(app: FastifyInstance, dataDir: string): Promise<void> {
  const dir = join(dataDir, 'uploads')
  mkdirSync(dir, { recursive: true })

  app.post('/uploads', { bodyLimit: 12 * 1024 * 1024 }, async (request, reply) => {
    const body = request.body as { name?: unknown; mime?: unknown; data?: unknown } | null
    const mime = typeof body?.mime === 'string' ? body.mime : ''
    const allowed = ALLOWED[mime]
    if (!allowed) {
      return reply.code(400).send({ code: 'INVALID_UPLOAD', message: '仅支持 PNG / JPEG / WebP / GIF 图片' })
    }

    const raw = typeof body?.data === 'string' ? body.data : ''
    const base64 = raw.replace(/^data:[^;]+;base64,/, '')
    const buffer = Buffer.from(base64, 'base64')

    if (buffer.length === 0) {
      return reply.code(400).send({ code: 'INVALID_UPLOAD', message: '图片数据为空' })
    }
    if (buffer.length > MAX_BYTES) {
      return reply.code(413).send({ code: 'PAYLOAD_TOO_LARGE', message: '图片不能超过 8MB' })
    }

    const id = randomUUID()
    writeFileSync(join(dir, `${id}.${allowed.ext}`), buffer)

    const name =
      typeof body?.name === 'string' && body.name.trim()
        ? body.name.trim().slice(0, 120)
        : `image.${allowed.ext}`

    const uploaded: UploadedFile = {
      id,
      name,
      mime,
      size: buffer.length,
      url: `/api/v1/uploads/${id}`,
      createdAt: new Date().toISOString()
    }

    return uploaded
  })

  app.get('/uploads/:id', async (request, reply) => {
    const id = String((request.params as { id: string }).id)
    if (!ID_PATTERN.test(id)) {
      return reply.code(400).send({ code: 'INVALID_UPLOAD_ID', message: '非法文件 id' })
    }

    for (const [mime, info] of Object.entries(ALLOWED)) {
      const file = join(dir, `${id}.${info.ext}`)
      if (existsSync(file)) {
        reply.header('content-type', mime)
        reply.header('cache-control', 'public, max-age=31536000, immutable')
        return reply.send(createReadStream(file))
      }
    }

    return reply.code(404).send({ code: 'NOT_FOUND', message: '文件不存在' })
  })
}