import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { buildApp } from '../src/app.js'
import { diagnosisCreateSchema } from '../src/api/routes/diagnoses.js'
import type { Env } from '../src/config/env.js'
import { openDatabase, type Db } from '../src/infra/db/connection.js'
import { BookmarkService, inferBookmarkTag } from '../src/services/bookmarks/service.js'
import { SecretBox } from '../src/services/credentials/crypto.js'
import { normalizeStage } from '../src/services/diagnosis/pipeline/normalize.js'
import type { DiagnosisContext, StageDeps } from '../src/services/diagnosis/pipeline/types.js'

let db: Db
let app: FastifyInstance
let dataDir: string

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'goodnews-bookmarks-'))
  db = openDatabase(':memory:')
  const env: Env = {
    NODE_ENV: 'test',
    PORT: 3000,
    LOG_LEVEL: 'silent',
    DATA_DIR: dataDir,
    LLM_PROVIDER: 'openai-compatible',
    OPENAI_BASE_URL: '',
    OPENAI_API_KEY: '',
    OPENAI_MODEL: 'deepseek-flash'
  }
  app = buildApp(env, { db, secretBox: new SecretBox(dataDir) })
})

afterEach(async () => {
  await app.close()
  db.close()
  rmSync(dataDir, { recursive: true, force: true })
})

describe('BookmarkService and /api/v1/bookmarks', () => {
  it('infers bookmark tags and deduplicates URLs with UTM parameters', () => {
    expect(inferBookmarkTag('Gemini Pro 学生认证免费一年')).toBe('羊毛')
    expect(inferBookmarkTag('警惕这个账号封号风控坑')).toBe('避坑')
    expect(inferBookmarkTag('github.com/org/awesome-mcp 工具')).toBe('工具')
    expect(inferBookmarkTag('Claude Code 本地部署教程指南')).toBe('教程')
    expect(inferBookmarkTag('普通AI行业新闻')).toBe('其他')

    const service = new BookmarkService(db)
    const first = service.upsert({
      url: 'https://example.com/deals/gemini?utm_source=x&utm_medium=social',
      title: 'Gemini Pro 学生优惠',
      sourceName: '全网搜',
      sourceType: 'search'
    })
    const second = service.upsert({
      url: 'https://example.com/deals/gemini',
      title: 'Gemini Pro 学生优惠（更新版）',
      note: '实测可领'
    })

    expect(first.tag).toBe('羊毛')
    expect(second.id).toBe(first.id)
    expect(second.note).toBe('实测可领')
    expect(service.list()).toHaveLength(1)
  })

  it('supports POST, GET (tag/q), GET /urls, PATCH and DELETE routes', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/bookmarks',
      headers: { origin: 'http://127.0.0.1:3000' },
      payload: {
        url: 'https://github.com/example/open-mcp?utm_source=hn',
        title: 'Open MCP 开源工具箱',
        summary: '本地 Agent 接入工具',
        sourceName: 'GitHub',
        sourceType: 'search'
      }
    })
    expect(createRes.statusCode).toBe(200)
    const created = createRes.json()
    expect(created.tag).toBe('工具')

    const secondRes = await app.inject({
      method: 'POST',
      url: '/api/v1/bookmarks',
      headers: { origin: 'http://127.0.0.1:3000' },
      payload: {
        url: 'https://news.example.com/promo',
        title: 'API 免费额度活动',
        sourceType: 'hot'
      }
    })
    expect(secondRes.statusCode).toBe(200)

    const filteredTag = await app.inject({
      method: 'GET',
      url: '/api/v1/bookmarks?tag=' + encodeURIComponent('工具')
    })
    expect(filteredTag.statusCode).toBe(200)
    expect(filteredTag.json().items).toHaveLength(1)
    expect(filteredTag.json().items[0].id).toBe(created.id)

    const filteredQuery = await app.inject({
      method: 'GET',
      url: '/api/v1/bookmarks?q=' + encodeURIComponent('免费额度')
    })
    expect(filteredQuery.statusCode).toBe(200)
    expect(filteredQuery.json().items).toHaveLength(1)

    const urlsRes = await app.inject({ method: 'GET', url: '/api/v1/bookmarks/urls' })
    expect(urlsRes.statusCode).toBe(200)
    expect(urlsRes.json().urls).toHaveLength(2)

    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/bookmarks/${created.id}`,
      headers: { origin: 'http://127.0.0.1:3000' },
      payload: { tag: '教程', note: '值得长期复用' }
    })
    expect(patchRes.statusCode).toBe(200)
    expect(patchRes.json().tag).toBe('教程')
    expect(patchRes.json().note).toBe('值得长期复用')

    const missingPatch = await app.inject({
      method: 'PATCH',
      url: '/api/v1/bookmarks/nonexistent-id',
      headers: { origin: 'http://127.0.0.1:3000' },
      payload: { note: 'x' }
    })
    expect(missingPatch.statusCode).toBe(404)

    const delByUrlRes = await app.inject({
      method: 'DELETE',
      url: '/api/v1/bookmarks/by-url',
      headers: { origin: 'http://127.0.0.1:3000' },
      payload: { url: 'https://github.com/example/open-mcp' }
    })
    expect(delByUrlRes.statusCode).toBe(200)
    expect(delByUrlRes.json()).toEqual({ deleted: true })

    const delByIdRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/bookmarks/${secondRes.json().id}`,
      headers: { origin: 'http://127.0.0.1:3000' }
    })
    expect(delByIdRes.statusCode).toBe(200)
    expect(delByIdRes.json()).toEqual({ deleted: true })
  })
})

describe('diagnoses imageIds schema and normalizeStage OCR/vision', () => {
  it('validates imageIds and relative upload imageUrls on /api/v1/diagnoses', async () => {
    const emptyRes = await app.inject({
      method: 'POST',
      url: '/api/v1/diagnoses',
      headers: { origin: 'http://127.0.0.1:3000' },
      payload: { text: '   ' }
    })
    expect(emptyRes.statusCode).toBe(400)

    const badUrlRes = await app.inject({
      method: 'POST',
      url: '/api/v1/diagnoses',
      headers: { origin: 'http://127.0.0.1:3000' },
      payload: { text: '测试新闻', imageUrls: ['ftp://bad.example.com/a.png'] }
    })
    expect(badUrlRes.statusCode).toBe(400)

    const imageId = '11111111-1111-4111-8111-111111111111'
    const parsed = diagnosisCreateSchema.parse({
      text: '',
      imageIds: [imageId],
      imageUrls: [`/api/v1/uploads/${imageId}`]
    })
    expect(parsed.imageIds).toEqual([imageId])
    expect(parsed.imageUrls).toEqual([`/api/v1/uploads/${imageId}`])
  })

  it('extracts visual text via loadImageParts when vision model is available', async () => {
    const imageId = '22222222-2222-4222-8222-222222222222'
    const uploadsDir = join(dataDir, 'uploads')
    mkdirSync(uploadsDir, { recursive: true })
    const tinyPng = Buffer.from(
      '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c4944415408d763f8ffff3f0005fe02fea7d6d5040000000049454e44ae426082',
      'hex'
    )
    writeFileSync(join(uploadsDir, `${imageId}.png`), tinyPng)

    const completeMock = vi.fn(async () => '某公司宣布 2026 年 12 月开源新品模型')
    const deps = {
      dataDir,
      llm: {
        supportsVision: vi.fn(async () => true),
        complete: completeMock
      }
    } as unknown as StageDeps

    const ctx: DiagnosisContext = {
      raw: { text: '', imageIds: [imageId] },
      text: '',
      imageUrls: [],
      now: new Date('2026-12-05T10:00:00.000Z'),
      createdAt: '2026-12-05T10:00:00.000Z',
      detectors: [],
      trace: []
    }

    const result = await normalizeStage.run(ctx, deps)
    expect(result.status).toBe('ok')
    expect(result.warnings).toEqual([])
    expect(completeMock).toHaveBeenCalledTimes(1)
    expect(ctx.text).toContain('[附图识别]')
    expect(ctx.text).toContain('某公司宣布 2026 年 12 月开源新品模型')
  })
})
