import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import type { CommentInsightsResult } from '@goodnews/contracts'
import { buildApp } from '../src/app.js'
import type { Env } from '../src/config/env.js'
import { openDatabase, type Db } from '../src/infra/db/connection.js'
import { runMigrations } from '../src/infra/db/migrate.js'
import { ContentRepository } from '../src/infra/db/repositories/content-repository.js'
import { SecretBox } from '../src/services/credentials/crypto.js'
import {
  analyzeCommentInsights,
  parsePastedReviewsText
} from '../src/services/comments/insights.js'
import type { CommentService, FetchPreviewResult } from '../src/services/comments/service.js'

function createMockCommentService(fetchResult?: FetchPreviewResult): CommentService {
  return {
    fetchPreview: vi.fn(async () => {
      if (!fetchResult) throw new Error('unexpected fetchPreview call')
      return fetchResult
    })
  } as unknown as CommentService
}

describe('parsePastedReviewsText', () => {
  it('cleans Taobao/JD chrome metadata, default placeholders, follow-up prefixes, and duplicates', () => {
    const raw = `
a***1
2026-10-12
颜色分类：2kg装*2瓶【樱花清香】
净含量：4kg
味道很清香，洗完留香很久，低泡易漂洗不假滑！
有用(18)
回复(2)
举报
追评：用了一周发现袖口油渍洗不太掉，去污一般。
展开更多
收起

j***8
2026-10-11 14:22:10
规格：标准装 1L
此用户没有填写评价
系统默认好评
默认好评
暂无评价
买家印象

t***3
用户追评：瓶口密封太差，快递收到漏液了半瓶，差评退货！
有用(9) 举报
味道很清香，洗完留香很久，低泡易漂洗不假滑！
`
    const parsed = parsePastedReviewsText(raw)
    expect(parsed).toHaveLength(3)
    expect(parsed[0]).toMatchObject({
      author: 'a***1',
      text: '味道很清香，洗完留香很久，低泡易漂洗不假滑！',
      likeCount: 18,
      replyCount: 2,
      isReply: false
    })
    expect(parsed[1]?.text).toBe('用了一周发现袖口油渍洗不太掉，去污一般。')
    expect(parsed[2]).toMatchObject({
      author: 't***3',
      text: '瓶口密封太差，快递收到漏液了半瓶，差评退货！',
      likeCount: 9
    })
  })
})

describe('analyzeCommentInsights', () => {
  const cleanups: Array<() => void | Promise<void>> = []

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.()
    }
  })

  it('analyzes pasted daily-care Taobao/JD reviews with water folding, mixed-sentiment complaint priority, FAQs, topics, and compliance', async () => {
    const db = openDatabase(':memory:')
    runMigrations(db)
    cleanups.push(() => {
      db.close()
    })
    const contents = new ContentRepository(db)

    const rawText = `
a***1
2026-10-12
颜色分类：帕尼日化樱花洗衣液 2kg*2
味道很香但是去油污一般，领口汗渍洗不太掉，希望改进去渍力。
有用(24)

b***2
2026-10-11
便宜大碗性价比超高，洗完清香不刺鼻，低泡易漂洗不假滑，温和不伤手，无限回购！
有用(35)

c***3
追评：宣传说144小时留香和99.9%除菌，实际洗完有点假滑冲不干净，感觉味道太浓了。
有用(19)

d***4
请问这款孕妇和敏感肌能用吗？手洗伤手吗？
回复(4)

e***5
真丝睡衣和羊毛衫能洗吗？会不会发硬缩水？
有用(7)

f***6
号称全网第一最好用，结果瓶口漏液洒了一箱，直接退货！
有用(15)

666
好评
物流很快
收到了
不错
挺好的
蹲
mark
此用户没有填写评价
`
    const result = await analyzeCommentInsights(
      {
        rawText,
        sourcePlatform: 'taobao',
        productName: '帕尼缇娜香氛洗衣液',
        category: 'auto'
      },
      { comments: createMockCommentService(), contents }
    )

    expect(result.ok).toBe(true)
    expect(result.source).toMatchObject({
      mode: 'pasted_text',
      platform: 'taobao',
      productName: '帕尼缇娜香氛洗衣液',
      category: 'daily_care'
    })
    expect(result.stats.collapsedWaterCount).toBe(8)
    expect(result.stats.effectiveCount).toBe(6)
    expect(result.stats.complaintCount).toBe(3)
    expect(result.stats.praiseCount).toBe(1)
    expect(result.stats.questionCount).toBe(2)

    // Mixed praise + complaint must be classified as complaint to surface hidden pain
    expect(result.topComplaints.some((c) => c.text.includes('很香但是去油污一般'))).toBe(true)
    // Negated complaints ("不刺鼻 / 不假滑 / 不伤手") must remain praise
    expect(result.topPraises.some((c) => c.text.includes('温和不伤手'))).toBe(true)
    expect(result.topQuestions).toHaveLength(2)

    const dimKeys = result.dimensions.map((d) => d.key)
    expect(dimKeys).toContain('fragrance')
    expect(dimKeys).toContain('cleaning')
    expect(dimKeys).toContain('rinse_feel')
    expect(dimKeys).toContain('gentle_safety')
    expect(dimKeys).toContain('packaging_delivery')

    expect(result.faqItems.length).toBeGreaterThanOrEqual(2)
    expect(result.faqItems.some((f) => f.question.includes('孕妇'))).toBe(true)
    expect(result.faqItems.some((f) => f.question.includes('真丝'))).toBe(true)

    expect(result.topicIdeas.length).toBeGreaterThanOrEqual(3)
    expect(result.topicIdeas.length).toBeLessThanOrEqual(5)
    expect(result.complianceReminders.some((r) => r.includes('144小时') || r.includes('实验室'))).toBe(
      true
    )
    expect(result.complianceReminders.some((r) => r.includes('极限词'))).toBe(true)
    expect(result.complianceReminders.some((r) => r.includes('真丝'))).toBe(true)

    expect(result.markdownBrief).toMatch(/^---\ntitle: "/)
    expect(result.markdownBrief).toContain('## 2. 消费维度聚类')
    expect(result.markdownBrief).toContain('## 5. 自媒体宣推选题钩子')
    expect(result.markdownBrief).toContain('## 7. 广告法与平台合规提醒')
  })

  it('reads locally collected Bilibili/Douyin contentId including nested replies', async () => {
    const db = openDatabase(':memory:')
    runMigrations(db)
    cleanups.push(() => {
      db.close()
    })
    const contents = new ContentRepository(db)

    const stored = contents.upsertContent({
      platform: 'douyin',
      contentId: '741234567890',
      url: 'https://www.douyin.com/video/741234567890',
      title: '实测帕尼日化低泡浓缩洗衣液到底值不值',
      author: '日化成分党阿飞',
      publishedAt: '2026-10-10T08:00:00.000Z',
      raw: {}
    })

    contents.insertComments(stored.id, [
      {
        platformCommentId: 'c1',
        parentPlatformCommentId: null,
        text: '低泡易漂洗确实好冲洗，洗完衣服很柔顺清香，回购第二桶了',
        likeCount: 120,
        replyCount: 2,
        publishedAt: null,
        depth: 0,
        replies: [
          {
            platformCommentId: 'c1-r1',
            parentPlatformCommentId: 'c1',
            text: '请问哪里买最划算？会不会买到假货？',
            likeCount: 18,
            replyCount: 0,
            publishedAt: null,
            depth: 1,
            replies: []
          }
        ]
      },
      {
        platformCommentId: 'c2',
        parentPlatformCommentId: null,
        text: '实测油渍洗不干净，而且瓶身收到有点漏液，避雷了',
        likeCount: 85,
        replyCount: 5,
        publishedAt: null,
        depth: 0,
        replies: []
      },
      {
        platformCommentId: 'c3',
        parentPlatformCommentId: null,
        text: '插眼',
        likeCount: 1,
        replyCount: 0,
        publishedAt: null,
        depth: 0,
        replies: []
      }
    ])

    const result = await analyzeCommentInsights(
      { contentId: stored.id },
      { comments: createMockCommentService(), contents }
    )

    expect(result.source).toMatchObject({
      mode: 'content_id',
      platform: 'douyin',
      contentId: stored.id,
      author: '日化成分党阿飞',
      category: 'daily_care'
    })
    expect(result.stats).toMatchObject({
      totalRaw: 4,
      effectiveCount: 3,
      collapsedWaterCount: 1,
      praiseCount: 1,
      complaintCount: 1,
      questionCount: 1
    })
    expect(result.topQuestions[0]?.isReply).toBe(true)
    expect(result.topPraises[0]?.likeCount).toBe(120)
  })

  it('auto-switches to general dimensions for non-daily-care products and supports url collection mode', async () => {
    const db = openDatabase(':memory:')
    runMigrations(db)
    cleanups.push(() => {
      db.close()
    })
    const contents = new ContentRepository(db)

    const mockService = createMockCommentService({
      content: {
        platform: 'bilibili',
        contentId: 'BV1xx411c7mD',
        url: 'https://www.bilibili.com/video/BV1xx411c7mD',
        title: '百元无线降噪耳机深度横评',
        author: '数码评测君',
        publishedAt: null,
        raw: {}
      },
      comments: [
        {
          platformCommentId: 'b1',
          parentPlatformCommentId: null,
          text: '性价比很高，佩戴手感舒服，续航和音质在这个价位很惊艳，推荐入手',
          likeCount: 64,
          replyCount: 3,
          publishedAt: null,
          depth: 0,
          replies: []
        },
        {
          platformCommentId: 'b2',
          parentPlatformCommentId: null,
          text: '连电脑偶尔卡顿发热，客服售后差，有点失望',
          likeCount: 41,
          replyCount: 1,
          publishedAt: null,
          depth: 0,
          replies: []
        },
        {
          platformCommentId: 'b3',
          parentPlatformCommentId: null,
          text: '这款适合跑步佩戴吗？多少钱入手比较划算？',
          likeCount: 12,
          replyCount: 0,
          publishedAt: null,
          depth: 0,
          replies: []
        }
      ],
      totalFetched: 3,
      warnings: ['preview_partial'],
      localContentId: 'local-bili-1',
      nextCursor: null
    })

    const result = await analyzeCommentInsights(
      { url: 'https://www.bilibili.com/video/BV1xx411c7mD', maxComments: 100 },
      { comments: mockService, contents }
    )

    expect(result.source).toMatchObject({
      mode: 'url_collect',
      platform: 'bilibili',
      category: 'general',
      contentId: 'local-bili-1'
    })
    expect(result.warnings).toContain('preview_partial')

    const dimKeys = result.dimensions.map((d) => d.key)
    expect(dimKeys).toContain('quality_effect')
    expect(dimKeys).toContain('value_price')
    expect(dimKeys).not.toContain('fragrance')
    expect(result.complianceReminders.some((r) => r.includes('蛋白酶'))).toBe(false)
    expect(result.topicIdeas.length).toBeGreaterThanOrEqual(3)
  })
})

describe('POST /api/v1/comments/insights', () => {
  let db: Db
  let app: FastifyInstance
  let dataDir: string

  afterEach(async () => {
    if (app) await app.close()
    if (db) db.close()
    if (dataDir) rmSync(dataDir, { recursive: true, force: true })
  })

  function setupApp() {
    dataDir = mkdtempSync(join(tmpdir(), 'goodnews-insights-'))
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
  }

  it('returns 400 when contentId, url, and rawText are all omitted', async () => {
    setupApp()
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/comments/insights',
      headers: { origin: 'http://127.0.0.1:3000' },
      payload: {}
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().code).toBe('INVALID_ARGUMENT')
  })

  it('returns 404 for unknown contentId and 200 for valid rawText analysis', async () => {
    setupApp()
    const missing = await app.inject({
      method: 'POST',
      url: '/api/v1/comments/insights',
      headers: { origin: 'http://127.0.0.1:3000' },
      payload: { contentId: 'non-existent-id' }
    })
    expect(missing.statusCode).toBe(404)
    expect(missing.json().code).toBe('NOT_FOUND')

    const okRes = await app.inject({
      method: 'POST',
      url: '/api/v1/comments/insights',
      headers: { origin: 'http://127.0.0.1:3000' },
      payload: {
        sourcePlatform: 'jd',
        productName: '帕尼柔顺洗衣液',
        rawText: '很香留香久，性价比高，回购！\n就是洗完有点假滑冲不干净。\n敏感肌能用吗？\n好评'
      }
    })
    expect(okRes.statusCode).toBe(200)
    const body = okRes.json() as CommentInsightsResult
    expect(body.ok).toBe(true)
    expect(body.source.platform).toBe('jd')
    expect(body.source.category).toBe('daily_care')
    expect(body.stats).toMatchObject({
      totalRaw: 4,
      effectiveCount: 3,
      collapsedWaterCount: 1,
      praiseCount: 1,
      complaintCount: 1,
      questionCount: 1
    })

    const contents = new ContentRepository(db)
    const stored = contents.upsertContent({
      platform: 'bilibili',
      contentId: 'BV1demo999',
      url: 'https://www.bilibili.com/video/BV1demo999',
      title: '机械键盘半年真实使用体验',
      author: '外设老王',
      publishedAt: null,
      raw: {}
    })
    contents.insertComments(stored.id, [
      {
        platformCommentId: 'k1',
        parentPlatformCommentId: null,
        text: '做工和手感都很扎实，性价比高，推荐！',
        likeCount: 30,
        replyCount: 1,
        publishedAt: null,
        depth: 0,
        replies: []
      },
      {
        platformCommentId: 'k2',
        parentPlatformCommentId: null,
        text: '续航一般般，无线偶尔断连有点失望',
        likeCount: 14,
        replyCount: 0,
        publishedAt: null,
        depth: 0,
        replies: []
      }
    ])
    const contentRes = await app.inject({
      method: 'POST',
      url: '/api/v1/comments/insights',
      headers: { origin: 'http://127.0.0.1:3000' },
      payload: { contentId: stored.id }
    })
    expect(contentRes.statusCode).toBe(200)
    const contentBody = contentRes.json() as CommentInsightsResult
    expect(contentBody.source).toMatchObject({
      mode: 'content_id',
      platform: 'bilibili',
      category: 'general',
      contentId: stored.id
    })
    expect(contentBody.stats).toMatchObject({
      totalRaw: 2,
      effectiveCount: 2,
      praiseCount: 1,
      complaintCount: 1
    })
  })
})
