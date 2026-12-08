import { createHash } from 'node:crypto'
import type * as Undici from 'undici'
import { Response, fetch } from 'undici'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  fetchBilibiliComments,
  fetchBilibiliCreatorVideos,
  parseBilibiliSpaceUrl
} from '../src/collectors/bilibili.js'
import {
  encodeWbiParams,
  ensureBilibiliGuestBuvid,
  getBilibiliMixinKey,
  getBilibiliWbiKeys,
  resetBilibiliWbiCacheForTest
} from '../src/collectors/bilibili-wbi.js'
import { platformCapabilityList } from '../src/collectors/capabilities.js'
import {
  extractAwemeId,
  fetchDouyinComments,
  fetchDouyinShareMeta,
  getDouyinCooldownUntil,
  parseDouyinRouterDataHtml,
  resetDouyinCooldownForTest
} from '../src/collectors/douyin.js'
import { containsSupportedUrl, detectPlatformByUrl, extractFirstUrl, isShortUrl } from '../src/collectors/url.js'
import {
  fetchXiaohongshuNote,
  isXiaohongshuUrl,
  parseXiaohongshuComments,
  parseXiaohongshuContent
} from '../src/collectors/xiaohongshu.js'
import {
  fetchXiaohongshuPublicNote,
  getXiaohongshuRiskState,
  isXiaohongshuRiskPayload,
  parseXiaohongshuInitialStateHtml,
  recordXiaohongshuRiskCooldown,
  resetXiaohongshuRiskStateForTest,
  toXhsIso
} from '../src/collectors/xiaohongshu-public.js'

vi.mock('undici', async (importOriginal) => {
  const actual = await importOriginal<typeof Undici>()
  return { ...actual, fetch: vi.fn() }
})

const playwrightLaunchSpy = vi.fn()
vi.mock('playwright-core', () => ({
  chromium: { launch: playwrightLaunchSpy, launchPersistentContext: playwrightLaunchSpy }
}))

const mockFetch = vi.mocked(fetch)
const IMG_KEY = '7cd084941338484aae1ad9425b84077c'
const SUB_KEY = '4932caff0ff746eab6f01bf08b70ac45'

const jsonRes = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const htmlRes = (html: string, status = 200, url?: string) => {
  const res = new Response(html, { status, headers: { 'content-type': 'text/html; charset=utf-8' } })
  if (url) Object.defineProperty(res, 'url', { value: url, configurable: true })
  return res
}

function mockBilibiliBase(arcHandler: () => Response) {
  mockFetch.mockImplementation(async (input) => {
    const url = String(input)
    if (url.includes('/getbuvid')) return jsonRes({ code: 0, data: { buvid: 'anon-buvid3-xyz' } })
    if (url.includes('/nav')) {
      return jsonRes({
        code: 0,
        data: {
          wbi_img: {
            img_url: `https://i0.hdslb.com/bfs/wbi/${IMG_KEY}.png`,
            sub_url: `https://i0.hdslb.com/bfs/wbi/${SUB_KEY}.png`
          }
        }
      })
    }
    return arcHandler()
  })
}

beforeEach(() => {
  mockFetch.mockReset()
  playwrightLaunchSpy.mockReset()
  resetBilibiliWbiCacheForTest()
  resetDouyinCooldownForTest()
  resetXiaohongshuRiskStateForTest()
})

afterEach(() => {
  resetBilibiliWbiCacheForTest()
  resetDouyinCooldownForTest()
  resetXiaohongshuRiskStateForTest()
})

describe('url.ts platform and short-link detection', () => {
  it('recognizes xhslink.cn, rednote.com, space.bilibili.com, v.douyin.com and modal_id', () => {
    expect(detectPlatformByUrl('https://xhslink.cn/a/demo123')).toBe('xiaohongshu')
    expect(isShortUrl('https://xhslink.cn/a/demo123')).toBe(true)
    expect(isXiaohongshuUrl('https://xhslink.cn/a/demo123')).toBe(true)

    expect(detectPlatformByUrl('https://www.rednote.com/explore/note001')).toBe('xiaohongshu')
    expect(isXiaohongshuUrl('https://www.rednote.com/explore/note001')).toBe(true)
    expect(containsSupportedUrl('分享笔记 https://www.rednote.com/explore/note001！')).toBe(true)

    expect(detectPlatformByUrl('https://space.bilibili.com/946974')).toBe('bilibili')
    expect(isShortUrl('https://space.bilibili.com/946974')).toBe(false)
    expect(containsSupportedUrl('UP主页 https://space.bilibili.com/946974')).toBe(true)

    expect(detectPlatformByUrl('https://v.douyin.com/demoShort/')).toBe('douyin')
    expect(isShortUrl('https://v.douyin.com/demoShort/')).toBe(true)

    const modalUrl = extractFirstUrl('推荐 https://www.douyin.com/jingxuan?modal_id=7706972902813420838，快看')
    expect(modalUrl).toBe('https://www.douyin.com/jingxuan?modal_id=7706972902813420838')
    expect(detectPlatformByUrl(modalUrl!)).toBe('douyin')
    expect(extractAwemeId(modalUrl!)).toBe('7706972902813420838')
  })
})

describe('bilibili-wbi.ts WBI signing and cache reset', () => {
  it('produces a deterministic 32-char mixin key', () => {
    const mixin1 = getBilibiliMixinKey(IMG_KEY, SUB_KEY)
    expect(mixin1).toHaveLength(32)
    expect(mixin1).toBe(getBilibiliMixinKey(IMG_KEY, SUB_KEY))
    expect(mixin1).toBe('ea1db124af3c7062474693fa704f4ff8')
  })

  it("sorts params, strips [!'()*] and computes deterministic w_rid with fixed nowSec", () => {
    const query = encodeWbiParams(
      { z_key: "hello!'()*world", a_key: 'first', mid: 946974 },
      IMG_KEY,
      SUB_KEY,
      1700000000
    )
    const parts = query.split('&')
    expect(parts.map((p) => p.split('=')[0])).toEqual(['a_key', 'mid', 'wts', 'z_key', 'w_rid'])
    expect(query).toContain('z_key=helloworld')
    expect(query).not.toMatch(/[!'()*]/)

    const unsigned = parts.slice(0, -1).join('&')
    const expectedRid = createHash('md5')
      .update(`${unsigned}${getBilibiliMixinKey(IMG_KEY, SUB_KEY)}`)
      .digest('hex')
    expect(query).toBe(`${unsigned}&w_rid=${expectedRid}`)
  })

  it('caches and resets buvid3 and wbi keys via resetBilibiliWbiCacheForTest', async () => {
    mockBilibiliBase(() => jsonRes({ code: 0, data: {} }))
    const ac = new AbortController()

    const c1 = await ensureBilibiliGuestBuvid(ac.signal)
    const c2 = await ensureBilibiliGuestBuvid(ac.signal)
    const k1 = await getBilibiliWbiKeys(ac.signal, c1)
    const k2 = await getBilibiliWbiKeys(ac.signal, c1)
    expect(c1).toBe('buvid3=anon-buvid3-xyz')
    expect(c2).toBe('buvid3=anon-buvid3-xyz')
    expect(k1).toEqual({ imgKey: IMG_KEY, subKey: SUB_KEY })
    expect(k2).toEqual({ imgKey: IMG_KEY, subKey: SUB_KEY })
    expect(mockFetch).toHaveBeenCalledTimes(2)

    resetBilibiliWbiCacheForTest()
    await ensureBilibiliGuestBuvid(ac.signal)
    await getBilibiliWbiKeys(ac.signal)
    expect(mockFetch).toHaveBeenCalledTimes(4)
  })
})

describe('bilibili.ts creator feed and risk interception', () => {
  it('validates space.bilibili.com urls', () => {
    expect(parseBilibiliSpaceUrl('https://space.bilibili.com/946974')).toEqual({ mid: '946974' })
    expect(parseBilibiliSpaceUrl('https://space.bilibili.com/946974/video?tid=0&pn=1')).toEqual({ mid: '946974' })
    expect(parseBilibiliSpaceUrl('https://www.bilibili.com/video/BV1xx411c7mD')).toBeNull()
    expect(parseBilibiliSpaceUrl('https://space.bilibili.com/not_digits')).toBeNull()
    expect(parseBilibiliSpaceUrl('invalid-url')).toBeNull()
  })

  it('fetches creator videos with guest buvid3 and WBI signed arc/search request', async () => {
    mockBilibiliBase(() =>
      jsonRes({
        code: 0,
        data: {
          page: { count: 1 },
          list: {
            vlist: [
              {
                bvid: 'BV1TestVideo01',
                aid: 1001,
                title: '<em class="keyword">测试</em>投稿标题',
                description: '视频简介',
                author: '测试UP主',
                pic: '//i0.hdslb.com/bfs/archive/cover.jpg',
                created: 1700000000,
                length: '03:20',
                play: 5432,
                comment: 18
              }
            ]
          }
        }
      })
    )

    const result = await fetchBilibiliCreatorVideos('946974', { limit: 10, signal: new AbortController().signal })
    expect(result).toMatchObject({ ok: true, mid: '946974', author: '测试UP主', fetchStrategy: 'wbi_guest', total: 1 })
    expect(result.items[0]).toMatchObject({
      bvid: 'BV1TestVideo01',
      aid: 1001,
      title: '测试投稿标题',
      pic: 'https://i0.hdslb.com/bfs/archive/cover.jpg',
      playCount: 5432,
      commentCount: 18
    })

    const arcCall = mockFetch.mock.calls.find(([u]) => String(u).includes('/x/space/wbi/arc/search'))
    expect(arcCall).toBeDefined()
    expect(String(arcCall![0])).toContain('w_rid=')
    expect(String(arcCall![0])).toContain('wts=')
    expect((arcCall![1]?.headers as Record<string, string>).cookie).toContain('buvid3=anon-buvid3-xyz')
  })

  it('halts immediately on -412 and -352 risk codes', async () => {
    for (const riskCode of [-412, -352] as const) {
      mockFetch.mockReset()
      resetBilibiliWbiCacheForTest()
      mockBilibiliBase(() => jsonRes({ code: riskCode, message: 'blocked' }))

      const creatorRes = await fetchBilibiliCreatorVideos('946974', { signal: new AbortController().signal })
      expect(creatorRes.ok).toBe(false)
      expect(creatorRes.warnings).toContain('bilibili_rate_limited')
      expect(creatorRes.error).toContain(String(riskCode))

      await expect(
        fetchBilibiliComments({ aid: 1001, maxComments: 20, includeReplies: false, signal: new AbortController().signal })
      ).rejects.toMatchObject({ code: 'PLATFORM_BLOCKED' })
    }
  })
})

describe('douyin.ts _ROUTER_DATA parsing and 15-min cooldown', () => {
  it('parses embedded _ROUTER_DATA metadata and returns null for invalid html', () => {
    const routerData = {
      loaderData: {
        'video_(id)/page': {
          videoInfoRes: {
            item_list: [
              {
                aweme_id: '7706972902813420838',
                desc: '抖音测试视频标题 #好物推荐',
                create_time: 1700000000,
                author: { nickname: '抖音测试作者' },
                statistics: { digg_count: '1.2万', comment_count: 345, collect_count: 678, share_count: 90 },
                video: { cover: { url_list: ['https://p3.douyinpic.com/cover.jpg'] } }
              }
            ]
          }
        }
      }
    }
    const parsed = parseDouyinRouterDataHtml(
      `<html><script>window._ROUTER_DATA = ${JSON.stringify(routerData)};</script></html>`,
      '7706972902813420838'
    )
    expect(parsed).toEqual({
      title: '抖音测试视频标题 #好物推荐',
      author: '抖音测试作者',
      publishedAt: new Date(1700000000 * 1000).toISOString(),
      stats: { likes: 12000, comments: 345, collects: 678, shares: 90 },
      coverUrl: 'https://p3.douyinpic.com/cover.jpg'
    })
    expect(parseDouyinRouterDataHtml('<html><body>no data</body></html>', '123')).toBeNull()
    expect(parseDouyinRouterDataHtml('<script>window._ROUTER_DATA = {broken;</script>', '123')).toBeNull()
  })

  it('triggers 15-min cooldown on 429 and 403 and clears on reset', async () => {
    expect(getDouyinCooldownUntil()).toBeNull()
    const opts = {
      awemeId: '7706972902813420838',
      maxComments: 20,
      includeReplies: false,
      cookie: 'ttwid=mock_ttwid',
      signal: new AbortController().signal
    }

    mockFetch.mockResolvedValueOnce(jsonRes({}, 429))
    await expect(fetchDouyinComments(opts)).rejects.toMatchObject({ code: 'RATE_LIMITED' })

    const cooldown429 = getDouyinCooldownUntil()
    expect(cooldown429).not.toBeNull()
    const diffMs = new Date(cooldown429!).getTime() - Date.now()
    expect(diffMs).toBeGreaterThan(14 * 60 * 1000)
    expect(diffMs).toBeLessThanOrEqual(15 * 60 * 1000 + 2000)

    await expect(fetchDouyinComments(opts)).rejects.toMatchObject({ code: 'RATE_LIMITED' })
    expect(mockFetch).toHaveBeenCalledTimes(1)

    resetDouyinCooldownForTest()
    expect(getDouyinCooldownUntil()).toBeNull()

    mockFetch.mockResolvedValueOnce(jsonRes({}, 403))
    await expect(fetchDouyinComments(opts)).rejects.toMatchObject({ code: 'PLATFORM_BLOCKED' })
    expect(getDouyinCooldownUntil()).not.toBeNull()
  })

  it('registers anonymous guest ttwid for iesdouyin share page without leaking sessionid, handles refresh & slides fallback, and rejects generic desktop titles', async () => {
    const sharePayload = {
      loaderData: {
        'video_(id)/page': {
          videoInfoRes: {
            item_list: [
              {
                aweme_id: '7714376571141917971',
                desc: '特厨探店|这是天津第一饼？？',
                create_time: 1733196600,
                author: {
                  nickname: '特厨隋坡',
                  unique_id: '49226450213',
                  sec_uid: 'MS4wLjABAAAA_TEST_SEC_UID'
                },
                statistics: { digg_count: 1000, comment_count: 50 }
              }
            ]
          }
        }
      }
    }
    const emptyShell = `<html><script>window._ROUTER_DATA = {"loaderData":{"video_(id)/page":{"itemId":"7714376571141917971"}}};</script></html>`
    const fullShare = `<html><script>window._ROUTER_DATA = ${JSON.stringify(sharePayload)};</script></html>`

    // 1. 传入含 sessionid 的旧 Cookie，验证仅注册并发送匿名 ttwid，绝不把 sessionid 发给 iesdouyin
    mockFetch.mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/ttwid/union/register/')) {
        return new Response('{}', {
          status: 200,
          headers: { 'set-cookie': 'ttwid=anon_guest_ttwid_1; Path=/; HttpOnly' }
        })
      }
      if (url.includes('iesdouyin.com/share/video/')) {
        return htmlRes(fullShare)
      }
      return htmlRes('<html></html>', 404)
    })

    const meta = await fetchDouyinShareMeta(
      '7714376571141917971',
      new AbortController().signal,
      'sessionid=secret_user_session; odin_tt=secret'
    )
    expect(meta).toMatchObject({
      title: '特厨探店|这是天津第一饼？？',
      author: '特厨隋坡',
      authorUid: '49226450213',
      authorSecUid: 'MS4wLjABAAAA_TEST_SEC_UID',
      stats: { likes: 1000, comments: 50 }
    })

    const shareCall = mockFetch.mock.calls.find(([u]) => String(u).includes('iesdouyin.com/share/video/'))
    const shareCookie = (shareCall?.[1]?.headers as Record<string, string>)?.cookie ?? ''
    expect(shareCookie).toBe('ttwid=anon_guest_ttwid_1')
    expect(shareCookie).not.toContain('sessionid')

    // 2. 旧 ttwid 返回空壳时强制刷新 ttwid，且 /share/video 无数据时回退 /share/slides
    mockFetch.mockReset()
    mockFetch.mockImplementation(async (input, init) => {
      const url = String(input)
      const ck = (init?.headers as Record<string, string> | undefined)?.cookie ?? ''
      if (url.includes('/ttwid/union/register/')) {
        return new Response('{}', { status: 200, headers: { 'set-cookie': 'ttwid=fresh_ttwid_2; Path=/' } })
      }
      if (url.includes('/share/video/') && ck.includes('stale_ttwid')) {
        return htmlRes(emptyShell)
      }
      if (url.includes('/share/video/')) {
        return htmlRes(emptyShell)
      }
      if (url.includes('/share/slides/')) {
        return htmlRes(fullShare)
      }
      return htmlRes('<html></html>', 404)
    })

    const slideMeta = await fetchDouyinShareMeta(
      '7714376571141917971',
      new AbortController().signal,
      'ttwid=stale_ttwid; sessionid=keep_private'
    )
    expect(slideMeta?.author).toBe('特厨隋坡')
    const slidesCall = mockFetch.mock.calls.find(([u]) => String(u).includes('/share/slides/'))
    expect((slidesCall?.[1]?.headers as Record<string, string>)?.cookie).toBe('ttwid=fresh_ttwid_2')

    // 3. 桌面页仅返回泛型壳标题时应拒绝并返回 null
    mockFetch.mockReset()
    mockFetch.mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/ttwid/union/register/')) {
        return new Response('{}', { status: 200, headers: { 'set-cookie': 'ttwid=anon_3; Path=/' } })
      }
      if (url.includes('iesdouyin.com/')) return htmlRes(emptyShell)
      return htmlRes('<html><head><title>在抖音记录美好生活20261208 - 抖音</title></head></html>')
    })

    const fallbackNull = await fetchDouyinShareMeta('7714376571141917971', new AbortController().signal)
    expect(fallbackNull).toBeNull()
  })
})

describe('xiaohongshu-public.ts and xiaohongshu.ts zero-login and circuit breaker', () => {
  it('parses __INITIAL_STATE__ with :undefined sanitization, metrics and SSR comments', () => {
    const html = `<!doctype html><html><script>window.__INITIAL_STATE__={
      "note":{"noteDetailMap":{"noteabc123":{
        "extra":undefined,
        "note":{
          "noteId":"noteabc123","title":"小红书实测标题","desc":"正文第一行\\n正文第二行",
          "time":1700000000000,"emptyField":undefined,"user":{"nickname":"小红书博主"},
          "imageList":[{"urlDefault":"https://sns-img.example.com/1.jpg"},{"urlPre":"https://sns-img.example.com/2.jpg"}],
          "tagList":[{"name":"测评"},{"name":"防风控"}],
          "interactInfo":{"likedCount":"1.2万","collectedCount":340,"commentCount":"56","shareCount":12}
        },
        "comments":{"list":[{
          "id":"root1","content":"首屏主评论","likeCount":25,"subCommentCount":1,"createTime":1700000100,
          "subComments":[{"id":"sub1","content":"首屏楼中楼","likeCount":3,"createTime":1700000200}]
        }]}
      }}}
    };</script></html>`

    const parsed = parseXiaohongshuInitialStateHtml(html, 'https://www.xiaohongshu.com/explore/noteabc123?xsec_token=test')
    expect(parsed).not.toBeNull()
    expect(parsed!.content).toMatchObject({
      platform: 'xiaohongshu',
      contentId: 'noteabc123',
      title: '小红书实测标题',
      author: '小红书博主'
    })
    expect((parsed!.content.raw as { desc: string }).desc).toBe('正文第一行\n正文第二行')
    expect(parsed!.images).toEqual(['https://sns-img.example.com/1.jpg', 'https://sns-img.example.com/2.jpg'])
    expect(parsed!.tags).toEqual(['测评', '防风控'])
    expect(parsed!.metrics).toEqual({ likes: 12000, collects: 340, comments: 56, shares: 12 })
    expect(parsed!.initialComments[0]).toMatchObject({ platformCommentId: 'root1', text: '首屏主评论', likeCount: 25 })
    expect(parsed!.initialComments[0]?.replies[0]).toMatchObject({
      platformCommentId: 'sub1',
      parentPlatformCommentId: 'root1',
      text: '首屏楼中楼',
      depth: 1
    })
  })

  it('detects risk payloads and ignores normal success payloads', () => {
    expect(isXiaohongshuRiskPayload({ code: 300013, msg: 'blocked' })).toMatchObject({ blocked: true, code: 300013 })
    expect(isXiaohongshuRiskPayload({ code: -100, msg: 'expired' })).toMatchObject({ blocked: true, code: -100 })
    expect(isXiaohongshuRiskPayload({ code: 300011, msg: 'denied' })).toMatchObject({ blocked: true, code: 300011 })
    expect(isXiaohongshuRiskPayload({ code: 1, msg: '访问频次异常，请稍后再试' })).toMatchObject({ blocked: true })
    expect(isXiaohongshuRiskPayload({ code: 1, message: '请完成安全验证' })).toMatchObject({ blocked: true })
    expect(isXiaohongshuRiskPayload({ code: 0, success: true, data: {} })).toEqual({ blocked: false })
  })

  it('manages 6-hour risk cooldown state and reset', () => {
    expect(getXiaohongshuRiskState()).toEqual({ cooling: false, cooldownUntil: null, lastReason: null })
    const recorded = recordXiaohongshuRiskCooldown('300013 访问频次异常')
    const state = getXiaohongshuRiskState()
    expect(state).toEqual({ cooling: true, cooldownUntil: recorded.cooldownUntil, lastReason: '300013 访问频次异常' })
    expect(new Date(state.cooldownUntil!).getTime() - Date.now()).toBeGreaterThan(5.9 * 60 * 60 * 1000)

    resetXiaohongshuRiskStateForTest()
    expect(getXiaohongshuRiskState()).toEqual({ cooling: false, cooldownUntil: null, lastReason: null })
  })

  it('defaults to safe_note_only without Cookie or Playwright and emits warning', async () => {
    const state = {
      note: {
        noteDetailMap: {
          note999: {
            note: { noteId: 'note999', title: '公开笔记标题', desc: '纯公开正文内容', user: { nickname: '作者' } },
            comments: { list: [] }
          }
        }
      }
    }
    const noteUrl = 'https://www.xiaohongshu.com/explore/note999?xsec_token=demo'
    mockFetch.mockResolvedValueOnce(htmlRes(`<html><script>window.__INITIAL_STATE__=${JSON.stringify(state)}</script></html>`, 200, noteUrl))

    const result = await fetchXiaohongshuNote({
      url: noteUrl,
      maxComments: 30,
      includeReplies: true,
      cookie: 'web_session=should_never_be_sent',
      signal: new AbortController().signal
    })
    expect(result.content.title).toBe('公开笔记标题')
    expect(result.comments).toEqual([])
    expect(result.totalFetched).toBe(0)
    expect(result.warnings).toContain('xiaohongshu_zero_login_note_only')
    expect(playwrightLaunchSpy).not.toHaveBeenCalled()

    const sentHeaders = mockFetch.mock.calls[0]?.[1]?.headers as Record<string, string>
    expect(sentHeaders.cookie).toBeUndefined()
    expect(sentHeaders.Cookie).toBeUndefined()
  })

  it('blocks guarded_comments immediately with PLATFORM_BLOCKED during 6-hour cooldown', async () => {
    recordXiaohongshuRiskCooldown('300013')
    await expect(
      fetchXiaohongshuNote({
        url: 'https://www.xiaohongshu.com/explore/note999?xsec_token=demo',
        maxComments: 20,
        includeReplies: false,
        mode: 'guarded_comments',
        cookie: 'web_session=dummy',
        signal: new AbortController().signal
      })
    ).rejects.toMatchObject({ code: 'PLATFORM_BLOCKED', message: expect.stringMatching(/冷却/) })
    expect(mockFetch).not.toHaveBeenCalled()
    expect(playwrightLaunchSpy).not.toHaveBeenCalled()
  })

  it('handles 13-digit ms and 10-digit s timestamps safely without 55841-year overflow, supports camelCase fields, and classifies /404/sec_ and 403/404/login redirects', async () => {
    const expectedMsIso = new Date(1_733_500_200_000).toISOString()
    expect(toXhsIso(1_733_500_200_000, 's')).toBe(expectedMsIso)
    expect(toXhsIso(1_733_500_200, 's')).toBe(expectedMsIso)
    expect(toXhsIso(9e15, 'auto')).toBeNull()
    expect(toXhsIso(12345, 'auto')).toBeNull()

    const parsedComments = parseXiaohongshuComments(
      [
        {
          data: {
            comments: [
              {
                commentId: 'c-ms',
                content: '13位毫秒戳和camelCase兼容测试',
                likeCount: '1.5k',
                subCommentCount: 1,
                createTime: 1_733_500_200_000,
                userInfo: { nickname: '小红薯测试', userId: 'uid-camel-1' },
                subComments: [
                  {
                    commentId: 'c-sub',
                    content: '10位秒戳子评',
                    create_time: 1_733_500_200,
                    like_count: 5
                  }
                ]
              }
            ]
          }
        }
      ],
      20,
      true
    )
    expect(parsedComments.comments[0]).toMatchObject({
      platformCommentId: 'c-ms',
      likeCount: 1500,
      publishedAt: expectedMsIso,
      authorName: '小红薯测试',
      authorUid: 'uid-camel-1'
    })
    expect(parsedComments.comments[0]?.replies[0]?.publishedAt).toBe(expectedMsIso)

    const content = parseXiaohongshuContent(
      [
        {
          data: {
            items: [
              {
                noteCard: {
                  noteId: '6aebc8870000000003007fc3',
                  displayTitle: '小红书 CamelCase 笔记',
                  time: 1_733_500_200,
                  user: { userId: 'u-xhs-1', nickname: '测试博主' },
                  tagList: [{ name: '实测' }],
                  interactInfo: { likedCount: '2k' }
                }
              }
            ]
          }
        }
      ],
      'https://www.xiaohongshu.com/explore/6aebc8870000000003007fc3'
    )
    expect(content).toMatchObject({
      contentId: '6aebc8870000000003007fc3',
      title: '小红书 CamelCase 笔记',
      author: '测试博主',
      authorUid: 'u-xhs-1',
      publishedAt: expectedMsIso,
      raw: { tags: ['实测'], metrics: { likes: 2000 } }
    })

    const targetUrl =
      'https://www.xiaohongshu.com/explore/6aebc8870000000003007fc3?xsec_token=ABm5ElSESNF3cOBwFbO8jQ3gIcdIe8GKzXRC73YTepMp4=&xsec_source=pc_feed'
    mockFetch.mockResolvedValueOnce(
      htmlRes('<html></html>', 200, 'https://www.xiaohongshu.com/404/sec_abc?source=xhs_sec_server')
    )
    await expect(fetchXiaohongshuPublicNote(targetUrl, new AbortController().signal)).rejects.toMatchObject({
      code: 'PLATFORM_BLOCKED'
    })

    mockFetch.mockResolvedValueOnce(new Response('', { status: 429 }))
    await expect(fetchXiaohongshuPublicNote(targetUrl, new AbortController().signal)).rejects.toMatchObject({
      code: 'PLATFORM_BLOCKED'
    })

    mockFetch.mockResolvedValueOnce(new Response('', { status: 404 }))
    await expect(fetchXiaohongshuPublicNote(targetUrl, new AbortController().signal)).rejects.toMatchObject({
      code: 'EMPTY_RESULT'
    })

    mockFetch.mockResolvedValueOnce(
      htmlRes('<html></html>', 200, 'https://www.xiaohongshu.com/login?redirectPath=...')
    )
    await expect(fetchXiaohongshuPublicNote(targetUrl, new AbortController().signal)).rejects.toMatchObject({
      code: 'AUTH_REQUIRED'
    })
  })
})

describe('capabilities.ts dynamic capability matrix', () => {
  it('returns platform auth modes and reflects real-time XHS and Douyin cooldowns', async () => {
    const byId = new Map(platformCapabilityList().map((c) => [c.id, c]))
    expect(byId.get('bilibili')).toMatchObject({ authMode: 'guest_free', riskLevel: 'low', cooldownUntil: null })
    expect(byId.get('douyin')).toMatchObject({ authMode: 'guest_first', riskLevel: 'low', cooldownUntil: null })
    expect(byId.get('xiaohongshu')).toMatchObject({ authMode: 'login_guarded', riskLevel: 'high', cooldownUntil: null })

    recordXiaohongshuRiskCooldown('300013')
    mockFetch.mockResolvedValueOnce(jsonRes({}, 429))
    await expect(
      fetchDouyinComments({
        awemeId: '7706972902813420838',
        maxComments: 10,
        includeReplies: false,
        cookie: 'ttwid=mock_ttwid',
        signal: new AbortController().signal
      })
    ).rejects.toMatchObject({ code: 'RATE_LIMITED' })

    const cooling = new Map(platformCapabilityList().map((c) => [c.id, c]))
    expect(cooling.get('xiaohongshu')?.cooldownUntil).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(cooling.get('douyin')?.cooldownUntil).toMatch(/^\d{4}-\d{2}-\d{2}T/)

    resetXiaohongshuRiskStateForTest()
    resetDouyinCooldownForTest()
    const cleared = new Map(platformCapabilityList().map((c) => [c.id, c]))
    expect(cleared.get('xiaohongshu')?.cooldownUntil).toBeNull()
    expect(cleared.get('douyin')?.cooldownUntil).toBeNull()
  })
})
