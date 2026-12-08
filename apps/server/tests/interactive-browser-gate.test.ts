import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  acquireBrowserProfileLock,
  prepareInteractiveProfileDir,
  waitForHumanGateClear,
  type BrowserGateState,
  type BrowserStageEvent
} from '../src/collectors/browser-human-gate.js'
import { parseCommentPage } from '../src/collectors/bilibili.js'
import { parseDouyinComment } from '../src/collectors/douyin.js'
import {
  detectJdGate,
  extractJdDefaultGoodNote,
  extractJdMaxPage,
  hasJdComments,
  isJdCommentResponse,
  normalizeJdCardPayload,
  parseJdRequestBodyMeta
} from '../src/collectors/jd-browser.js'
import { fetchJdProductReviews, parseJdCommentPayload, resetJdCooldownForTest } from '../src/collectors/jd.js'
import { hasTaobaoRates } from '../src/collectors/taobao-browser.js'
import { fetchTaobaoProductReviews, parseTaobaoRatePayload, resetTaobaoCooldownForTest } from '../src/collectors/taobao.js'
import { parseXiaohongshuComments } from '../src/collectors/xiaohongshu.js'
import { openDatabase, type Db } from '../src/infra/db/connection.js'
import { runMigrations } from '../src/infra/db/migrate.js'
import { ContentRepository } from '../src/infra/db/repositories/content-repository.js'
import { CommentService } from '../src/services/comments/service.js'
import { JobRunner } from '../src/services/comments/job-runner.js'
import { IntelMediaCache, type MediaFetchFn } from '../src/services/intel/media-cache.js'

const tempDirs: string[] = []
let db: Db

beforeEach(() => {
  db = openDatabase(':memory:')
  runMigrations(db)
  resetJdCooldownForTest()
  resetTaobaoCooldownForTest()
})

afterEach(() => {
  db.close()
  resetJdCooldownForTest()
  resetTaobaoCooldownForTest()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('browser-human-gate', () => {
  it('waits until gate transitions from auth -> risk -> ok and notifies status changes', async () => {
    const states: BrowserGateState[] = [
      { kind: 'auth', reason: '请扫码登录京东账号' },
      { kind: 'risk', reason: '请拖动滑块完成验证' },
      { kind: 'ok' }
    ]
    let inspectIndex = 0
    let broughtToFront = 0
    const events: BrowserStageEvent[] = []

    const finalState = await waitForHumanGateClear({
      page: {
        url: () => 'https://passport.jd.com/new/login.aspx',
        isClosed: () => false,
        bringToFront: async () => {
          broughtToFront += 1
        }
      },
      initialState: { kind: 'auth', reason: '请扫码登录京东账号' },
      inspect: async () => states[Math.min(inspectIndex++, states.length - 1)]!,
      signal: new AbortController().signal,
      pollIntervalMs: 5,
      timeoutMs: 2_000,
      onStatus: (ev) => events.push(ev)
    })

    expect(finalState).toEqual({ kind: 'ok' })
    expect(broughtToFront).toBe(1)
    expect(events).toEqual([
      { message: '请扫码登录京东账号', needsHuman: true, humanReason: '请扫码登录京东账号' },
      { message: '请拖动滑块完成验证', needsHuman: true, humanReason: '请拖动滑块完成验证' },
      { message: '验证已完成，正在回到目标页继续采集', needsHuman: false }
    ])
  })

  it('aborts cleanly with CANCELLED when user closes the browser window', async () => {
    await expect(
      waitForHumanGateClear({
        page: {
          url: () => 'https://login.taobao.com',
          isClosed: () => true
        },
        initialState: { kind: 'auth', reason: '请登录淘宝' },
        inspect: async () => ({ kind: 'auth', reason: '请登录淘宝' }),
        signal: new AbortController().signal,
        pollIntervalMs: 5,
        timeoutMs: 1_000
      })
    ).rejects.toMatchObject({ code: 'CANCELLED' })
  })

  it('throws AUTH_REQUIRED on timeout without bypassing verification', async () => {
    await expect(
      waitForHumanGateClear({
        page: {
          url: () => 'https://passport.jd.com',
          isClosed: () => false
        },
        initialState: { kind: 'auth', reason: '请登录京东' },
        inspect: async () => ({ kind: 'auth', reason: '请登录京东' }),
        signal: new AbortController().signal,
        pollIntervalMs: 5,
        timeoutMs: 20
      })
    ).rejects.toMatchObject({ code: 'AUTH_REQUIRED' })
  })

  it('serializes same-profile access and keeps queue healthy if a waiter aborts', async () => {
    const order: string[] = []
    const lockKey = 'test-jd-lock'

    const releaseFirst = await acquireBrowserProfileLock(lockKey)
    order.push('first:enter')

    const secondAbort = new AbortController()
    const secondPromise = acquireBrowserProfileLock(lockKey, secondAbort.signal)
    const thirdPromise = acquireBrowserProfileLock(lockKey).then((releaseThird) => {
      order.push('third:enter')
      releaseThird()
    })

    secondAbort.abort()
    await expect(secondPromise).rejects.toMatchObject({ code: 'CANCELLED' })

    order.push('first:exit')
    releaseFirst()
    await thirdPromise

    expect(order).toEqual(['first:enter', 'first:exit', 'third:enter'])
  })

  it('creates missing persistent profile dir for first-time interactive runs', () => {
    const base = mkdtempSync(join(tmpdir(), 'gn-profile-'))
    tempDirs.push(base)
    const nested = join(base, 'browser-profiles', 'jd')
    expect(existsSync(nested)).toBe(false)
    const prepared = prepareInteractiveProfileDir(nested)
    expect(prepared).toBe(nested)
    expect(existsSync(nested)).toBe(true)
  })
})

describe('normalizeJdCardPayload + collector interactive forwarding', () => {
  it('normalizes 2026 JD getCommentListWithCard result.floors into parseJdCommentPayload input', () => {
    const rawCardPayload = {
      code: '0',
      result: {
        commentSummary: { goodRateShow: 98, commentCount: 25600 },
        commentTags: [{ name: '手感好', count: 88 }],
        floors: [
          {
            mId: 'commentCard',
            data: [
              {
                commentInfo: {
                  commentId: '1888001122',
                  userNickName: '小***明',
                  userPin: 'jd_pin_9981',
                  userImgUrl: '//img10.360buyimg.com/avatar/test.jpg',
                  location: 'IP属地：江苏',
                  userLevel: '钻石会员',
                  plusAvailable: 201,
                  commentScore: 5,
                  praiseCnt: 19,
                  replyCnt: 1,
                  commentData: '纸张厚实不掉屑，整箱囤货划算',
                  commentDate: '2026-11-28 10:20:00',
                  productSpecifications: '24包整箱装',
                  referenceName: '丝飘雀语抽纸',
                  afterUserComment: {
                    afterDays: 14,
                    content: '两周后依然觉得好用，没有破包'
                  },
                  subComments: [
                    {
                      commentId: '1888009999',
                      userNickName: '丝飘自营客服',
                      userId: '1000281529',
                      commentData: '感谢认可，欢迎复购',
                      commentDate: '2026-11-29 09:00:00',
                      praiseCnt: 3
                    }
                  ]
                }
              }
            ]
          }
        ]
      }
    }

    const normalized = normalizeJdCardPayload(rawCardPayload)
    const parsed = parseJdCommentPayload(normalized, '100232555859', {
      url: 'https://item.jd.com/100232555859.html'
    })

    expect(parsed.content.title).toContain('丝飘雀语抽纸')
    expect(parsed.content.raw.tags).toEqual(['手感好(88)'])
    expect(parsed.comments).toHaveLength(1)
    const root = parsed.comments[0]!
    expect(root.platformCommentId).toBe('1888001122')
    expect(root.authorName).toBe('小***明')
    expect(root.authorUid).toBe('jd_pin_9981')
    expect(root.ipLocation).toBe('江苏')
    expect(root.likeCount).toBe(19)
    expect(root.text).toContain('[规格: 24包整箱装]')
    expect(root.text).toContain('纸张厚实不掉屑')
    expect(root.replies).toHaveLength(2)
    expect(root.replies[0]!.text).toContain('14天后追评')
    expect(root.replies[1]!.text).toContain('感谢认可')
  })

  it('forwards interactive and onStatus to JD & Taobao browser capture fns and fills JD store fallback', async () => {
    let jdCapturedOpts: Record<string, unknown> | null = null
    const jdStatuses: string[] = []
    const jdRes = await fetchJdProductReviews({
      url: 'https://item.jd.com/100232555859.html',
      mode: 'guarded_comments',
      interactive: true,
      signal: new AbortController().signal,
      onStatus: (ev) => jdStatuses.push(ev.message),
      fetchFn: async () =>
        new Response(
          '<title>蓝月亮洗衣液</title><script>window.__item={"shopName":"蓝月亮自营旗舰店","venderId":"1000001234"}</script>',
          { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }
        ),
      browserCaptureFn: async (opts) => {
        jdCapturedOpts = opts as unknown as Record<string, unknown>
        opts.onStatus?.({ message: '正在抓取京东评价' })
        return {
          payloads: [
            normalizeJdCardPayload({
              result: {
                floors: [
                  {
                    commentInfo: {
                      commentId: '9001',
                      userNickName: '测试买家',
                      commentData: '去渍效果不错',
                      commentDate: '2026-12-01 12:00:00',
                      commentScore: 5,
                      praiseCnt: 8
                    }
                  }
                ]
              }
            })
          ],
          domComments: [],
          title: '蓝月亮深层洁净洗衣液',
          pagesCaptured: 1,
          riskTriggered: false
        }
      }
    })

    expect(jdCapturedOpts?.['interactive']).toBe(true)
    expect(jdStatuses).toEqual(['正在抓取京东评价'])
    expect(jdRes.totalFetched).toBe(1)
    expect(jdRes.content.author).toBe('蓝月亮自营旗舰店')
    expect(jdRes.content.authorUid).toBe('1000001234')

    let tbInteractive = false
    const tbStatuses: string[] = []
    await fetchTaobaoProductReviews({
      url: 'https://detail.tmall.com/item.htm?id=708968644492',
      mode: 'guarded_comments',
      interactive: true,
      signal: new AbortController().signal,
      onStatus: (ev) => tbStatuses.push(ev.message),
      browserCaptureFn: async (opts) => {
        tbInteractive = Boolean(opts.interactive)
        opts.onStatus?.({ message: '等待扫码登录' })
        return {
          payloads: [],
          title: '挂锁家用门锁',
          pagesCaptured: 0,
          riskTriggered: false
        }
      }
    })
    expect(tbInteractive).toBe(true)
    expect(tbStatuses).toEqual(['等待扫码登录'])
  })

  it('filters out JD/Taobao error/auth payloads via hasJdComments and hasTaobaoRates', () => {
    expect(hasJdComments(normalizeJdCardPayload({ code: '3', msg: '未登录' }))).toBe(false)
    expect(
      hasJdComments(
        normalizeJdCardPayload({
          result: {
            floors: [
              {
                commentInfo: {
                  commentId: '101',
                  commentData: '确实好用',
                  userNickName: '买家A'
                }
              }
            ]
          }
        })
      )
    ).toBe(true)
    expect(hasTaobaoRates({ ret: ['FAIL_SYS_SESSION_EXPIRED::Session过期'] })).toBe(false)
    expect(hasTaobaoRates({ data: { rateList: [{ id: '1' }] } })).toBe(true)
  })
})

describe('JobRunner interactive browser human-gate status propagation', () => {
  it('propagates needsHuman/humanReason during waiting, clears on progress/completion, and preserves interactive on resume', async () => {
    const snapshots: Array<{ needsHuman?: unknown; humanReason?: unknown; statusMessage?: unknown }> = []
    const interactiveCalls: boolean[] = []
    let releaseGate!: () => void
    const gateHold = new Promise<void>((resolve) => {
      releaseGate = resolve
    })

    const runner = new JobRunner(db, {
      fetchPreview: async (
        input: { interactive?: boolean },
        _signal?: AbortSignal,
        onProgress?: (fetched: number, nextCursor: string | null) => void,
        options?: { timeoutMs?: number; onStatus?: (ev: BrowserStageEvent) => void }
      ) => {
        interactiveCalls.push(Boolean(input.interactive))
        options?.onStatus?.({
          message: '检测到登录页，请先登录',
          needsHuman: true,
          humanReason: '检测到京东登录页'
        })
        await gateHold
        onProgress?.(10, 'next-cursor-1')
        return {
          content: {
            platform: 'jd',
            contentId: '100232555859',
            url: 'https://item.jd.com/100232555859.html',
            title: '蓝月亮洗衣液',
            author: '蓝月亮自营',
            publishedAt: null,
            raw: {}
          },
          comments: [],
          totalFetched: 10,
          warnings: [],
          localContentId: 'jd-content-1',
          nextCursor: 'next-cursor-1'
        }
      }
    } as unknown as CommentService)

    const jobId = runner.create({
      url: 'https://item.jd.com/100232555859.html',
      maxComments: 60,
      includeReplies: true,
      ecomMode: 'guarded_comments',
      interactive: true
    })

    for (let i = 0; i < 40; i += 1) {
      const view = runner.get(jobId)
      if (view?.cursor.needsHuman === true) {
        snapshots.push({
          needsHuman: view.cursor.needsHuman,
          humanReason: view.cursor.humanReason,
          statusMessage: view.cursor.statusMessage
        })
        break
      }
      await new Promise((r) => setTimeout(r, 10))
    }

    expect(snapshots).toHaveLength(1)
    expect(snapshots[0]).toEqual({
      needsHuman: true,
      humanReason: '检测到京东登录页',
      statusMessage: '检测到登录页，请先登录'
    })

    releaseGate()
    for (let i = 0; i < 40; i += 1) {
      if (runner.get(jobId)?.status === 'completed') break
      await new Promise((r) => setTimeout(r, 10))
    }

    const done = runner.get(jobId)
    expect(done?.status).toBe('completed')
    expect(done?.cursor.needsHuman).toBe(false)
    expect(done?.cursor.humanReason).toBeUndefined()
    expect(done?.cursor.statusMessage).toBe('采集完成')

    expect(runner.resume(jobId)).toBe(true)
    for (let i = 0; i < 40; i += 1) {
      if (runner.get(jobId)?.status === 'completed' && interactiveCalls.length >= 2) break
      await new Promise((r) => setTimeout(r, 10))
    }
    expect(interactiveCalls).toEqual([true, true])
  })
})

describe('JD 2026 PCList API normalization, risk detection & title preservation', () => {
  it('matches 2026 client.action comment functionIds in POST body or URL and ignores unrelated APIs', () => {
    expect(isJdCommentResponse('https://api.m.jd.com/client.action', 'functionId=getCommentListPage&appid=pc-rate-qa')).toBe(true)
    expect(isJdCommentResponse('https://color.jd.hk/client.action', JSON.stringify({ functionId: 'getCommentListPage', body: {} }))).toBe(true)
    expect(isJdCommentResponse('https://api.m.jd.com/?functionId=getLegoWareDetailComment&body=%7B%7D', '')).toBe(true)
    expect(isJdCommentResponse('https://api.m.jd.com/client.action', 'functionId=getQAList&appid=pc-rate-qa')).toBe(false)
    expect(isJdCommentResponse('https://api.m.jd.com/?functionId=pc_detailpage_wareBusiness', '')).toBe(false)
  })

  it('normalizes JD 2026 getCommentListPage floors (afterComment, replyList, publishArea, wareAttribute, mixlabel tags)', () => {
    const raw2026 = {
      code: '0',
      result: {
        floors: [
          {
            mId: 'commentlist-mixlabel',
            data: { mixTagList: [{ tagName: '性能强悍', countText: '128' }, { tagName: '静音不错', countStr: '45' }] }
          },
          {
            mId: 'commentlist-list',
            data: [
              {
                commentInfo: {
                  commentId: '20260001',
                  userNickName: '数***客',
                  userImgURL: '//img10.360buyimg.com/avatar/u1.jpg',
                  publishArea: '广东',
                  plusUrl: 'https://plus.jd.com',
                  commentScore: 5,
                  praiseCnt: 14,
                  replyCnt: 2,
                  commentData: '128G 跑本地大模型很流畅，水冷基本没噪音',
                  commentDate: '2026-12-06 14:30:00',
                  wareAttribute: [{ 颜色: '星曜黑' }, { 配置: 'AI Max+395 128G+2T' }],
                  afterComment: {
                    textStatus: '1',
                    timeText: '使用10天后追评',
                    content: '连续推理跑了几天，温度控制很好'
                  },
                  replyList: [
                    {
                      commentId: '20260002',
                      nickname: '雷神官方客服',
                      content: '感谢认可，欢迎体验本地部署指南',
                      commentDate: '2026-12-07 09:00:00'
                    }
                  ]
                }
              }
            ]
          }
        ]
      }
    }

    const normalized = normalizeJdCardPayload(raw2026)
    expect(hasJdComments(normalized)).toBe(true)
    const parsed = parseJdCommentPayload(normalized, '100264417209', {
      url: 'https://item.jd.com/100264417209.html'
    })

    expect(parsed.content.raw.tags).toEqual(['性能强悍(128)', '静音不错(45)'])
    expect(parsed.comments).toHaveLength(1)
    const root = parsed.comments[0]!
    expect(root.platformCommentId).toBe('20260001')
    expect(root.authorName).toBe('数***客')
    expect(root.authorAvatar).toBe('https://img10.360buyimg.com/avatar/u1.jpg')
    expect(root.ipLocation).toBe('广东')
    expect(root.authorMeta?.isPlus).toBe(true)
    expect(root.text).toContain('[规格: 星曜黑 AI Max+395 128G+2T]')
    expect(root.text).toContain('128G 跑本地大模型很流畅')
    expect(root.replies).toHaveLength(2)
    expect(root.replies[0]!.text).toContain('[10天后追评] 连续推理跑了几天')
    expect(root.replies[1]!.authorName).toBe('雷神官方客服')
    expect(root.replies[1]!.text).toContain('感谢认可')
  })

  it('normalizes JD 2026 getLegoWareDetailComment preview payload (commentInfoList + tagStatisticsinfoList)', () => {
    const rawPreview = {
      code: '0',
      allCntStr: '500+',
      goodRate: '99%',
      tagStatisticsinfoList: [{ name: '运行稳定', count: '66' }],
      commentInfoList: [
        {
          guid: 'guid-preview-1',
          userNickName: '算***友',
          userImgURL: 'https://img11.360buyimg.com/avatar/p1.png',
          commentData: '做工扎实，接口丰富',
          commentDate: '2026-12-05',
          commentScore: 5
        }
      ]
    }

    const normalized = normalizeJdCardPayload(rawPreview)
    expect(hasJdComments(normalized)).toBe(true)
    const parsed = parseJdCommentPayload(normalized, '100264417209')
    expect(parsed.content.raw.tags).toEqual(['运行稳定(66)'])
    expect(parsed.comments).toHaveLength(1)
    expect(parsed.comments[0]!.platformCommentId).toBe('guid-preview-1')
    expect(parsed.comments[0]!.text).toBe('做工扎实，接口丰富')
  })

  it('detects JD 2026 pc-frequent-pro frequency block URL and body text as risk', () => {
    expect(detectJdGate({ url: 'https://pc-frequent-pro.pf.jd.com/?from=pc_item&reason=403' }).kind).toBe('risk')
    expect(detectJdGate({ url: 'https://item.jd.com/100264417209.html', text: '暂时无法展示该商品的信息，请稍后重试' }).kind).toBe('risk')
  })

  it('preserves full desktop title when probeJdProductMeta returns truncated ... mobile title', async () => {
    const fullTitle = '雷神（ThundeRobot）AMD AI Max+395 128G+2T AI大模型超算主机 AI本地部署 水冷AI工作站 水冷高性能迷你主机台式电脑'
    const res = await fetchJdProductReviews({
      url: 'https://item.jd.com/100264417209.html',
      mode: 'guarded_comments',
      interactive: true,
      signal: new AbortController().signal,
      fetchFn: async () =>
        new Response(
          '<title>雷神（ThundeRobot）AMD AI Max+395 128G+2T AI...</title><script>{"shopName":"雷神京东自营旗舰店","venderId":"1000000635"}</script>',
          { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }
        ),
      browserCaptureFn: async () => ({
        payloads: [],
        domComments: [],
        title: fullTitle,
        pagesCaptured: 0,
        riskTriggered: false
      })
    })

    expect(res.content.title).toBe(fullTitle)
    expect(res.content.author).toBe('雷神京东自营旗舰店')
  })
})

describe('Comment images extraction, SQLite v26 persistence & count scaling', () => {
  it('extracts JD 2026 pictureInfoList & afterComment.images and parses request body/maxPage metadata', () => {
    expect(
      parseJdRequestBodyMeta(
        `functionId=getCommentListPage&body=${encodeURIComponent(
          JSON.stringify({ pageNum: '3', isFirstRequest: false, isCurrentSku: true })
        )}`
      )
    ).toEqual({ pageNum: 3, isFirstRequest: false, isCurrentSku: true })

    expect(
      parseJdRequestBodyMeta(JSON.stringify({ body: { pageNum: 5, isFirstRequest: true, isCurrentSku: false } }))
    ).toEqual({ pageNum: 5, isFirstRequest: true, isCurrentSku: false })

    const raw = {
      code: '0',
      result: {
        pageInfo: { data: { maxPage: '8' } },
        floors: [
          {
            mId: 'commentlist-list',
            data: [
              {
                commentInfo: {
                  commentId: 'img-jd-1',
                  userNickName: '摄影买家',
                  commentData: '机箱水冷走线干净',
                  commentDate: '2026-12-07 10:00:00',
                  pictureInfoList: [
                    { largePicURL: '//img30.360buyimg.com/shaidan/large1.jpg', picURL: '//img30.360buyimg.com/shaidan/small1.jpg' },
                    { picURL: 'https://img30.360buyimg.com/shaidan/pic2.jpg' },
                    { largePicURL: 'https://img30.360buyimg.com/shaidan/large1.jpg' }
                  ],
                  afterComment: {
                    textStatus: '1',
                    timeText: '使用7天后追评',
                    content: '拷机一晚很稳定',
                    images: [{ picURL: '//img30.360buyimg.com/shaidan/after1.jpg' }]
                  }
                }
              }
            ]
          }
        ]
      }
    }

    expect(extractJdMaxPage(raw)).toBe(8)
    const parsed = parseJdCommentPayload(normalizeJdCardPayload(raw), '100264417209')
    expect(parsed.comments).toHaveLength(1)
    expect(parsed.comments[0]!.images).toEqual([
      'https://img30.360buyimg.com/shaidan/large1.jpg',
      'https://img30.360buyimg.com/shaidan/pic2.jpg'
    ])
    expect(parsed.comments[0]!.replies[0]!.images).toEqual([
      'https://img30.360buyimg.com/shaidan/after1.jpg'
    ])
  })

  it('scales JD guarded_comments maxPages past 4 and strictly honors maxComments', async () => {
    let captured100: Record<string, unknown> | null = null
    const mockPages = Array.from({ length: 12 }, (_, pageIdx) => ({
      comments: Array.from({ length: 10 }, (__, idx) => ({
        id: `jd-${pageIdx}-${idx}`,
        content: `第${pageIdx}页评论${idx}`,
        nickname: `用户${pageIdx}_${idx}`,
        creationTime: '2026-12-08 10:00:00',
        score: 5
      }))
    }))

    const limitedRes = await fetchJdProductReviews({
      url: 'https://item.jd.com/100264417209.html',
      mode: 'guarded_comments',
      interactive: true,
      maxComments: 25,
      maxParentPages: 2,
      signal: new AbortController().signal,
      fetchFn: async () => new Response('', { status: 200 }),
      browserCaptureFn: async (opts) => {
        captured100 = opts as unknown as Record<string, unknown>
        return { payloads: mockPages, domComments: [], title: '雷神主机', pagesCaptured: 12, riskTriggered: false }
      }
    })
    expect(captured100!['maxPages']).toBeGreaterThanOrEqual(4)
    expect(captured100!['maxComments']).toBe(25)
    expect(limitedRes.comments).toHaveLength(25)

    let capturedFull: Record<string, unknown> | null = null
    const fullRes = await fetchJdProductReviews({
      url: 'https://item.jd.com/100264417209.html',
      mode: 'guarded_comments',
      interactive: true,
      maxComments: 50_000,
      signal: new AbortController().signal,
      fetchFn: async () => new Response('', { status: 200 }),
      browserCaptureFn: async (opts) => {
        capturedFull = opts as unknown as Record<string, unknown>
        return { payloads: mockPages, domComments: [], title: '雷神主机', pagesCaptured: 12, riskTriggered: false }
      }
    })
    expect(capturedFull!['maxPages']).toBe(25)
    expect(fullRes.comments).toHaveLength(120)

    // CommentService honors explicit low maxComments (15) even if maxParentPages is 3 (previously bumped to 60)
    const repo = new ContentRepository(db)
    const service = new CommentService(repo)
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const target = String(input)
      if (target.includes('club.jd.com/comment/productPageComments.action')) {
        const pageNo = Number(new URL(target).searchParams.get('page') ?? '0')
        const pageComments = Array.from({ length: 10 }, (_, idx) => ({
          id: `safe-${pageNo}-${idx}`,
          content: `评价 ${pageNo}-${idx}`,
          nickname: `买家${pageNo}_${idx}`,
          creationTime: '2026-12-08 10:00:00',
          score: 5
        }))
        return new Response(JSON.stringify({ comments: pageComments, productCommentSummary: { commentCount: 79 } }), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        })
      }
      return new Response('<html><title>雷神主机</title></html>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' }
      })
    })
    try {
      const preview = await service.fetchPreview({
        url: 'https://item.jd.com/100264417209.html',
        maxComments: 15,
        includeReplies: true,
        maxParentPages: 3,
        ecomMode: 'safe_probe'
      })
      expect(preview.comments).toHaveLength(15)
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it('persists, reads, and backfills comment images via v26 migration in ContentRepository', () => {
    const repo = new ContentRepository(db)
    const stored = repo.upsertContent({
      platform: 'jd',
      contentId: 'sku-v26',
      url: 'https://item.jd.com/999999.html',
      title: '测试商品',
      author: '测试店',
      publishedAt: null,
      raw: {}
    })

    repo.insertComments(stored.id, [
      {
        platformCommentId: 'c-img-1',
        parentPlatformCommentId: null,
        text: '先只入正文',
        likeCount: 1,
        replyCount: 0,
        publishedAt: '2026-12-08T01:00:00.000Z',
        depth: 1,
        replies: []
      }
    ])
    expect(repo.listComments(stored.id)[0]!.images).toEqual([])

    // ON CONFLICT backfills images_json when images arrive on later collect
    repo.insertComments(stored.id, [
      {
        platformCommentId: 'c-img-1',
        parentPlatformCommentId: null,
        text: '补全图片',
        likeCount: 5,
        replyCount: 0,
        publishedAt: '2026-12-08T01:00:00.000Z',
        depth: 1,
        images: ['https://img30.360buyimg.com/test-a.jpg', 'https://img30.360buyimg.com/test-b.jpg'],
        replies: []
      }
    ])

    const listed = repo.listComments(stored.id)
    expect(listed[0]!.images).toEqual([
      'https://img30.360buyimg.com/test-a.jpg',
      'https://img30.360buyimg.com/test-b.jpg'
    ])
    const queried = repo.queryComments(stored.id, { level: 'parent' })
    expect(queried.comments[0]!.images).toEqual([
      'https://img30.360buyimg.com/test-a.jpg',
      'https://img30.360buyimg.com/test-b.jpg'
    ])
  })

  it('extracts comment images across Taobao, Xiaohongshu, Douyin, and Bilibili', () => {
    const tb = parseTaobaoRatePayload(
      {
        data: {
          rateList: [
            {
              id: 'tb-1',
              userNick: '淘***友',
              feedback: '实物好看',
              feedPicPathList: ['//img.alicdn.com/tb1.jpg', { thumbnail: 'https://img.alicdn.com/tb2.jpg' }],
              appendedFeed: {
                appendedFeedback: '用了一周追评',
                pics: ['//img.alicdn.com/tb-append.jpg']
              }
            }
          ]
        }
      },
      '708968644492'
    )
    expect(tb.comments[0]!.images).toEqual(['https://img.alicdn.com/tb1.jpg', 'https://img.alicdn.com/tb2.jpg'])
    expect(tb.comments[0]!.replies[0]!.images).toEqual(['https://img.alicdn.com/tb-append.jpg'])

    const xhs = parseXiaohongshuComments(
      [
        {
          data: {
            comments: [
              {
                id: 'xhs-1',
                content: '晒图参考',
                like_count: 10,
                pictures: [{ url_default: 'https://sns-img.xhscdn.com/xhs1.jpg' }, { url_pre: '//sns-img.xhscdn.com/xhs2.jpg' }]
              }
            ]
          }
        }
      ],
      20,
      false
    )
    expect(xhs.comments[0]!.images).toEqual(['https://sns-img.xhscdn.com/xhs1.jpg', 'https://sns-img.xhscdn.com/xhs2.jpg'])

    const dy = parseDouyinComment({
      cid: 'dy-1',
      text: '图在这',
      digg_count: 5,
      create_time: 1796700000,
      user: { nickname: '抖友', uid: '123' },
      image_list: [{ origin_url: { url_list: ['https://p3.douyinpic.com/dy1.webp'] } }]
    })
    expect(dy.images).toEqual(['https://p3.douyinpic.com/dy1.webp'])

    const bili = parseCommentPage({
      replies: [
        {
          rpid_str: 'bl-1',
          ctime: 1796700000,
          like: 9,
          rcount: 0,
          member: { uname: 'UP粉', mid_str: '456', level_info: { current_level: 6 } },
          content: {
            message: '截图',
            pictures: [{ img_src: '//i0.hdslb.com/bfs/new_dyn/b1.jpg' }]
          }
        }
      ],
      cursor: { is_end: true }
    })
    expect(bili.comments[0]!.images).toEqual(['https://i0.hdslb.com/bfs/new_dyn/b1.jpg'])
  })

  it('decodes JD defaultGoodCountText Base64 and plain notes safely', () => {
    expect(
      extractJdDefaultGoodNote({
        result: { pageInfo: { data: { defaultGoodCountText: 'NjXkuKrnlKjmiLfpu5jorqTor4Tku7fkuobor6XllYblk4E=' } } }
      })
    ).toBe('65个用户默认评价了该商品')

    expect(
      extractJdDefaultGoodNote({
        pageInfo: { data: { defaultGoodCountText: '12个用户默认评价了该商品' } }
      })
    ).toBe('12个用户默认评价了该商品')

    expect(extractJdDefaultGoodNote({ result: { pageInfo: { data: { defaultGoodCountText: '' } } } })).toBeNull()
    expect(extractJdDefaultGoodNote({ result: { pageInfo: { data: { defaultGoodCountText: 'not!valid' } } } })).toBeNull()
    expect(extractJdDefaultGoodNote({ result: { pageInfo: { data: { defaultGoodCountText: 'AAAA' } } } })).toBeNull()
  })

  it('injects platform-specific Referer headers in IntelMediaCache for comment CDN images', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'goodnews-media-referer-'))
    tempDirs.push(dir)
    const seenReferers: Record<string, string | undefined> = {}
    const tinyJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01])
    const fetchImpl: MediaFetchFn = async (url, init) => {
      seenReferers[url] = init?.headers?.referer
      return {
        ok: true,
        status: 200,
        headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'image/jpeg' : null) },
        arrayBuffer: async () => tinyJpeg.buffer.slice(tinyJpeg.byteOffset, tinyJpeg.byteOffset + tinyJpeg.byteLength)
      }
    }
    const cache = new IntelMediaCache(dir, { fetchImpl })
    const cases = [
      { url: 'https://img30.360buyimg.com/shaidan/sample.jpg.dpg', expectedReferer: 'https://item.jd.com/' },
      { url: 'https://i0.hdslb.com/bfs/new_dyn/sample.jpg', expectedReferer: 'https://www.bilibili.com/' },
      { url: 'https://sns-webpic-qc.xhscdn.com/sample.jpg', expectedReferer: 'https://www.xiaohongshu.com/' },
      { url: 'https://img.alicdn.com/imgextra/sample.jpg', expectedReferer: 'https://item.taobao.com/' },
      { url: 'https://p3-sign.douyinpic.com/sample.jpg', expectedReferer: 'https://www.douyin.com/' }
    ]
    for (const item of cases) {
      const res = await cache.cacheImage(item.url)
      expect(res.ok).toBe(true)
      if (res.ok) expect(res.mime).toBe('image/jpeg')
      expect(seenReferers[item.url]).toBe(item.expectedReferer)
    }
  })
})
