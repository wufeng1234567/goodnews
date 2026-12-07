import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { mockFetch } = vi.hoisted(() => ({
  mockFetch: vi.fn()
}))

vi.mock('undici', () => ({
  fetch: mockFetch
}))

import { fetchBilibiliComments } from '../src/collectors/bilibili.js'
import { resetBilibiliWbiCacheForTest } from '../src/collectors/bilibili-wbi.js'
import { openDatabase } from '../src/infra/db/connection.js'
import { runMigrations } from '../src/infra/db/migrate.js'
import { ContentRepository } from '../src/infra/db/repositories/content-repository.js'
import { discoverSocialVideos, evaluateCollectCandidate } from '../src/services/comments/discover.js'
import { analyzeCommentInsights } from '../src/services/comments/insights.js'
import type { CommentService } from '../src/services/comments/service.js'

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' }
  })
}

function mockBilibiliWbiHandshake(requests: Array<{ url: string; headers: Record<string, string> }>) {
  return async (input: unknown, init?: { headers?: Record<string, string> }) => {
    const url = String(input)
    requests.push({ url, headers: init?.headers ?? {} })
    if (url.includes('/x/web-frontend/getbuvid')) {
      return jsonResponse({ code: 0, data: { buvid: 'BUVID-TEST-GUEST-01' } })
    }
    if (url.includes('/x/web-interface/nav')) {
      return jsonResponse({
        code: 0,
        data: {
          wbi_img: {
            img_url: 'https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png',
            sub_url: 'https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png'
          }
        }
      })
    }
    return null
  }
}

describe('hot comments, video discovery & thread insights (offline)', () => {
  const cleanups: Array<() => void> = []

  beforeEach(() => {
    resetBilibiliWbiCacheForTest()
    mockFetch.mockReset()
  })

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.()
    }
  })

  it('evaluates collect candidates: multi_review recommended, <5 low_value, commercialSuspect & xhs cap', () => {
    const review = evaluateCollectCandidate({
      platform: 'bilibili',
      title: '10款热门留香洗衣液横向实测：从夯到拉真实对比',
      description: '自费盲测去油渍与漂洗残留',
      author: '家居实验室',
      playCount: 80_000,
      commentCount: 520,
      favoriteCount: 1600,
      publishedAt: new Date().toISOString()
    })
    expect(review.contentKind).toBe('multi_review')
    expect(review.tier).toBe('recommended')
    expect(review.score).toBeGreaterThanOrEqual(85)
    expect(review.commercialSuspect).toBe(false)
    expect(review.poolLabel).toBe('千评深水池')
    expect(review.suggestedBudget).toEqual({
      sortMode: 'hot',
      maxParentPages: 4,
      includeReplies: true,
      maxReplyRoots: 8,
      maxReplyPagesPerRoot: 1,
      estimatedRequests: 12
    })

    const tiny = evaluateCollectCandidate({
      platform: 'bilibili',
      title: '随便拍的日常',
      playCount: 1200,
      commentCount: 1
    })
    expect(tiny.tier).toBe('low_value')
    expect(tiny.score).toBeLessThanOrEqual(22)
    expect(tiny.poolLabel).toBe('评论过少')
    expect(tiny.reason).toContain('无需抓取')

    const promo = evaluateCollectCandidate({
      platform: 'bilibili',
      title: '直播切片专属链接下单立减50',
      author: '某日化官方旗舰店',
      playCount: 50_000,
      commentCount: 120
    })
    expect(promo.contentKind).toBe('official_or_promo')
    expect(promo.commercialSuspect).toBe(true)
    expect(promo.suggestedBudget.estimatedRequests).toBe(12)

    const xhs = evaluateCollectCandidate({
      platform: 'xiaohongshu',
      title: '8款香氛洗衣液避坑实测',
      playCount: 60_000,
      commentCount: 450,
      favoriteCount: 3000,
      publishedAt: new Date().toISOString()
    })
    expect(xhs.score).toBeLessThanOrEqual(75)
    expect(xhs.reason).toContain('默认免登录正文')
    expect(xhs.suggestedBudget).toEqual({
      sortMode: 'hot',
      maxParentPages: 1,
      includeReplies: false,
      maxReplyRoots: 0,
      maxReplyPagesPerRoot: 1,
      estimatedRequests: 1
    })
  })

  it('discovers Bilibili videos via WBI search, strips <em> tags, ranks smartly, and handles 412 rate limit', async () => {
    const requests: Array<{ url: string; headers: Record<string, string> }> = []
    const handleHandshake = mockBilibiliWbiHandshake(requests)
    const nowSec = Math.floor(Date.now() / 1000)

    mockFetch.mockImplementation(async (input: unknown, init?: { headers?: Record<string, string> }) => {
      const base = await handleHandshake(input, init)
      if (base) return base
      const url = String(input)
      if (url.includes('/x/web-interface/wbi/search/type')) {
        return jsonResponse({
          code: 0,
          data: {
            numResults: 3,
            result: [
              {
                bvid: 'BV1low00001',
                aid: 1001,
                title: '<em class="keyword">洗衣液</em>随手开箱',
                description: '日常分享',
                author: '路人甲',
                mid: 11,
                pic: '//i0.hdslb.com/bfs/archive/low.jpg',
                duration: '01:10',
                pubdate: nowSec - 86400,
                play: 400,
                review: 1,
                video_review: 0,
                favorites: 2
              },
              {
                bvid: 'BV1promo002',
                aid: 1002,
                title: '<em class="keyword">洗衣液</em>直播切片领券立减',
                description: '旗舰店专属链接',
                author: 'xx官方旗舰店',
                mid: 22,
                pic: '//i0.hdslb.com/bfs/archive/promo.jpg',
                duration: '03:20',
                pubdate: nowSec - 86400,
                play: 30_000,
                review: 65,
                video_review: 10,
                favorites: 80
              },
              {
                bvid: 'BV1best0003',
                aid: 1003,
                title: '12款<em class="keyword">洗衣液</em>实验室盲测对比',
                description: '硬核去渍横评',
                author: '硬核检测君',
                mid: 33,
                pic: '//i0.hdslb.com/bfs/archive/best.jpg',
                duration: '15:40',
                pubdate: nowSec - 86400,
                play: 90_000,
                review: 480,
                video_review: 210,
                favorites: 1900
              }
            ]
          }
        })
      }
      return jsonResponse({}, 404)
    })

    const res = await discoverSocialVideos({ query: '洗衣液 测评', order: 'smart', limit: 10 })
    expect(res.ok).toBe(true)
    expect(res.fetchStrategy).toBe('wbi_guest')
    expect(res.recommendedCount).toBe(1)
    expect(res.items.map((item) => item.bvid)).toEqual(['BV1best0003', 'BV1promo002', 'BV1low00001'])
    expect(res.items[0]).toMatchObject({
      title: '12款洗衣液实验室盲测对比',
      pic: 'https://i0.hdslb.com/bfs/archive/best.jpg',
      commentCount: 480,
      favoriteCount: 1900
    })
    expect(res.items[0]!.discussionRatePct).toBeCloseTo(0.53, 1)

    const searchReq = requests.find((r) => r.url.includes('/x/web-interface/wbi/search/type'))
    expect(searchReq).toBeDefined()
    const parsedSearchUrl = new URL(searchReq!.url)
    expect(parsedSearchUrl.searchParams.get('w_rid')).toMatch(/^[a-f0-9]{32}$/)
    expect(parsedSearchUrl.searchParams.get('wts')).toBeTruthy()
    expect(searchReq!.headers.referer).toBe('https://search.bilibili.com/')
    expect(searchReq!.headers.cookie).toContain('buvid3=BUVID-TEST-GUEST-01')

    mockFetch.mockImplementation(async (input: unknown, init?: { headers?: Record<string, string> }) => {
      const base = await handleHandshake(input, init)
      if (base) return base
      return jsonResponse({ code: -412, message: 'blocked' }, 412)
    })
    const blocked = await discoverSocialVideos({ query: '洗衣液' })
    expect(blocked.ok).toBe(false)
    expect(blocked.warnings).toContain('bilibili_rate_limited')
    expect(blocked.items).toEqual([])
  })

  it('fetches Bilibili hot comments (mode=3, sort=2), picks top reply roots, and enforces parent/request budgets', async () => {
    const requests: Array<{ url: string; headers: Record<string, string> }> = []
    const handleHandshake = mockBilibiliWbiHandshake(requests)

    const installMock = () => {
      mockFetch.mockImplementation(async (input: unknown, init?: { headers?: Record<string, string> }) => {
        const base = await handleHandshake(input, init)
        if (base) return base
        const url = String(input)

        if (url.includes('/x/v2/reply/wbi/main')) {
          const parsed = new URL(url)
          const cursor = parsed.searchParams.get('next')
          if (!cursor) {
            return jsonResponse({
              code: 0,
              data: {
                cursor: { next: 2, is_end: false },
                replies: [
                  { rpid: 101, like: 12, rcount: 2, ctime: 1_765_000_100, content: { message: '低热父评101' } },
                  { rpid: 102, like: 300, rcount: 10, ctime: 1_765_000_200, content: { message: '高热父评102' } }
                ]
              }
            })
          }
          if (cursor === '2') {
            return jsonResponse({
              code: 0,
              data: {
                cursor: { next: 3, is_end: false },
                replies: [
                  { rpid: 103, like: 150, rcount: 5, ctime: 1_765_000_300, content: { message: '中热父评103' } }
                ]
              }
            })
          }
          return jsonResponse({
            code: 0,
            data: {
              cursor: { next: 0, is_end: true },
              replies: [
                { rpid: 104, like: 999, rcount: 1, ctime: 1_765_000_400, content: { message: '第3页不应被抓' } }
              ]
            }
          })
        }

        if (url.includes('/x/v2/reply/reply')) {
          const root = new URL(url).searchParams.get('root')
          return jsonResponse({
            code: 0,
            data: {
              replies: [
                { rpid: Number(`${root}1`), like: 88, rcount: 0, ctime: 1_765_000_500, content: { message: `子回复-${root}` } }
              ]
            }
          })
        }

        return jsonResponse({}, 404)
      })
    }

    installMock()
    const fullBudgetRes = await fetchBilibiliComments({
      aid: 556677,
      maxComments: 100,
      includeReplies: true,
      sortMode: 'hot',
      maxParentPages: 2,
      maxReplyRoots: 2,
      maxReplyPagesPerRoot: 1,
      maxTotalRequests: 10,
      signal: AbortSignal.timeout(5000)
    })

    const mainUrls = requests
      .filter((r) => r.url.includes('/x/v2/reply/wbi/main'))
      .map((r) => new URL(r.url))
    expect(mainUrls).toHaveLength(2)
    expect(mainUrls.every((u) => u.searchParams.get('mode') === '3')).toBe(true)

    const replyUrls = requests
      .filter((r) => r.url.includes('/x/v2/reply/reply'))
      .map((r) => new URL(r.url))
    expect(replyUrls).toHaveLength(2)
    expect(replyUrls.every((u) => u.searchParams.get('sort') === '2')).toBe(true)
    expect(replyUrls.map((u) => u.searchParams.get('root'))).toEqual(['102', '103'])

    expect(fullBudgetRes.comments.map((c) => c.platformCommentId)).toEqual(['101', '102', '103'])
    expect(fullBudgetRes.comments[0]?.depth).toBe(1)
    expect(fullBudgetRes.comments[1]?.replies[0]?.depth).toBe(2)
    expect(fullBudgetRes.fetchStats).toEqual({
      sortMode: 'hot',
      parentPagesFetched: 2,
      maxParentPages: 2,
      replyRootsExpanded: 2,
      maxReplyRoots: 2,
      replyRequestsFetched: 2,
      totalRequestsUsed: 4,
      requestBudget: 10,
      parentCommentsCount: 3,
      replyCommentsCount: 2
    })

    requests.length = 0
    installMock()
    const tightBudgetRes = await fetchBilibiliComments({
      aid: 556677,
      maxComments: 100,
      includeReplies: true,
      sortMode: 'hot',
      maxParentPages: 2,
      maxReplyRoots: 3,
      maxReplyPagesPerRoot: 1,
      maxTotalRequests: 3,
      signal: AbortSignal.timeout(5000)
    })
    expect(tightBudgetRes.warnings).toContain('request_budget_reached')
    expect(tightBudgetRes.fetchStats).toMatchObject({
      parentPagesFetched: 2,
      replyRootsExpanded: 1,
      totalRequestsUsed: 3,
      requestBudget: 3
    })
  })

  it('fixes Bilibili depth=1 parent detection and detects sentimentInverted + debunk/answered_qa debates', async () => {
    const db = openDatabase(':memory:')
    runMigrations(db)
    cleanups.push(() => db.close())
    const contents = new ContentRepository(db)

    const stored = contents.upsertContent({
      platform: 'bilibili',
      contentId: 'BV1thread999',
      url: 'https://www.bilibili.com/video/BV1thread999',
      title: '某留香洗衣液全网爆火真实测评',
      author: '实测君',
      publishedAt: '2026-12-06T08:00:00.000Z',
      raw: {}
    })

    contents.insertComments(stored.id, [
      {
        platformCommentId: 'b-p1',
        parentPlatformCommentId: null,
        text: '香味很好闻，包装颜值高，挺喜欢的推荐入手',
        likeCount: 15,
        replyCount: 3,
        publishedAt: null,
        depth: 1,
        replies: [
          {
            platformCommentId: 'b-r1',
            parentPlatformCommentId: 'b-p1',
            text: '别被骗了，实测领口油渍洗不干净，而且冲洗假滑，避雷退货！',
            likeCount: 680,
            replyCount: 0,
            publishedAt: null,
            depth: 2,
            replies: []
          }
        ]
      },
      {
        platformCommentId: 'b-p2',
        parentPlatformCommentId: null,
        text: '请问孕妇和真丝睡衣能用这款洗衣液吗？',
        likeCount: 25,
        replyCount: 2,
        publishedAt: null,
        depth: 1,
        replies: [
          {
            platformCommentId: 'b-r2',
            parentPlatformCommentId: 'b-p2',
            text: '实测含蛋白酶洗真丝发硬缩水，不推荐洗真丝，孕妇建议慎用',
            likeCount: 320,
            replyCount: 0,
            publishedAt: null,
            depth: 2,
            replies: []
          }
        ]
      },
      {
        platformCommentId: 'b-p3',
        parentPlatformCommentId: null,
        text: '严重翻车：收到的两瓶全部漏液洒了一箱，去污一般性价比太差，差评！',
        likeCount: 1200,
        replyCount: 4,
        publishedAt: null,
        depth: 1,
        replies: []
      },
      {
        platformCommentId: 'b-p4',
        parentPlatformCommentId: null,
        text: '低泡易漂洗确实好冲洗，留香久很好闻',
        likeCount: 1,
        replyCount: 0,
        publishedAt: null,
        depth: 1,
        replies: []
      },
      {
        platformCommentId: 'b-p5',
        parentPlatformCommentId: null,
        text: '味道淡淡的清香不刺鼻，便宜大碗很实惠',
        likeCount: 2,
        replyCount: 0,
        publishedAt: null,
        depth: 1,
        replies: []
      },
      {
        platformCommentId: 'b-p6',
        parentPlatformCommentId: null,
        text: '温和不伤手，洗完很柔顺蓬松，继续回购囤货',
        likeCount: 1,
        replyCount: 0,
        publishedAt: null,
        depth: 1,
        replies: []
      },
      {
        platformCommentId: 'b-p7',
        parentPlatformCommentId: null,
        text: '性价比超高物超所值，伪体香爱了真不错',
        likeCount: 1,
        replyCount: 0,
        publishedAt: null,
        depth: 1,
        replies: []
      }
    ])

    const mockCommentService = {
      fetchPreview: vi.fn()
    } as unknown as CommentService

    const result = await analyzeCommentInsights(
      { contentId: stored.id },
      { comments: mockCommentService, contents }
    )

    expect(result.hotVoice).toBeDefined()
    expect(result.hotVoice!.parentEffectiveCount).toBe(7)
    expect(result.hotVoice!.replyEffectiveCount).toBe(2)
    expect(result.hotVoice!.sentimentInverted).toBe(true)
    expect(result.hotVoice!.likeWeightedComplaintPct).toBeGreaterThan(
      result.hotVoice!.countComplaintPct + 22
    )
    expect(result.hotVoice!.inversionNote).toContain('控评')

    expect(result.topParentHot?.map((c) => c.id)).toContain('b-p3')
    expect(result.topReplyHot?.some((c) => c.id === 'b-r1' && c.parentId === 'b-p1')).toBe(true)

    const debateKinds = result.threadDebates?.map((d) => d.kind) ?? []
    expect(debateKinds).toContain('debunk')
    expect(debateKinds).toContain('answered_qa')
    expect(result.markdownBrief).toContain('热评声量倒挂与楼层交锋洞察')
  })
})
