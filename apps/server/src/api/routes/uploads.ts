import { randomUUID } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../../infra/db/connection.js'
import { parseDocument } from '../../services/documents/service.js'
import { recognizeImage } from '../../services/ocr/service.js'

const IMAGE_TYPES: Record<string, { ext: string }> = {
  'image/png': { ext: 'png' },
  'image/jpeg': { ext: 'jpg' },
  'image/webp': { ext: 'webp' },
  'image/gif': { ext: 'gif' }
}

const DOC_EXTS = new Set(['.pdf', '.docx', '.md', '.markdown', '.txt'])

const MAX_IMAGE_BYTES = 8 * 1024 * 1024
const MAX_DOC_BYTES = 20 * 1024 * 1024
const TEXT_PREVIEW_LIMIT = 12_000
const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export type UploadedFile = {
  id: string
  name: string
  mime: string
  size: number
  url: string
  kind: 'image' | 'document'
  createdAt: string
  text?: string
  /** 图片 OCR 识别出的文字；识别不出时为空。 */
  ocrText?: string
  docKind?: string
  images?: UploadedFile[]
}

export type UploadRouteOptions = {
  /** 测试环境默认关闭，避免依赖本机 PowerShell。 */
  enableOcr?: boolean
}

export async function uploadRoutes(
  app: FastifyInstance,
  dataDir: string,
  db: Db,
  options: UploadRouteOptions = {}
): Promise<void> {
  const enableOcr = options.enableOcr !== false
  const dir = join(dataDir, 'uploads')
  mkdirSync(dir, { recursive: true })

  function registerFile(
    sessionId: string | undefined,
    file: UploadedFile,
    source: string,
    description: string
  ): void {
    if (!sessionId) return

    db.prepare(
      `INSERT OR REPLACE INTO session_files
       (id, session_id, upload_id, kind, name, mime, size, url, doc_kind, description, source, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      randomUUID(),
      sessionId,
      file.id,
      file.kind,
      file.name,
      file.mime,
      file.size,
      file.url,
      file.docKind ?? null,
      description.slice(0, 500),
      source,
      file.createdAt
    )
  }

  function saveImage(buffer: Buffer, ext: string, mime: string, name: string): UploadedFile {
    const id = randomUUID()
    writeFileSync(join(dir, `${id}.${ext}`), buffer)
    return {
      id,
      name,
      mime,
      size: buffer.length,
      url: `/api/v1/uploads/${id}`,
      kind: 'image',
      createdAt: new Date().toISOString()
    }
  }

  app.post('/uploads', { bodyLimit: 30 * 1024 * 1024 }, async (request, reply) => {
    const body = request.body as {
      name?: unknown
      mime?: unknown
      data?: unknown
      sessionId?: unknown
    } | null
    const mime = typeof body?.mime === 'string' ? body.mime : ''
    const name = typeof body?.name === 'string' && body.name.trim() ? body.name.trim() : 'file'
    const ext = extname(name).toLowerCase()

    const raw = typeof body?.data === 'string' ? body.data : ''
    const buffer = Buffer.from(raw.replace(/^data:[^;]+;base64,/, ''), 'base64')
    if (buffer.length === 0) {
      return reply.code(400).send({ code: 'INVALID_UPLOAD', message: '文件数据为空' })
    }

    const sessionId =
      typeof body?.sessionId === 'string' && ID_PATTERN.test(body.sessionId)
        ? body.sessionId
        : undefined

    const imageType = IMAGE_TYPES[mime]
    if (imageType) {
      if (buffer.length > MAX_IMAGE_BYTES) {
        return reply.code(413).send({ code: 'PAYLOAD_TOO_LARGE', message: '图片不能超过 8MB' })
      }
      const image = saveImage(buffer, imageType.ext, mime, name.slice(0, 120))
      const ocrText = enableOcr
        ? await recognizeImage(join(dir, `${image.id}.${imageType.ext}`), { dataDir })
        : ''
      if (ocrText) image.ocrText = ocrText
      registerFile(
        sessionId,
        image,
        'upload',
        ocrText ? `图片文字：${ocrText.slice(0, 200)}` : `用户单独上传的图片：${image.name}`
      )
      return image
    }

    if (!DOC_EXTS.has(ext)) {
      return reply
        .code(400)
        .send({ code: 'INVALID_UPLOAD', message: '仅支持图片与 pdf / docx / md / txt' })
    }
    if (buffer.length > MAX_DOC_BYTES) {
      return reply.code(413).send({ code: 'PAYLOAD_TOO_LARGE', message: '文档不能超过 20MB' })
    }

    let parsed
    try {
      parsed = await parseDocument(buffer, name, mime)
    } catch (error) {
      return reply.code(400).send({
        code: 'INVALID_UPLOAD',
        message: error instanceof Error ? error.message : '文档解析失败'
      })
    }

    const id = randomUUID()
    writeFileSync(join(dir, `${id}${ext}`), buffer)

    const images = parsed.images.map((image, index) =>
      saveImage(image.data, IMAGE_TYPES[image.mime]?.ext ?? 'png', image.mime, `${name}-图${index + 1}`)
    )

    for (const image of images) {
      registerFile(sessionId, image, `document:${name}`, `来自文档《${name}》的内嵌图片`)
    }

    const uploaded: UploadedFile = {
      id,
      name: name.slice(0, 120),
      mime,
      size: buffer.length,
      url: `/api/v1/uploads/${id}`,
      kind: 'document',
      createdAt: new Date().toISOString(),
      docKind: parsed.kind,
      text: parsed.text.slice(0, TEXT_PREVIEW_LIMIT),
      images
    }

    registerFile(
      sessionId,
      uploaded,
      'upload',
      parsed.text ? parsed.text.slice(0, 200) : `用户上传的文档：${name}`
    )

    return uploaded
  })

  app.get('/uploads/:id', async (request, reply) => {
    const id = String((request.params as { id: string }).id)
    if (!ID_PATTERN.test(id)) {
      return reply.code(400).send({ code: 'INVALID_UPLOAD_ID', message: '非法文件 id' })
    }

    for (const [mime, info] of Object.entries(IMAGE_TYPES)) {
      const file = join(dir, `${id}.${info.ext}`)
      if (existsSync(file)) {
        reply.header('content-type', mime)
        reply.header('cache-control', 'public, max-age=31536000, immutable')
        return reply.send(createReadStream(file))
      }
    }

    for (const ext of DOC_EXTS) {
      const file = join(dir, `${id}${ext}`)
      if (existsSync(file)) {
        reply.header('content-type', 'application/octet-stream')
        reply.header('content-disposition', `attachment; filename="${id}${ext}"`)
        return reply.send(createReadStream(file))
      }
    }

    return reply.code(404).send({ code: 'NOT_FOUND', message: '文件不存在' })
  })

  app.post('/uploads/:id/ocr', async (request, reply) => {
    const id = String((request.params as { id: string }).id)
    if (!ID_PATTERN.test(id)) {
      return reply.code(400).send({ code: 'INVALID_UPLOAD_ID', message: '非法文件 id' })
    }
    if (!enableOcr) return { id, ocrText: '' }

    for (const info of Object.values(IMAGE_TYPES)) {
      const file = join(dir, `${id}.${info.ext}`)
      if (!existsSync(file)) continue

      const ocrText = await recognizeImage(file, { dataDir })
      if (ocrText) {
        db.prepare('UPDATE session_files SET description = ? WHERE upload_id = ?').run(
          `图片文字：${ocrText.slice(0, 200)}`,
          id
        )
      }
      return { id, ocrText }
    }

    return reply.code(404).send({ code: 'NOT_FOUND', message: '图片不存在' })
  })
}