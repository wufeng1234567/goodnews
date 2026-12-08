import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ExcelJS from 'exceljs'
import { openDatabase, type Db } from '../src/infra/db/connection.js'
import { runMigrations } from '../src/infra/db/migrate.js'
import { ContentRepository } from '../src/infra/db/repositories/content-repository.js'
import { writeExportFile } from '../src/services/export/writer.js'
import type { CollectedContent } from '../src/collectors/types.js'

let db: Db
let dir: string
let repo: ContentRepository
let contentId: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'goodnews-export-'))
  db = openDatabase(':memory:')
  runMigrations(db)
  repo = new ContentRepository(db)

  const content: CollectedContent = {
    platform: 'bilibili',
    contentId: 'BV1xx411c7mD',
    url: 'https://www.bilibili.com/video/BV1xx411c7mD',
    title: '测试视频标题',
    author: '测试作者',
    authorUid: '998877',
    publishedAt: '2026-10-01T00:00:00.000Z',
    raw: {}
  }
  const stored = repo.upsertContent(content)
  contentId = stored.id
  repo.insertComments(stored.id, [
    {
      platformCommentId: '111',
      parentPlatformCommentId: null,
      text: '一级评论，含"引号"',
      likeCount: 5,
      replyCount: 1,
      publishedAt: '2026-10-02T00:00:00.000Z',
      depth: 1,
      authorName: '张三',
      authorUid: 'u1001',
      authorUrl: 'https://space.bilibili.com/u1001',
      ipLocation: '上海',
      authorMeta: { level: 6, isUp: false },
      replies: [
        {
          platformCommentId: '222',
          parentPlatformCommentId: '111',
          text: '楼中楼评论',
          likeCount: 1,
          replyCount: 0,
          publishedAt: null,
          depth: 2,
          authorName: '李四',
          authorUid: 'u1002',
          ipLocation: '北京',
          replies: []
        }
      ]
    }
  ])
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('export writer', () => {
  it('writes markdown with source link and collected time', async () => {
    const filePath = join(dir, 'out.md')
    const content = repo.getContent(contentId)
    if (!content) throw new Error('missing content')
    await writeExportFile({
      format: 'md',
      filePath,
      content,
      comments: repo.listComments(contentId)
    })

    const body = readFileSync(filePath, 'utf8')
    expect(body).toContain('测试视频标题')
    expect(body).toContain('https://www.bilibili.com/video/BV1xx411c7mD')
    expect(body).toContain('采集时间')
    expect(body).toContain('一级评论')
    expect(body).toContain('楼中楼评论')
  })

  it('writes plain text', async () => {
    const filePath = join(dir, 'out.txt')
    const content = repo.getContent(contentId)
    if (!content) throw new Error('missing content')
    await writeExportFile({
      format: 'txt',
      filePath,
      content,
      comments: repo.listComments(contentId)
    })

    const body = readFileSync(filePath, 'utf8')
    expect(body).toContain('测试作者')
    expect(body).toContain('一级评论')
  })

  it('writes a non-empty xlsx file', async () => {
    const filePath = join(dir, 'out.xlsx')
    const content = repo.getContent(contentId)
    if (!content) throw new Error('missing content')
    await writeExportFile({
      format: 'xlsx',
      filePath,
      content,
      comments: repo.listComments(contentId)
    })

    expect(statSync(filePath).size).toBeGreaterThan(1000)
  })

  it('writes csv with UTF-8 BOM, author/UID/IP fields, and supports selective field export', async () => {
    const filePath = join(dir, 'out.csv')
    const content = repo.getContent(contentId)
    if (!content) throw new Error('missing content')
    await writeExportFile({
      format: 'csv',
      filePath,
      content,
      comments: repo.listComments(contentId),
      fields: ['authorName', 'authorUid', 'ipLocation', 'text', 'likeCount']
    })

    const body = readFileSync(filePath, 'utf8')
    expect(body.startsWith('\uFEFF')).toBe(true)
    expect(body).toContain('序号,评论者昵称,用户UID,IP属地,评论内容,点赞数')
    expect(body).toContain('张三,u1001,上海,"一级评论，含""引号""",5')
    expect(body).toContain('李四,u1002,北京,楼中楼评论,1')
    expect(body).not.toContain('用户主页')
  })

  it('writes structured json export preserving user fields and content metadata', async () => {
    const filePath = join(dir, 'out.json')
    const content = repo.getContent(contentId)
    if (!content) throw new Error('missing content')
    await writeExportFile({
      format: 'json',
      filePath,
      content,
      comments: repo.listComments(contentId),
      fields: ['authorName', 'authorUid', 'authorUrl', 'ipLocation', 'authorMeta', 'text']
    })

    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as {
      recordId: string
      content: { authorUid: string }
      total: number
      comments: Array<{
        authorName?: string
        authorUid?: string
        authorUrl?: string
        ipLocation?: string
        authorMeta?: { level?: number }
        text?: string
      }>
    }
    expect(parsed.recordId).toBe(contentId)
    expect(parsed.content.authorUid).toBe('998877')
    expect(parsed.total).toBe(2)
    expect(parsed.comments[0]).toMatchObject({
      authorName: '张三',
      authorUid: 'u1001',
      authorUrl: 'https://space.bilibili.com/u1001',
      ipLocation: '上海',
      authorMeta: { level: 6, isUp: false }
    })
  })

  it('sanitizes XLSX >32767 chars and control chars, prevents CSV formula injection, indents multiline MD/TXT, and records JSON filter', async () => {
    const content = repo.getContent(contentId)
    if (!content) throw new Error('missing content')
    const ctrl = String.fromCharCode(0, 7, 27)
    const longText = `${ctrl}=SUM(A1)\n第二行内容 ${'字'.repeat(33_000)}`
    repo.insertComments(contentId, [
      {
        platformCommentId: '333',
        parentPlatformCommentId: '111',
        text: `${ctrl}-1+1\n楼中楼第二行`,
        likeCount: 9,
        replyCount: 0,
        publishedAt: null,
        depth: 2,
        authorName: '@hacker',
        authorUid: 'u3003',
        replies: []
      },
      {
        platformCommentId: '444',
        parentPlatformCommentId: null,
        text: longText,
        likeCount: 12,
        replyCount: 0,
        publishedAt: '2026-10-03T00:00:00.000Z',
        depth: 1,
        authorName: '+admin',
        authorUid: 'u4004',
        replies: []
      }
    ])

    const all = repo.listComments(contentId)

    // 1) XLSX > 32767 + control chars
    const xlsxPath = join(dir, 'safe.xlsx')
    await writeExportFile({ format: 'xlsx', filePath: xlsxPath, content, comments: all })
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.readFile(xlsxPath)
    const sheet = wb.getWorksheet('评论')
    expect(sheet).toBeDefined()
    const texts = sheet!.getRows(2, all.length)?.map((r) => String(r.getCell(7).value ?? '')) ?? []
    expect(texts.some((t) => t.length === 32_767 && t.endsWith('…'))).toBe(true)
    expect(texts.every((t) => !t.includes(String.fromCharCode(0)) && !t.includes(String.fromCharCode(27)))).toBe(true)

    // 2) CSV formula injection defense
    const csvPath = join(dir, 'safe.csv')
    await writeExportFile({ format: 'csv', filePath: csvPath, content, comments: all })
    const csvBody = readFileSync(csvPath, 'utf8')
    expect(csvBody).toContain("'+admin")
    expect(csvBody).toContain("'@hacker")
    expect(csvBody).toContain("'=SUM(A1)")
    expect(csvBody).toContain("'-1+1")

    // 3) MD multiline indentation under nested tree
    const mdPath = join(dir, 'safe.md')
    await writeExportFile({ format: 'md', filePath: mdPath, content, comments: all })
    const mdBody = readFileSync(mdPath, 'utf8')
    expect(mdBody).toContain('    楼中楼第二行')

    // 4) JSON includes filter when specified
    const jsonPath = join(dir, 'filtered.json')
    await writeExportFile({
      format: 'json',
      filePath: jsonPath,
      content,
      comments: all,
      filter: { level: 'parent', sort: 'likes', q: '测试' }
    })
    const parsedJson = JSON.parse(readFileSync(jsonPath, 'utf8')) as {
      filter?: { level?: string; sort?: string; q?: string }
    }
    expect(parsedJson.filter).toEqual({ level: 'parent', sort: 'likes', q: '测试' })
  })
})
