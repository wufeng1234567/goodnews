import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
})
