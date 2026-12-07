import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as Undici from 'undici'
import { Response, fetch } from 'undici'
import type { Page } from 'playwright-core'

const { playwrightMocks } = vi.hoisted(() => ({
  playwrightMocks: {
    launch: vi.fn(),
    launchPersistentContext: vi.fn()
  }
}))

vi.mock('undici', async (importOriginal) => {
  const actual = await importOriginal<typeof Undici>()
  return { ...actual, fetch: vi.fn() }
})

vi.mock('playwright-core', () => ({
  chromium: {
    launch: playwrightMocks.launch,
    launchPersistentContext: playwrightMocks.launchPersistentContext
  }
}))

import { fetchBilibiliComments, parseCommentPage } from '../src/collectors/bilibili.js'
import { resetBilibiliWbiCacheForTest } from '../src/collectors/bilibili-wbi.js'
import { collectorError } from '../src/collectors/base.js'
import {
  fetchDouyinComments,
  getDouyinCooldownUntil,
  parseDouyinComment,
  resetDouyinCooldownForTest
} from '../src/collectors/douyin.js'
import {
  browserFetchDouyinJson,
  DOUYIN_STALLED_SENTINEL,
  fetchDouyinCommentsViaBrowser
} from '../src/collectors/douyin-browser.js'
import {
  fetchXiaohongshuNote
} from '../src/collectors/xiaohongshu.js'
import {
  extractInitialComments,
  parseXiaohongshuInitialStateHtml,
  parseXhsCount,
  resetXiaohongshuRiskStateForTest
} from '../src/collectors/xiaohongshu-public.js'
import {
  expandGuardedReplyButtons,
  extractRenderedXhsDomComments
} from '../src/collectors/xiaohongshu-dom.js'

const mockFetch = vi.mocked(fetch)

const jsonRes = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

function mockBilibiliHandshake(): (url: string) => Response | null {
  return (url: string) => {
    if (url.includes('/x/web-frontend/getbuvid')) {
      return jsonRes({ code: 0, data: { buvid: 'anon-buvid-test' } })
    }
    if (url.includes('/x/web-interface/nav')) {
      return jsonRes({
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

beforeEach(() => {
  mockFetch.mockReset()
  playwrightMocks.launch.mockReset()
  playwrightMocks.launchPersistentContext.mockReset()
  resetBilibiliWbiCacheForTest()
  resetDouyinCooldownForTest()
  resetXiaohongshuRiskStateForTest()
})

afterEach(() => {
  resetBilibiliWbiCacheForTest()
  resetDouyinCooldownForTest()
  resetXiaohongshuRiskStateForTest()
})

describe('Bilibili hot/pinned replies and guest preview transparency', () => {
  it('merges upper.top, top_replies, hots, replies with dedupe and inline sub-replies', () => {
    const page = parseCommentPage({
      cursor: { next: 0, is_end: true, all_count: 88 },
      upper: {
        top: {
          rpid: 1001,
          like: 500,
          rcount: 2,
          ctime: 1700000000,
          content: { message: 'UP主置顶说明' },
          replies: [
            { rpid: 10011, like: 30, rcount: 0, ctime: 1700000010, content: { message: '置顶楼中楼' } }
          ]
        }
      },
      top_replies: [{ rpid: 1002, like: 320, rcount: 1, ctime: 1700000020, content: { message: '官方热评' } }],
      hots: [
        { rpid: 1001, like: 500, rcount: 2, ctime: 1700000000, content: { message: 'UP主置顶说明' } },
        { rpid: 1003, like: 210, rcount: 3, ctime: 1700000030, content: { message: '热区高赞' } }
      ],
      replies: [
        { rpid: 1002, like: 320, rcount: 1, ctime: 1700000020, content: { message: '官方热评' } },
        { rpid: 1004, like: 15, rcount: 0, ctime: 1700000040, content: { message: '普通评论' } }
      ]
    })

    expect(page.comments.map((c) => c.platformCommentId)).toEqual(['1001', '1002', '1003', '1004'])
    expect(page.comments[0]?.replies[0]).toMatchObject({
      platformCommentId: '10011',
      parentPlatformCommentId: '1001',
      depth: 2,
      text: '置顶楼中楼'
    })
    expect(page.cursorAllCount).toBe(88)
    expect(page.isEnd).toBe(true)
  })

  it('merges /reply/reply into inline replies, retains unexpanded inline replies, and emits bilibili_guest_top_preview', async () => {
    const handshake = mockBilibiliHandshake()
    mockFetch.mockImplementation(async (input) => {
      const url = String(input)
      const base = handshake(url)
      if (base) return base
      if (url.includes('/x/v2/reply/wbi/main')) {
        return jsonRes({
          code: 0,
          data: {
            cursor: { next: 0, is_end: true, all_count: 120 },
            upper: {
              top: {
                rpid: 201,
                like: 900,
                rcount: 5,
                ctime: 1700000100,
                content: { message: '置顶父评' },
                replies: [
                  { rpid: 2011, like: 45, rcount: 0, ctime: 1700000110, content: { message: '内联热评1' } }
                ]
              }
            },
            replies: [
              {
                rpid: 202,
                like: 120,
                rcount: 4,
                ctime: 1700000200,
                content: { message: '第二热评' },
                replies: [
                  { rpid: 2021, like: 22, rcount: 0, ctime: 1700000210, content: { message: '未展开父楼的内联子评' } }
                ]
              },
              { rpid: 203, like: 80, rcount: 0, ctime: 1700000300, content: { message: '第三热评' } }
            ]
          }
        })
      }
      if (url.includes('/x/v2/reply/reply')) {
        return jsonRes({
          code: 0,
          data: {
            replies: [
              { rpid: 2011, like: 45, rcount: 0, ctime: 1700000110, content: { message: '内联热评1' } },
              { rpid: 2012, like: 88, rcount: 0, ctime: 1700000120, content: { message: '完整子楼更热回复' } }
            ]
          }
        })
      }
      return jsonRes({}, 404)
    })

    const res = await fetchBilibiliComments({
      aid: 998877,
      maxComments: 20,
      includeReplies: true,
      maxReplyRoots: 1,
      signal: new AbortController().signal
    })

    expect(res.warnings).toContain('bilibili_guest_top_preview')
    expect(res.comments[0]?.replies.map((r) => r.platformCommentId)).toEqual(['2012', '2011'])
    expect(res.comments[1]?.replies.map((r) => r.platformCommentId)).toEqual(['2021'])

    const noRepliesRes = await fetchBilibiliComments({
      aid: 998877,
      maxComments: 20,
      includeReplies: false,
      cookie: 'SESSDATA=valid_sess_token',
      expectedTotalCount: 120,
      signal: new AbortController().signal
    })
    expect(noRepliesRes.warnings).not.toContain('bilibili_guest_top_preview')
    expect(noRepliesRes.comments.every((c) => c.replies.length === 0)).toBe(true)
  })
})

describe('Douyin inline reply_comment, browser fallback and STALLED circuit breaker', () => {
  it('parses inline reply_comment array into depth=2 replies', () => {
    const parsed = parseDouyinComment({
      cid: 'd-root-1',
      text: '抖音主评',
      digg_count: '2.5万',
      reply_comment_total: 4,
      create_time: 1700000000,
      reply_comment: [
        { cid: 'd-sub-1', text: '内联子评A', digg_count: 18, create_time: 1700000010 },
        { cid: 'd-sub-1', text: '内联子评A重复', digg_count: 18, create_time: 1700000010 }
      ]
    })

    expect(parsed.likeCount).toBe(25000)
    expect(parsed.replies).toHaveLength(1)
    expect(parsed.replies[0]).toMatchObject({
      platformCommentId: 'd-sub-1',
      parentPlatformCommentId: 'd-root-1',
      depth: 2,
      text: '内联子评A'
    })
  })

  it('uses browserFallbackFn to enrich guest replies and preserves HTTP comments on CAPABILITY_UNAVAILABLE', async () => {
    mockFetch.mockImplementation(async () =>
      jsonRes({
        status_code: 0,
        has_more: false,
        cursor: '0',
        comments: [{ cid: 'r1', text: 'HTTP父评1', digg_count: 50, reply_comment_total: 3, create_time: 1700000000 }]
      })
    )

    const enriched = await fetchDouyinComments({
      awemeId: '7706972902813420838',
      maxComments: 20,
      includeReplies: true,
      cookie: 'ttwid=mock_ttwid',
      signal: new AbortController().signal,
      browserFallbackFn: async () => ({
        comments: [
          {
            platformCommentId: 'r1',
            parentPlatformCommentId: null,
            text: 'HTTP父评1',
            likeCount: 55,
            replyCount: 3,
            publishedAt: null,
            depth: 1,
            replies: [
              {
                platformCommentId: 's1',
                parentPlatformCommentId: 'r1',
                text: '浏览器补充楼中楼',
                likeCount: 99,
                replyCount: 0,
                publishedAt: null,
                depth: 2,
                replies: []
              }
            ]
          }
        ],
        warnings: [],
        replyRootsExpanded: 1,
        replyRequestsFetched: 1,
        requestsUsed: 2
      })
    })

    expect(enriched.warnings).toContain('douyin_browser_assisted')
    expect(enriched.comments[0]?.replies.map((r) => r.platformCommentId)).toEqual(['s1'])
    expect(enriched.fetchStats.replyRootsExpanded).toBe(1)

    const degraded = await fetchDouyinComments({
      awemeId: '7706972902813420838',
      maxComments: 20,
      includeReplies: true,
      cookie: 'ttwid=mock_ttwid',
      signal: new AbortController().signal,
      browserFallbackFn: async () => {
        throw collectorError('CAPABILITY_UNAVAILABLE', 'Chrome missing')
      }
    })

    expect(degraded.comments).toHaveLength(1)
    expect(degraded.comments[0]?.text).toBe('HTTP父评1')
    expect(degraded.warnings).toContain('douyin_replies_need_login')
    expect(getDouyinCooldownUntil()).toBeNull()

    mockFetch.mockResolvedValueOnce(jsonRes({ status_code: 0, total: 15, comments: [] }))
    const rescued = await fetchDouyinComments({
      awemeId: '7706972902813420838',
      maxComments: 20,
      includeReplies: true,
      cookie: 'ttwid=mock_ttwid',
      signal: new AbortController().signal,
      browserFallbackFn: async () => ({
        comments: [
          {
            platformCommentId: 'b1',
            parentPlatformCommentId: null,
            text: '浏览器兜底父评',
            likeCount: 120,
            replyCount: 1,
            publishedAt: null,
            depth: 1,
            replies: [
              {
                platformCommentId: 'bs1',
                parentPlatformCommentId: 'b1',
                text: '浏览器兜底子评',
                likeCount: 30,
                replyCount: 0,
                publishedAt: null,
                depth: 2,
                replies: []
              }
            ]
          }
        ],
        warnings: [],
        replyRootsExpanded: 1,
        replyRequestsFetched: 1,
        requestsUsed: 2
      })
    })
    expect(rescued.warnings).toContain('douyin_browser_assisted')
    expect(rescued.comments.map((c) => c.platformCommentId)).toEqual(['b1'])
    expect(rescued.comments[0]?.replies.map((r) => r.platformCommentId)).toEqual(['bs1'])
    expect(getDouyinCooldownUntil()).toBeNull()
  })

  it('triggers 15-min cooldown and PLATFORM_BLOCKED on STALLED sentinel and captcha container', async () => {
    const riskSpy = vi.fn()
    const fakeStalledPage = {
      evaluate: vi.fn().mockResolvedValue(DOUYIN_STALLED_SENTINEL)
    } as unknown as Page

    await expect(
      browserFetchDouyinJson(fakeStalledPage, '/aweme/v1/web/comment/list/', riskSpy)
    ).rejects.toMatchObject({ code: 'PLATFORM_BLOCKED', message: expect.stringMatching(/__douyin_stalled__/) })
    expect(riskSpy).toHaveBeenCalledTimes(1)

    mockFetch.mockResolvedValueOnce(
      jsonRes({
        status_code: 0,
        has_more: false,
        cursor: '0',
        comments: [{ cid: 'r1', text: 'HTTP父评1', digg_count: 50, reply_comment_total: 2 }]
      })
    )

    await expect(
      fetchDouyinComments({
        awemeId: '7706972902813420838',
        maxComments: 20,
        includeReplies: true,
        cookie: 'ttwid=mock_ttwid',
        signal: new AbortController().signal,
        browserFallbackFn: async (opts) => {
          opts.onRiskTriggered?.('stalled')
          throw collectorError('PLATFORM_BLOCKED', 'stalled')
        }
      })
    ).rejects.toMatchObject({ code: 'PLATFORM_BLOCKED' })
    expect(getDouyinCooldownUntil()).not.toBeNull()

    const closeContext = vi.fn().mockResolvedValue(undefined)
    const closeBrowser = vi.fn().mockResolvedValue(undefined)
    const captchaPage = {
      on: vi.fn(),
      goto: vi.fn().mockResolvedValue(undefined),
      waitForTimeout: vi.fn().mockResolvedValue(undefined),
      evaluate: vi.fn().mockResolvedValue(true)
    }
    playwrightMocks.launch.mockResolvedValueOnce({
      newContext: vi.fn().mockResolvedValue({
        addInitScript: vi.fn().mockResolvedValue(undefined),
        addCookies: vi.fn().mockResolvedValue(undefined),
        pages: vi.fn().mockReturnValue([captchaPage]),
        close: closeContext
      }),
      close: closeBrowser
    })

    const onRisk = vi.fn()
    await expect(
      fetchDouyinCommentsViaBrowser({
        awemeId: '7706972902813420838',
        maxComments: 10,
        includeReplies: true,
        signal: new AbortController().signal,
        onRiskTriggered: onRisk
      })
    ).rejects.toMatchObject({ code: 'PLATFORM_BLOCKED' })
    expect(onRisk).toHaveBeenCalledTimes(1)
    expect(closeContext).toHaveBeenCalled()
    expect(closeBrowser).toHaveBeenCalled()
  })
})

describe('Xiaohongshu SSR sub_comments, k-count parsing and DOM heat expansion', () => {
  it('parses k/w/万 counts and sorts SSR sub_comments by likes descending', () => {
    expect(parseXhsCount('3.5k')).toBe(3500)
    expect(parseXhsCount('1.2w')).toBe(12000)
    expect(parseXhsCount('1.2万')).toBe(12000)

    const comments = extractInitialComments([
      {
        id: 'x1',
        content: '小红书主评',
        like_count: '3.5k',
        sub_comment_count: 2,
        sub_comments: [
          { id: 'xs1', content: '低赞子评', like_count: 12, create_time: 1700000010 },
          { id: 'xs2', content: '高赞子评', like_count: '1.2k', create_time: 1700000020 }
        ]
      }
    ])

    expect(comments[0]?.likeCount).toBe(3500)
    expect(comments[0]?.replies.map((r) => r.platformCommentId)).toEqual(['xs2', 'xs1'])
    expect(comments[0]?.replies[0]?.parentPlatformCommentId).toBe('x1')

    const html = `<html><script>window.__INITIAL_STATE__=${JSON.stringify({
      note: {
        noteDetailMap: {
          n1: {
            note: { noteId: 'n1', title: '测试笔记', desc: '正文' },
            comments: {
              list: [
                {
                  id: 'r1',
                  content: '主评',
                  likeCount: '3.5k',
                  subComments: [
                    { id: 's1', content: 'A', likeCount: 5 },
                    { id: 's2', content: 'B', likeCount: 90 }
                  ]
                }
              ]
            }
          }
        }
      }
    })};</script></html>`
    const ssr = parseXiaohongshuInitialStateHtml(html, 'https://www.xiaohongshu.com/explore/n1')
    expect(ssr?.initialComments[0]?.likeCount).toBe(3500)
    expect(ssr?.initialComments[0]?.replies.map((r) => r.platformCommentId)).toEqual(['s2', 's1'])
  })

  it('expands reply buttons in descending heat order and extracts rendered DOM comments', async () => {
    const clickedSelectors: string[] = []
    const fakePage = {
      url: () => 'https://www.xiaohongshu.com/explore/n1',
      evaluate: vi.fn().mockResolvedValueOnce([
        { idx: 2, heatScore: 900 },
        { idx: 1, heatScore: 40 }
      ]),
      locator: (selector: string) => ({
        first: () => ({
          count: async () => 1,
          scrollIntoViewIfNeeded: async () => undefined,
          click: async () => {
            clickedSelectors.push(selector)
          },
          locator: () => ({ click: async () => undefined })
        })
      }),
      waitForResponse: vi.fn().mockResolvedValue({}),
      waitForTimeout: vi.fn().mockResolvedValue(undefined)
    } as unknown as Page

    const clicks = await expandGuardedReplyButtons(
      fakePage,
      new AbortController().signal,
      () => false,
      6
    )
    expect(clicks).toBe(2)
    expect(clickedSelectors).toEqual(['[data-xhs-expand-idx="2"]', '[data-xhs-expand-idx="1"]'])

    const domPage = {
      evaluate: vi.fn().mockResolvedValue([
        {
          platformCommentId: 'dom-1',
          parentPlatformCommentId: null,
          text: 'DOM首屏评论',
          likeCount: 88,
          replyCount: 1,
          publishedAt: null,
          depth: 0,
          replies: [
            {
              platformCommentId: 'dom-1-sub',
              parentPlatformCommentId: 'dom-1',
              text: 'DOM子评论',
              likeCount: 15,
              replyCount: 0,
              publishedAt: null,
              depth: 1,
              replies: []
            }
          ]
        }
      ])
    } as unknown as Page

    const domComments = await extractRenderedXhsDomComments(domPage)
    expect(domComments).toHaveLength(1)
    expect(domComments[0]?.replies[0]?.text).toBe('DOM子评论')

    const noteUrl = 'https://www.xiaohongshu.com/explore/n99?xsec_token=demo'
    const closeCtx = vi.fn().mockResolvedValue(undefined)
    const closeBr = vi.fn().mockResolvedValue(undefined)
    const fakeXhsPage = {
      url: () => noteUrl,
      on: vi.fn(),
      goto: vi.fn().mockResolvedValue(undefined),
      waitForTimeout: vi.fn().mockResolvedValue(undefined),
      waitForResponse: vi.fn().mockResolvedValue(null),
      mouse: { wheel: vi.fn().mockResolvedValue(undefined) },
      evaluate: vi
        .fn()
        .mockResolvedValueOnce({
          note_id: 'n99',
          title: '测试标题',
          desc: '正文',
          time: 1700000000000,
          user: { nickname: '作者' }
        })
        .mockResolvedValueOnce([
          {
            platformCommentId: 'dom-only-1',
            parentPlatformCommentId: null,
            text: '仅DOM首屏评论',
            likeCount: 66,
            replyCount: 1,
            publishedAt: null,
            depth: 0,
            replies: [
              {
                platformCommentId: 'dom-only-sub',
                parentPlatformCommentId: 'dom-only-1',
                text: '仅DOM子评',
                likeCount: 9,
                replyCount: 0,
                publishedAt: null,
                depth: 1,
                replies: []
              }
            ]
          }
        ])
    }
    playwrightMocks.launch.mockResolvedValueOnce({
      newContext: vi.fn().mockResolvedValue({
        addInitScript: vi.fn().mockResolvedValue(undefined),
        addCookies: vi.fn().mockResolvedValue(undefined),
        pages: vi.fn().mockReturnValue([fakeXhsPage]),
        close: closeCtx
      }),
      close: closeBr
    })

    const xhsRes = await fetchXiaohongshuNote({
      url: noteUrl,
      mode: 'guarded_comments',
      maxComments: 20,
      includeReplies: true,
      maxParentPages: 1,
      maxReplyRoots: 0,
      cookie: 'web_session=dummy',
      fetchPublicNoteFn: async () => ({
        content: {
          platform: 'xiaohongshu',
          contentId: 'n99',
          url: noteUrl,
          title: '测试标题',
          author: '作者',
          publishedAt: null,
          raw: {}
        },
        images: [],
        tags: [],
        metrics: {},
        initialComments: []
      }),
      signal: new AbortController().signal
    })

    expect(xhsRes.comments.map((c) => c.platformCommentId)).toEqual(['dom-only-1'])
    expect(xhsRes.comments[0]?.replies.map((r) => r.platformCommentId)).toEqual(['dom-only-sub'])
    expect(closeCtx).toHaveBeenCalled()
    expect(closeBr).toHaveBeenCalled()
  })
})
