import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import Fastify from 'fastify'
import { openDatabase, type Db } from '../src/infra/db/connection.js'
import { runMigrations } from '../src/infra/db/migrate.js'
import { ContentRepository } from '../src/infra/db/repositories/content-repository.js'
import { commentRoutes } from '../src/api/routes/comments.js'
import type { CommentService } from '../src/services/comments/service.js'
import type { JobRunner } from '../src/services/comments/job-runner.js'

let db: Db
let repo: ContentRepository

beforeEach(() => {
  db = openDatabase(':memory:')
  runMigrations(db)
  repo = new ContentRepository(db)
})

afterEach(() => {
  db.close()
})

describe('Round 6 ContentRepository & Comments route hardening', () => {
  it('preserves real title over placeholder re-collect titles and merges/trims raw_json safely', () => {
    const first = repo.upsertContent({
      platform: 'taobao',
      contentId: '708968644492',
      url: 'https://detail.tmall.com/item.htm?id=708968644492',
      title: '家用老式不锈钢挂锁防盗防水',
      author: '旗舰店',
      publishedAt: '2026-10-01T00:00:00.000Z',
      raw: { tags: ['防水', '防盗'], desc: '加厚锁梁', extraLarge: 'A'.repeat(210_000) }
    })

    const detail1 = repo.getRecordDetail(first.id)
    expect(detail1?.record.raw.tags).toEqual(['防水', '防盗'])
    expect(typeof detail1?.record.raw.desc).toBe('string')

    // Re-collect with placeholder title and empty raw -> must keep real title and previous raw
    const second = repo.upsertContent({
      platform: 'taobao',
      contentId: '708968644492',
      url: 'https://detail.tmall.com/item.htm?id=708968644492',
      title: '淘宝/天猫商品 708968644492',
      author: null,
      publishedAt: null,
      raw: {}
    })
    expect(second.title).toBe('家用老式不锈钢挂锁防盗防水')
    expect(second.author).toBe('旗舰店')
    expect(repo.getRecordDetail(second.id)?.record.raw.tags).toEqual(['防水', '防盗'])
  })

  it('escapes SQL LIKE %/_ wildcards, sorts NULL published_at last, and invalidates cached insights on new comments', () => {
    const stored = repo.upsertContent({
      platform: 'bilibili',
      contentId: 'BV16QJY6LESZ',
      url: 'https://www.bilibili.com/video/BV16QJY6LESZ',
      title: '100%硬核测试_第一期',
      author: 'UP主',
      publishedAt: null,
      raw: {}
    })

    repo.insertComments(stored.id, [
      {
        platformCommentId: 'c1',
        parentPlatformCommentId: null,
        text: '好评如潮 100% 真实',
        likeCount: 10,
        replyCount: 0,
        publishedAt: '2026-12-01T10:00:00.000Z',
        depth: 1,
        replies: []
      },
      {
        platformCommentId: 'c2',
        parentPlatformCommentId: null,
        text: '没有时间戳的评论（不应该排在时间排序首位）',
        likeCount: 999,
        replyCount: 0,
        publishedAt: null,
        depth: 1,
        replies: []
      },
      {
        platformCommentId: 'c3',
        parentPlatformCommentId: null,
        text: '普通满分评价',
        likeCount: 5,
        replyCount: 0,
        publishedAt: '2026-12-02T10:00:00.000Z',
        depth: 1,
        replies: []
      }
    ])

    // Write dummy cached insights, then insert new comment -> cache must invalidate
    repo.saveInsights(stored.id, {
      ok: true,
      source: {
        mode: 'content_id',
        platform: 'bilibili',
        title: stored.title,
        url: stored.url,
        author: stored.author,
        contentId: stored.id,
        productName: null,
        category: 'general',
        scene: 'discussion'
      },
      stats: { totalRaw: 3, effectiveCount: 3, collapsedWaterCount: 0, praiseCount: 1, complaintCount: 0, questionCount: 0, neutralCount: 2 },
      dimensions: [],
      topPraises: [],
      topComplaints: [],
      topQuestions: [],
      faqItems: [],
      topicIdeas: [],
      complianceReminders: [],
      warnings: [],
      markdownBrief: '',
      generatedAt: new Date().toISOString()
    })
    expect(repo.getRecordDetail(stored.id)?.insights).not.toBeNull()

    repo.insertComments(stored.id, [
      {
        platformCommentId: 'c4',
        parentPlatformCommentId: null,
        text: '新增一条下划线 _test 评论',
        likeCount: 1,
        replyCount: 0,
        publishedAt: '2026-12-03T10:00:00.000Z',
        depth: 1,
        replies: []
      }
    ])
    expect(repo.getRecordDetail(stored.id)?.insights).toBeNull()

    // Escaped LIKE query for literal '%' only matches comment containing '%'
    const pctMatches = repo.queryComments(stored.id, { q: '100%' })
    expect(pctMatches.comments.map((c) => c.platformCommentId)).toEqual(['c1'])
    expect(repo.listRecords({ q: '测试_第一' }).total).toBe(1)

    // sort='time' puts null publishedAt last even with highest likes
    const timeSorted = repo.queryComments(stored.id, { sort: 'time' })
    expect(timeSorted.comments.map((c) => c.platformCommentId)).toEqual(['c4', 'c3', 'c1', 'c2'])
  })

  it('clamps GET /comments?limit=-1 and listComments(-1) to at least 1', async () => {
    const stored = repo.upsertContent({
      platform: 'jd',
      contentId: '100232555859',
      url: 'https://item.jd.com/100232555859.html',
      title: '蓝月亮洗衣液',
      author: '京东自营',
      publishedAt: null,
      raw: {}
    })
    repo.insertComments(stored.id, [
      { platformCommentId: 'j1', parentPlatformCommentId: null, text: 'c1', likeCount: 2, replyCount: 0, publishedAt: null, depth: 1, replies: [] },
      { platformCommentId: 'j2', parentPlatformCommentId: null, text: 'c2', likeCount: 1, replyCount: 0, publishedAt: null, depth: 1, replies: [] }
    ])

    expect(repo.listComments(stored.id, -1)).toHaveLength(1)

    const app = Fastify()
    await app.register(commentRoutes, {
      comments: {} as CommentService,
      jobs: {} as JobRunner,
      contents: repo
    })
    const res = await app.inject({ method: 'GET', url: `/comments?contentId=${stored.id}&limit=-1` })
    expect(res.statusCode).toBe(200)
    const body = res.json() as { comments: unknown[] }
    expect(body.comments).toHaveLength(1)
    await app.close()
  })
})
