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
    publishedAt: '2026-10-01T00:00:00.000Z',
    raw: {}
  }
  const stored = repo.upsertContent(content)
  contentId = stored.id
  repo.insertComments(stored.id, [
    {
      platformCommentId: '111',
      parentPlatformCommentId: null,
      text: '一级评论',
      likeCount: 5,
      replyCount: 1,
      publishedAt: '2026-10-02T00:00:00.000Z',
      depth: 1,
      replies: [
        {
          platformCommentId: '222',
          parentPlatformCommentId: '111',
          text: '楼中楼评论',
          likeCount: 1,
          replyCount: 0,
          publishedAt: null,
          depth: 2,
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
})
