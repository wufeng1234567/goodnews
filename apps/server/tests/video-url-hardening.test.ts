import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { mockFetch } = vi.hoisted(() => ({
  mockFetch: vi.fn()
}))

vi.mock('undici', () => ({
  fetch: mockFetch
}))

import { fetchBilibiliComments, parseBilibiliUrl } from '../src/collectors/bilibili.js'
import { resetBilibiliWbiCacheForTest } from '../src/collectors/bilibili-wbi.js'
import {
  extractAwemeId,
  fetchDouyinComments,
  fetchDouyinShareMeta,
  parseDouyinRouterDataHtml,
  resetDouyinCooldownForTest,
  resolveDouyinUrl
} from '../src/collectors/douyin.js'
import {
  extractFirstUrl,
  isShortUrl,
  normalizeSourceUrl,
  resolveShortUrl,
  stripTrackingQueryParams
} from '../src/collectors/url.js'

function jsonResponse(payload: unknown, status = 200, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json', ...(headers ?? {}) }
  })
}

describe('Round 5 video & url collector hardening', () => {
  beforeEach(() => {
    mockFetch.mockReset()
    resetDouyinCooldownForTest()
    resetBilibiliWbiCacheForTest()
  })

  afterEach(() => {
    resetDouyinCooldownForTest()
    resetBilibiliWbiCacheForTest()
  })

  it('D10/D11/XE-03/XE-04: strips closing quotes, skips iesdouyin short hop, resolves 3.cn HTML JD target and cleans tracking params', async () => {
    expect(extractFirstUrl('分享给你「https://www.bilibili.com/video/BV16QJY6LESZ」快看')).toBe(
      'https://www.bilibili.com/video/BV16QJY6LESZ'
    )
    expect(extractFirstUrl('看看“https://item.jd.com/100232555859.html”不错')).toBe(
      'https://item.jd.com/100232555859.html'
    )

    expect(isShortUrl('https://www.iesdouyin.com/share/video/7714376571141917971/')).toBe(false)
    expect(isShortUrl('https://iesdouyin.com/share/video/7714376571141917971/')).toBe(false)
    expect(isShortUrl('https://v.douyin.com/abc123/')).toBe(true)

    mockFetch.mockResolvedValueOnce(
      new Response(
        `<script>var url = "https://item.jd.com/100232555859.html?extension_id=xyz&jd_pop=abc&abt=0";</script>`,
        { status: 200, headers: { 'content-type': 'text/html' } }
      )
    )
    const resolved = await resolveShortUrl('https://3.cn/test-jd', new AbortController().signal)
    expect(resolved).toBe('https://item.jd.com/100232555859.html?extension_id=xyz&jd_pop=abc&abt=0')

    expect(stripTrackingQueryParams(resolved)).toBe('https://item.jd.com/100232555859.html')
    expect(
      stripTrackingQueryParams(
        'https://detail.tmall.com/item.htm?ali_refid=foo&id=708968644492&skuId=5551372920713&spm=a21n57'
      )
    ).toBe('https://detail.tmall.com/item.htm?id=708968644492&skuId=5551372920713')
    expect(
      stripTrackingQueryParams(
        'https://www.xiaohongshu.com/explore/6aebc8870000000003007fc3?xsec_token=TOK123&xsec_source=pc_feed&utm_source=x'
      )
    ).toBe('https://www.xiaohongshu.com/explore/6aebc8870000000003007fc3?xsec_token=TOK123&xsec_source=pc_feed')
    expect(
      stripTrackingQueryParams('https://www.bilibili.com/video/BV16QJY6LESZ?p=2&vd_source=track&spm_id_from=333')
    ).toBe('https://www.bilibili.com/video/BV16QJY6LESZ?p=2')

    mockFetch.mockResolvedValueOnce(
      new Response(`<script>var hr = 'https://item.m.jd.com/product/100232555859.html?utm_medium=ad';</script>`, {
        status: 200,
        headers: { 'content-type': 'text/html' }
      })
    )
    const normalized = await normalizeSourceUrl('快抢 「https://u.jd.com/aaBBcc」', new AbortController().signal)
    expect(normalized).toBe('https://item.m.jd.com/product/100232555859.html')
  })

  it('D01/D05/D09/D18: matches target aweme_id strictly, avoids leaking sessionid to desktop share page, and parses bare/slides/aweme IDs', async () => {
    const htmlWithRec = `<script>window._ROUTER_DATA = ${JSON.stringify({
      loaderData: {
        rec: {
          aweme_id: '9999999999999999999',
          desc: '推荐广告视频不应该被匹配',
          author: { nickname: '错误推荐作者', uid: '111' },
          statistics: { digg_count: 99 }
        },
        target: {
          aweme_id: '7714376571141917971',
          desc: '真正的特厨探店视频',
          author: { nickname: '特厨隋坡', uid: '49226450213' },
          statistics: { digg_count: 100 }
        }
      }
    })};</script>`
    const parsed = parseDouyinRouterDataHtml(htmlWithRec, '7714376571141917971')
    expect(parsed?.title).toBe('真正的特厨探店视频')
    expect(parsed?.author).toBe('特厨隋坡')

    expect(extractAwemeId('7714376571141917971')).toBe('7714376571141917971')
    expect(extractAwemeId('https://www.iesdouyin.com/share/slides/7714376571141917971/')).toBe('7714376571141917971')
    expect(extractAwemeId('https://www.douyin.com/aweme/detail/7714376571141917971')).toBe('7714376571141917971')

    await resolveDouyinUrl('https://www.douyin.com/video/7714376571141917971?from=v.douyin.com', new AbortController().signal)
    expect(mockFetch).not.toHaveBeenCalled()

    const capturedCookies: string[] = []
    mockFetch.mockImplementation(async (input: unknown, init?: { headers?: Record<string, string> }) => {
      const u = String(input)
      capturedCookies.push(`${u}::${init?.headers?.cookie ?? ''}`)
      if (u.includes('iesdouyin.com')) return new Response('<html></html>', { status: 200 })
      return new Response('<html><title>桌面分享标题 - 抖音</title></html>', { status: 200 })
    })
    const meta = await fetchDouyinShareMeta(
      '7714376571141917971',
      new AbortController().signal,
      'ttwid=GUEST_ONLY; sessionid=SECRET_DOUYIN_SESSION'
    )
    expect(meta?.title).toBe('桌面分享标题')
    for (const entry of capturedCookies) {
      expect(entry).not.toContain('SECRET_DOUYIN_SESSION')
    }
  })

  it('D04: guest Douyin triggers browser fallback on HTTP block even when includeReplies=false (with maxReplyRoots=0)', async () => {
    const fallbackCalls: Array<{ includeReplies: boolean; maxReplyRoots?: number }> = []
    mockFetch.mockImplementation(async (input: unknown) => {
      const u = String(input)
      if (u.includes('/ttwid/union/register/')) {
        const res = jsonResponse({ status_code: 0 })
        Object.defineProperty(res.headers, 'getSetCookie', {
          value: () => ['ttwid=GUEST_TTWID_D04; Path=/']
        })
        return res
      }
      return jsonResponse({ status_code: 0, comments: [], total: 12 })
    })

    const result = await fetchDouyinComments({
      awemeId: '7714376571141917971',
      maxComments: 10,
      includeReplies: false,
      signal: new AbortController().signal,
      browserFallbackFn: async (opts) => {
        fallbackCalls.push({ includeReplies: opts.includeReplies, maxReplyRoots: opts.maxReplyRoots })
        return {
          comments: [
            {
              platformCommentId: 'dy-p1',
              parentPlatformCommentId: null,
              text: '浏览器补采的一级评论',
              likeCount: 88,
              replyCount: 5,
              publishedAt: null,
              depth: 1,
              authorName: '测试用户',
              authorUid: 'u1',
              authorAvatar: null,
              authorUrl: null,
              ipLocation: '北京',
              replies: []
            }
          ],
          warnings: [],
          replyRootsExpanded: 0,
          replyRequestsFetched: 0,
          requestsUsed: 1
        }
      }
    })

    expect(fallbackCalls).toEqual([{ includeReplies: false, maxReplyRoots: 0 }])
    expect(result.comments).toHaveLength(1)
    expect(result.warnings).toContain('douyin_browser_assisted')
  })

  it('D02: breaks Douyin reply loop cleanly on HTTP 429 rate limit with douyin_rate_limited warning', async () => {
    let replyCalls = 0
    mockFetch.mockImplementation(async (input: unknown) => {
      const u = String(input)
      if (u.includes('/comment/list/reply/')) {
        replyCalls += 1
        return new Response('rate limit', { status: 429 })
      }
      if (u.includes('/comment/list/')) {
        return jsonResponse({
          status_code: 0,
          has_more: 0,
          total: 2,
          comments: [
            { cid: '101', text: '热评一', digg_count: 50, reply_comment_total: 4, user: { nickname: 'A' } },
            { cid: '102', text: '热评二', digg_count: 40, reply_comment_total: 3, user: { nickname: 'B' } }
          ]
        })
      }
      return jsonResponse({})
    })

    const res = await fetchDouyinComments({
      awemeId: '7714376571141917971',
      maxComments: 20,
      includeReplies: true,
      maxReplyRoots: 2,
      cookie: 'ttwid=T1; sessionid=S1',
      signal: new AbortController().signal
    })

    expect(replyCalls).toBe(1)
    expect(res.comments).toHaveLength(2)
    expect(res.warnings).toContain('douyin_rate_limited')
    expect(res.warnings).not.toContain('douyin_replies_failed')
  })

  it('D12/D13/D15: parses lowercase bv, player/list URLs, maps Bilibili 403/404/-403 errors and avoids 412 substring false positive', async () => {
    expect(parseBilibiliUrl('https://www.bilibili.com/video/bv16QJY6LESZ')).toEqual({ bvid: 'BV16QJY6LESZ' })
    expect(parseBilibiliUrl('https://player.bilibili.com/player.html?bvid=bv16QJY6LESZ&page=1')).toEqual({
      bvid: 'BV16QJY6LESZ'
    })
    expect(parseBilibiliUrl('https://www.bilibili.com/list/watchlater?bvid=bv1hBkSzUEwx')).toEqual({
      bvid: 'BV1hBkSzUEwx'
    })
    expect(parseBilibiliUrl('https://player.bilibili.com/player.html?aid=987654')).toEqual({ aid: 987654 })

    const mockWbi = async (input: unknown) => {
      const u = String(input)
      if (u.includes('/getbuvid')) return jsonResponse({ code: 0, data: { buvid: 'B-TEST' } })
      if (u.includes('/nav')) {
        return jsonResponse({
          code: 0,
          data: { wbi_img: { img_url: 'https://i0.hdslb.com/bfs/wbi/a.png', sub_url: 'https://i0.hdslb.com/bfs/wbi/b.png' } }
        })
      }
      return null
    }

    // -403 -> AUTH_REQUIRED on first fetch
    mockFetch.mockImplementation(async (input: unknown) => {
      const base = await mockWbi(input)
      if (base) return base
      return jsonResponse({ code: -403, message: '权限不足' })
    })
    await expect(
      fetchBilibiliComments({ aid: 100, maxComments: 20, includeReplies: false, signal: new AbortController().signal })
    ).rejects.toMatchObject({ code: 'AUTH_REQUIRED' })

    // HTTP 404 -> EMPTY_RESULT
    resetBilibiliWbiCacheForTest()
    mockFetch.mockImplementation(async (input: unknown) => {
      const base = await mockWbi(input)
      if (base) return base
      return new Response('not found', { status: 404 })
    })
    await expect(
      fetchBilibiliComments({ aid: 100, maxComments: 20, includeReplies: false, signal: new AbortController().signal })
    ).rejects.toMatchObject({ code: 'EMPTY_RESULT' })

    // HTTP 403 on page 2 after page 1 returns data -> graceful rateLimited partial return (PLATFORM_BLOCKED caught)
    resetBilibiliWbiCacheForTest()
    let mainCalls = 0
    mockFetch.mockImplementation(async (input: unknown) => {
      const base = await mockWbi(input)
      if (base) return base
      mainCalls += 1
      if (mainCalls === 1) {
        return jsonResponse({
          code: 0,
          data: {
            cursor: { next: 2, is_end: false },
            replies: [{ rpid_str: '9001', content: { message: '第一页评论' }, like: 5, rcount: 0, member: { uname: 'UP粉丝', mid: 7 } }]
          }
        })
      }
      return new Response('forbidden', { status: 403 })
    })
    const partial = await fetchBilibiliComments({
      aid: 100,
      maxComments: 40,
      maxParentPages: 2,
      includeReplies: false,
      signal: new AbortController().signal
    })
    expect(partial.comments).toHaveLength(1)
    expect(partial.warnings).toContain('bilibili_rate_limited')

    // D13: error message containing "41299" is NOT treated as HTTP 412 block
    resetBilibiliWbiCacheForTest()
    let errCalls = 0
    mockFetch.mockImplementation(async (input: unknown) => {
      const base = await mockWbi(input)
      if (base) return base
      errCalls += 1
      if (errCalls === 1) {
        return jsonResponse({
          code: 0,
          data: {
            cursor: { next: 2, is_end: false },
            replies: [{ rpid_str: '9002', content: { message: '第一页' }, like: 1, rcount: 0, member: { uname: 'A', mid: 8 } }]
          }
        })
      }
      // Classic fallback will also get this non-block error message containing digits "412"
      return jsonResponse({ code: 12061, message: '视频 41299 异常' })
    })
    await expect(
      fetchBilibiliComments({
        aid: 100,
        maxComments: 40,
        maxParentPages: 2,
        includeReplies: false,
        signal: new AbortController().signal
      })
    ).rejects.toMatchObject({ code: 'EMPTY_RESULT' })
  })
})
