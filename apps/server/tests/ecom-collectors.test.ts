import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanJdTitle, detectJdGate, unwrapJdJsonp } from '../src/collectors/jd-browser.js'
import {
  canonicalJdUrl,
  extractJdSkuId,
  fetchJdProductReviews,
  getJdCooldownUntil,
  parseJdCommentPayload,
  recordJdRiskCooldown,
  resetJdCooldownForTest
} from '../src/collectors/jd.js'
import { cleanTaobaoTitle, detectTaobaoGate, unwrapTaobaoJsonp } from '../src/collectors/taobao-browser.js'
import {
  canonicalTaobaoUrl,
  extractTaobaoItemId,
  fetchTaobaoProductReviews,
  getTaobaoCooldownUntil,
  parseTaobaoRatePayload,
  recordTaobaoRiskCooldown,
  resetTaobaoCooldownForTest,
  signTaobaoMtop
} from '../src/collectors/taobao.js'

const jsonRes = (body: unknown, status = 200, extraHeaders?: Record<string, string>) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...(extraHeaders ?? {}) }
  })

const htmlRes = (html: string, status = 200) =>
  new Response(html, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8' }
  })

beforeEach(() => {
  resetTaobaoCooldownForTest()
  resetJdCooldownForTest()
})

afterEach(() => {
  resetTaobaoCooldownForTest()
  resetJdCooldownForTest()
})

describe('taobao collector: ID extraction, MTOP signing, payload parsing & gate detection', () => {
  it('extracts item IDs from taobao/tmall query and mobile URLs', () => {
    expect(extractTaobaoItemId('https://item.taobao.com/item.htm?id=748291038472&spm=a1')).toBe('748291038472')
    expect(extractTaobaoItemId('https://detail.tmall.com/item.htm?itemId=6677889900')).toBe('6677889900')
    expect(extractTaobaoItemId('https://h5.m.taobao.com/awp/core/detail.htm?item_id=123456789')).toBe('123456789')
    expect(extractTaobaoItemId('https://a.m.taobao.com/i987654321.htm')).toBe('987654321')
    expect(extractTaobaoItemId('https://bk.taobao.com/404.html')).toBeNull()
    expect(extractTaobaoItemId('https://item.taobao.com/item.htm?id=abc')).toBeNull()
  })

  it('computes deterministic MTOP MD5 signature with default appKey 12574478', () => {
    const token = 'abcdef1234567890'
    const ts = '1730000000000'
    const dataJson = '{"auctionNumId":"748291038472","pageNo":"1"}'
    const expected = createHash('md5')
      .update(`${token}&${ts}&12574478&${dataJson}`)
      .digest('hex')
    expect(signTaobaoMtop(token, ts, dataJson)).toBe(expected)
    expect(signTaobaoMtop(token, ts, dataJson, '99999')).toBe(
      createHash('md5').update(`${token}&${ts}&99999&${dataJson}`).digest('hex')
    )
  })

  it('parses MTOP v6.0 rateList with SKU, append review, seller reply, impress tags and filters default append', () => {
    const payload = {
      ret: ['SUCCESS::调用成功'],
      data: {
        total: 120,
        hasNext: true,
        auctionTitle: '实测降噪耳机 Pro',
        impress: [
          { title: '音质不错', count: 42 },
          { title: '续航持久', count: 19 }
        ],
        rateList: [
          {
            id: 'r1001',
            feedback: '降噪效果挺稳，佩戴也不夹头',
            skuValueStr: '颜色:星耀黑;版本:Pro',
            feedbackDate: '2026-10-01 12:30:00',
            interactInfo: { likeCount: 18, replyCount: 1 },
            appendedFeed: JSON.stringify({
              appendedFeedback: '用了一个月右耳偶尔断连',
              days: 30,
              feedbackDate: '2026-11-01 09:00:00'
            }),
            reply: '您好，请尝试重置耳机并升级最新固件',
            subComments: [{ content: '客服已主动联系补发新机', likeCount: 2 }]
          },
          {
            id: 'r1002',
            feedback: '做工一般，充电盒容易划花',
            skuValueStr: '颜色:陶瓷白',
            feedbackDate: '2026-10-02',
            useful: 5,
            appendedFeed: { appendedFeedback: '未填写追评', intervalDays: 10 },
            sellerReply: { content: '感谢反馈，我们已改进涂层工艺' }
          }
        ]
      }
    }

    const parsed = parseTaobaoRatePayload(payload, '748291038472', {
      url: 'https://item.taobao.com/item.htm?id=748291038472'
    })

    expect(parsed.total).toBe(120)
    expect(parsed.hasNext).toBe(true)
    expect(parsed.content).toMatchObject({
      platform: 'taobao',
      contentId: '748291038472',
      title: '实测降噪耳机 Pro',
      raw: {
        tags: ['音质不错(42)', '续航持久(19)'],
        desc: '实测降噪耳机 Pro'
      }
    })

    expect(parsed.comments).toHaveLength(2)
    const first = parsed.comments[0]!
    expect(first).toMatchObject({
      platformCommentId: 'r1001',
      parentPlatformCommentId: null,
      depth: 1,
      likeCount: 18,
      replyCount: 3,
      text: '[规格: 颜色:星耀黑;版本:Pro] 降噪效果挺稳，佩戴也不夹头'
    })
    expect(first.replies).toHaveLength(3)
    expect(first.replies[0]).toMatchObject({
      platformCommentId: 'r1001:append',
      parentPlatformCommentId: 'r1001',
      depth: 2,
      text: '[30天后追评] 用了一个月右耳偶尔断连'
    })
    expect(first.replies[1]).toMatchObject({
      platformCommentId: 'r1001:reply-0',
      parentPlatformCommentId: 'r1001',
      depth: 2,
      text: '[商家回复] 您好，请尝试重置耳机并升级最新固件'
    })
    expect(first.replies[2]).toMatchObject({
      platformCommentId: 'r1001:reply-1',
      parentPlatformCommentId: 'r1001',
      depth: 2,
      text: '[商家回复] 客服已主动联系补发新机'
    })

    const second = parsed.comments[1]!
    expect(second.replies).toHaveLength(1)
    expect(second.replies[0]?.text).toBe('[商家回复] 感谢反馈，我们已改进涂层工艺')
  })

  it('parses JSONP v4.0 rateDetail.rateList payload', () => {
    const jsonp = `jsonp_123(${JSON.stringify({
      rateDetail: {
        itemTitle: '天猫旗舰店羽绒服',
        rateCount: { total: 55 },
        paginator: { page: 1, lastPage: 3 },
        tags: { impress: [{ title: '保暖好', count: 21 }] },
        rateList: [
          {
            id: 9001,
            rateContent: '充绒量足，北方零下十度够穿',
            auctionSku: '尺码:L;颜色:藏青',
            rateDate: '2026-11-10 18:00:00',
            useful: 9,
            appendComment: { content: '洗过一次不跑绒' }
          }
        ]
      }
    })})`

    const parsed = parseTaobaoRatePayload(jsonp, '555666777')
    expect(parsed.total).toBe(55)
    expect(parsed.hasNext).toBe(true)
    expect(parsed.content.title).toBe('天猫旗舰店羽绒服')
    expect(parsed.content.raw).toEqual({ tags: ['保暖好(21)'], desc: '天猫旗舰店羽绒服' })
    expect(parsed.comments[0]).toMatchObject({
      platformCommentId: '9001',
      text: '[规格: 尺码:L;颜色:藏青] 充绒量足，北方零下十度够穿',
      likeCount: 9,
      replyCount: 1
    })
    expect(parsed.comments[0]?.replies[0]?.text).toBe('[买家追评] 洗过一次不跑绒')
  })

  it('detects Taobao captcha risk selectors and login gate', () => {
    expect(detectTaobaoGate({ selectorsMatched: ['#nc_1_wrapper'] }).kind).toBe('risk')
    expect(detectTaobaoGate({ selectorsMatched: ['#baxia-dialog-content'] }).kind).toBe('risk')
    expect(detectTaobaoGate({ url: 'https://item.taobao.com/punish?x5secdata=1' }).kind).toBe('risk')
    expect(detectTaobaoGate({ url: 'https://login.taobao.com/member/login.jhtml' }).kind).toBe('auth')
    expect(detectTaobaoGate({ url: 'https://item.taobao.com/item.htm?id=123456' }).kind).toBe('ok')
    expect(unwrapTaobaoJsonp('mtopjsonp1({"ret":["SUCCESS"]})')).toEqual({ ret: ['SUCCESS'] })
  })
})

describe('taobao collector: fetch flow, dead link, token refresh and 6h circuit breaker', () => {
  it('rejects dead taobao 404 URLs immediately with EMPTY_RESULT', async () => {
    const fetchFn = vi.fn<typeof fetch>()
    await expect(
      fetchTaobaoProductReviews({
        url: 'https://bk.taobao.com/404.html',
        signal: new AbortController().signal,
        fetchFn
      })
    ).rejects.toMatchObject({ code: 'EMPTY_RESULT' })
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('performs 1 lightweight guest title probe without cookie or cooldown in safe_probe mode', async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValueOnce(
      htmlRes('<html><head><title>机械键盘 87键-淘宝网</title></head><body></body></html>')
    )

    const result = await fetchTaobaoProductReviews({
      url: 'https://item.taobao.com/item.htm?id=8811223344',
      signal: new AbortController().signal,
      fetchFn
    })

    expect(fetchFn).toHaveBeenCalledTimes(1)
    const headers = fetchFn.mock.calls[0]?.[1]?.headers as Record<string, string>
    expect(headers.cookie).toBeUndefined()
    expect(result.content.title).toBe('机械键盘 87键')
    expect(result.comments).toEqual([])
    expect(result.totalFetched).toBe(0)
    expect(result.warnings).toContain('taobao_auth_or_paste_required')
    expect(getTaobaoCooldownUntil()).toBeNull()
  })

  it('absorbs _m_h5_tk from Set-Cookie and retries once on TOKEN_EXOIRED', async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonRes(
          { ret: ['FAIL_SYS_TOKEN_EXOIRED::令牌过期'], data: {} },
          200,
          { 'set-cookie': '_m_h5_tk=newtoken999_1730000123; Path=/; Domain=.taobao.com' }
        )
      )
      .mockResolvedValueOnce(
        jsonRes({
          ret: ['SUCCESS::调用成功'],
          data: {
            hasNext: false,
            auctionTitle: '人体工学椅',
            rateList: [
              { id: 'c1', feedback: '腰托支撑很到位', feedbackDate: '2026-10-10', useful: 4 }
            ]
          }
        })
      )

    const result = await fetchTaobaoProductReviews({
      url: 'https://item.taobao.com/item.htm?id=7000011122',
      cookie: '_m_h5_tk=oldtoken111_1700000000; cna=abc',
      reviewFilter: 'negative',
      sortMode: 'latest',
      maxParentPages: 2,
      signal: new AbortController().signal,
      fetchFn
    })

    expect(fetchFn).toHaveBeenCalledTimes(2)
    const secondUrl = new URL(String(fetchFn.mock.calls[1]?.[0]))
    const dataParam = JSON.parse(secondUrl.searchParams.get('data') ?? '{}') as Record<string, string>
    expect(dataParam).toMatchObject({
      auctionNumId: '7000011122',
      rateType: '-1',
      orderType: 'feedbackdate',
      pageSize: '20'
    })
    const secondTs = secondUrl.searchParams.get('t')!
    expect(secondUrl.searchParams.get('sign')).toBe(
      signTaobaoMtop('newtoken999', secondTs, secondUrl.searchParams.get('data')!)
    )
    expect((fetchFn.mock.calls[1]?.[1]?.headers as Record<string, string>).cookie).toContain(
      '_m_h5_tk=newtoken999_1730000123'
    )
    expect(result.comments).toHaveLength(1)
    expect(result.content.title).toBe('人体工学椅')
    expect(getTaobaoCooldownUntil()).toBeNull()
  })

  it('halts with zero retries on RGV587 and enforces 6-hour cooldown circuit breaker', async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonRes({ ret: ['RGV587::哎哟喂,被挤爆啦,请稍后重试'], data: {} })
    )

    await expect(
      fetchTaobaoProductReviews({
        url: 'https://item.taobao.com/item.htm?id=7000011122',
        cookie: '_m_h5_tk=tok123_1730000000',
        signal: new AbortController().signal,
        fetchFn
      })
    ).rejects.toMatchObject({ code: 'PLATFORM_BLOCKED' })

    expect(fetchFn).toHaveBeenCalledTimes(1)
    const until = getTaobaoCooldownUntil()
    expect(until).not.toBeNull()
    const diffMs = new Date(until!).getTime() - Date.now()
    expect(diffMs).toBeGreaterThan(5.9 * 60 * 60 * 1000)
    expect(diffMs).toBeLessThanOrEqual(6 * 60 * 60 * 1000 + 2000)

    await expect(
      fetchTaobaoProductReviews({
        url: 'https://item.taobao.com/item.htm?id=7000011122',
        cookie: '_m_h5_tk=tok123_1730000000',
        signal: new AbortController().signal,
        fetchFn
      })
    ).rejects.toMatchObject({ code: 'PLATFORM_BLOCKED', message: expect.stringMatching(/冷却/) })
    expect(fetchFn).toHaveBeenCalledTimes(1)
  })

  it('returns partial comments with taobao_risk_cooldown when page 2 hits RGV587', async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonRes({
          ret: ['SUCCESS::调用成功'],
          data: {
            hasNext: true,
            rateList: [{ id: 'p1c1', feedback: '第一页真实买家评价', useful: 3 }]
          }
        })
      )
      .mockResolvedValueOnce(jsonRes({ ret: ['RGV587::USER_VALIDATE'], data: {} }))

    const result = await fetchTaobaoProductReviews({
      url: 'https://item.taobao.com/item.htm?id=7000011122',
      cookie: '_m_h5_tk=tok123_1730000000',
      maxParentPages: 3,
      signal: new AbortController().signal,
      fetchFn
    })

    expect(fetchFn).toHaveBeenCalledTimes(2)
    expect(result.comments).toHaveLength(1)
    expect(result.warnings).toContain('taobao_risk_cooldown')
    expect(getTaobaoCooldownUntil()).not.toBeNull()
  })

  it('supports guarded_comments via injectable browserCaptureFn and handles cooldown', async () => {
    const captureFn = vi.fn().mockResolvedValueOnce({
      title: '天猫直营咖啡机',
      pagesCaptured: 1,
      riskTriggered: false,
      payloads: [
        {
          data: {
            rateList: [{ id: 'b1', feedback: '萃取油脂细腻', skuValueStr: '不锈钢银' }]
          }
        }
      ]
    })

    const result = await fetchTaobaoProductReviews({
      url: 'https://detail.tmall.com/item.htm?id=9988776655',
      mode: 'guarded_comments',
      signal: new AbortController().signal,
      browserCaptureFn: captureFn
    })
    expect(captureFn).toHaveBeenCalledTimes(1)
    expect(result.content.title).toBe('天猫直营咖啡机')
    expect(result.comments[0]?.text).toBe('[规格: 不锈钢银] 萃取油脂细腻')

    recordTaobaoRiskCooldown()
    expect(getTaobaoCooldownUntil()).not.toBeNull()
  })

  it('canonicalizes Tmall ad URLs, rejects generic titles, merges multi-page metadata, and extracts buyer avatars', async () => {
    const dirtyTmall =
      'https://detail.tmall.com/item.htm?ali_refid=a3&id=708968644492&skuId=5551372920713&utparam=xyz&xxc=ad_ztc'
    expect(canonicalTaobaoUrl('708968644492', dirtyTmall)).toBe(
      'https://detail.tmall.com/item.htm?id=708968644492'
    )
    expect(cleanTaobaoTitle('商品详情页')).toBeUndefined()
    expect(cleanTaobaoTitle('挂锁家用门锁-tmall.com天猫')).toBe('挂锁家用门锁')

    // 无登录探测若网页仅返回「商品详情页」，不得把泛标题存为商品名
    const probeFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      htmlRes('<html><head><title>商品详情页</title></head></html>')
    )
    const probed = await fetchTaobaoProductReviews({
      url: dirtyTmall,
      signal: new AbortController().signal,
      fetchFn: probeFetch
    })
    expect(probed.content.url).toBe('https://detail.tmall.com/item.htm?id=708968644492')
    expect(probed.content.title).toBe('淘宝/天猫商品 708968644492')

    // 多页翻页不覆盖首屏标签/店铺，且提取头像/数字vipLevel/点号日期/跨页无ID防撞
    const multiFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonRes({
          ret: ['SUCCESS::调用成功'],
          data: {
            hasNext: true,
            auctionTitle: '挂锁家用门锁防水款',
            shopName: '五金旗舰店',
            sellerId: '888001',
            impress: [{ title: '做工扎实', count: 18 }],
            rateList: [
              {
                feedback: '锁体厚实防水',
                userNick: '买***A',
                headPicUrl: '//gw.alicdn.com/avatarA.jpg',
                vipLevel: 88,
                feedbackDate: '2026.11.20'
              }
            ]
          }
        })
      )
      .mockResolvedValueOnce(
        jsonRes({
          ret: ['SUCCESS::调用成功'],
          data: {
            hasNext: false,
            rateList: [{ feedback: '第二页无ID追评补充' }]
          }
        })
      )
    const multi = await fetchTaobaoProductReviews({
      url: dirtyTmall,
      cookie: '_m_h5_tk=tok123_1730000000',
      maxParentPages: 2,
      signal: new AbortController().signal,
      fetchFn: multiFetch
    })
    expect(multi.content).toMatchObject({
      url: 'https://detail.tmall.com/item.htm?id=708968644492',
      title: '挂锁家用门锁防水款',
      author: '五金旗舰店',
      authorUid: '888001',
      raw: { tags: ['做工扎实(18)'], desc: '挂锁家用门锁防水款' }
    })
    expect(multi.comments).toHaveLength(2)
    expect(multi.comments[0]).toMatchObject({
      authorName: '买***A',
      authorAvatar: 'https://gw.alicdn.com/avatarA.jpg',
      authorMeta: { vipLevel: '88' }
    })
    expect(multi.comments[0]?.publishedAt).toBeTruthy()
    expect(multi.comments[1]?.platformCommentId).toBe('708968644492:p1-rate-0')
  })
})

describe('jd collector: SKU extraction, payload parsing, filter mapping & 2h cooldown', () => {
  it('extracts JD SKU IDs from desktop, mobile, HK and query URLs', () => {
    expect(extractJdSkuId('https://item.jd.com/100012043978.html')).toBe('100012043978')
    expect(extractJdSkuId('https://item.m.jd.com/product/100055667788.html')).toBe('100055667788')
    expect(extractJdSkuId('https://npcitem.jd.hk/100099887766.html')).toBe('100099887766')
    expect(extractJdSkuId('https://item.jd.com/index?skuId=100011223344')).toBe('100011223344')
    expect(extractJdSkuId('https://club.jd.com/comment?productId=100044332211')).toBe('100044332211')
    expect(extractJdSkuId('https://item.jd.com/404.html')).toBeNull()
  })

  it('parses JD comments with SKU, afterUserComment, replies, hotCommentTagStatistics and summary metrics', () => {
    const jsonp = `fetchJSON_comment98(${JSON.stringify({
      productCommentSummary: {
        commentCount: 5200,
        goodRateShow: 97,
        poorCount: 85,
        afterCount: 310
      },
      hotCommentTagStatistics: [
        { name: '手感一流', count: 120 },
        { name: '物流超快', count: 88 }
      ],
      comments: [
        {
          id: 300001,
          referenceName: '某品牌旗舰智能手机',
          content: '屏幕通透，电池一天一充够用',
          productColor: '钛灰色',
          productSize: '16GB+512GB',
          usefulVoteCount: 27,
          replyCount: 1,
          creationTime: '2026-10-15 10:20:30',
          afterDays: 21,
          afterUserComment: {
            hAfterUserComment: {
              content: '三周后发热控制依旧稳定',
              created: '2026-11-05 14:00:00'
            }
          },
          replies: [
            {
              id: 400001,
              content: '请问打游戏掉帧吗？',
              usefulVoteCount: 3,
              creationTime: '2026-10-16 09:10:00'
            }
          ]
        },
        {
          id: 300002,
          content: '充电头有点重',
          productColor: '白色',
          productSize: '白色',
          usefulVoteCount: 2,
          afterUserComment: { content: '换了第三方氮化镓方便多了' },
          replyList: [{ content: '我也换了小充电头' }]
        }
      ]
    })})`

    const parsed = parseJdCommentPayload(jsonp, '100012043978')
    expect(parsed.total).toBe(5200)
    expect(parsed.content).toMatchObject({
      platform: 'jd',
      contentId: '100012043978',
      title: '某品牌旗舰智能手机',
      raw: {
        tags: ['手感一流(120)', '物流超快(88)'],
        metrics: {
          commentCount: 5200,
          goodRateShow: 97,
          poorCount: 85,
          afterCount: 310
        },
        desc: '某品牌旗舰智能手机'
      }
    })

    const first = parsed.comments[0]!
    expect(first).toMatchObject({
      platformCommentId: '300001',
      parentPlatformCommentId: null,
      depth: 1,
      likeCount: 27,
      replyCount: 2,
      text: '[规格: 钛灰色 16GB+512GB] 屏幕通透，电池一天一充够用'
    })
    expect(first.replies[0]).toMatchObject({
      platformCommentId: '300001:append',
      parentPlatformCommentId: '300001',
      depth: 2,
      text: '[21天后追评] 三周后发热控制依旧稳定'
    })
    expect(first.replies[1]).toMatchObject({
      platformCommentId: '400001',
      parentPlatformCommentId: '300001',
      depth: 2,
      text: '[互动回复] 请问打游戏掉帧吗？'
    })

    const second = parsed.comments[1]!
    expect(second.text).toBe('[规格: 白色] 充电头有点重')
    expect(second.replies.map((r) => r.text)).toEqual([
      '[买家追评] 换了第三方氮化镓方便多了',
      '[互动回复] 我也换了小充电头'
    ])
  })

  it('maps sortMode and reviewFilter to JD score/sortType and supports api.m.jd.com fallback', async () => {
    const filters: Array<{ filter: 'all_hot' | 'negative' | 'append' | 'with_media'; expectedScore: string }> = [
      { filter: 'all_hot', expectedScore: '0' },
      { filter: 'negative', expectedScore: '1' },
      { filter: 'append', expectedScore: '5' },
      { filter: 'with_media', expectedScore: '4' }
    ]

    for (const entry of filters) {
      const fetchFn = vi.fn<typeof fetch>().mockResolvedValueOnce(
        jsonRes({ comments: [{ id: 1, content: '测试评论' }] })
      )
      await fetchJdProductReviews({
        url: 'https://item.jd.com/100012043978.html',
        sortMode: entry.filter === 'negative' ? 'latest' : 'hot',
        reviewFilter: entry.filter,
        maxParentPages: 1,
        signal: new AbortController().signal,
        fetchFn
      })
      const calledUrl = new URL(String(fetchFn.mock.calls[0]?.[0]))
      expect(calledUrl.searchParams.get('score')).toBe(entry.expectedScore)
      expect(calledUrl.searchParams.get('sortType')).toBe(entry.filter === 'negative' ? '6' : '5')
    }

    // club.jd.com 403 -> fallback to api.m.jd.com pc_club_productPageComments
    const fallbackFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('', { status: 403 }))
      .mockResolvedValueOnce(
        jsonRes({ comments: [{ id: 88, content: '备选接口返回评论', usefulVoteCount: 6 }] })
      )

    const fallbackRes = await fetchJdProductReviews({
      url: 'https://item.jd.com/100012043978.html',
      maxParentPages: 1,
      signal: new AbortController().signal,
      fetchFn: fallbackFetch
    })
    expect(fallbackFetch).toHaveBeenCalledTimes(2)
    expect(String(fallbackFetch.mock.calls[1]?.[0])).toContain('pc_club_productPageComments')
    expect(fallbackRes.comments[0]?.text).toBe('备选接口返回评论')
    expect(getJdCooldownUntil()).toBeNull()
  })

  it('does NOT lock cooldown on guest 403/empty in safe_probe and falls back to title probe', async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('', { status: 403 }))
      .mockResolvedValueOnce(new Response('', { status: 403 }))
      .mockResolvedValueOnce(
        htmlRes('<html><head><title>空气炸锅 5L【图片 价格 品牌 报价】-京东</title></head></html>')
      )

    const res = await fetchJdProductReviews({
      url: 'https://item.jd.com/100099998888.html',
      signal: new AbortController().signal,
      fetchFn
    })

    expect(res.content.title).toBe('空气炸锅 5L')
    expect(res.comments).toEqual([])
    expect(res.warnings).toContain('jd_auth_or_paste_required')
    expect(getJdCooldownUntil()).toBeNull()
  })

  it('triggers 2-hour cooldown immediately when cookie request hits 403 or risk_handler', async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response('<html>risk_handler 安全验证</html>', { status: 200 })
    )

    await expect(
      fetchJdProductReviews({
        url: 'https://item.jd.com/100099998888.html',
        cookie: 'pt_key=demo; pt_pin=tester',
        signal: new AbortController().signal,
        fetchFn
      })
    ).rejects.toMatchObject({ code: 'PLATFORM_BLOCKED' })

    const until = getJdCooldownUntil()
    expect(until).not.toBeNull()
    const diffMs = new Date(until!).getTime() - Date.now()
    expect(diffMs).toBeGreaterThan(1.9 * 60 * 60 * 1000)
    expect(diffMs).toBeLessThanOrEqual(2 * 60 * 60 * 1000 + 2000)

    await expect(
      fetchJdProductReviews({
        url: 'https://item.jd.com/100099998888.html',
        cookie: 'pt_key=demo',
        signal: new AbortController().signal,
        fetchFn
      })
    ).rejects.toMatchObject({ code: 'PLATFORM_BLOCKED', message: expect.stringMatching(/冷却/) })
    expect(fetchFn).toHaveBeenCalledTimes(1)
  })

  it('supports guarded_comments browserCaptureFn, DOM fallback and gate detection', async () => {
    expect(detectJdGate({ url: 'https://passport.jd.com/new/login.aspx' }).kind).toBe('auth')
    expect(detectJdGate({ url: 'https://cfe.m.jd.com/privatedomain/risk_handler' }).kind).toBe('risk')
    expect(detectJdGate({ text: '系统提示：访问过于频繁，请完成安全验证' }).kind).toBe('risk')
    expect(detectJdGate({ url: 'https://item.jd.com/100012043978.html' }).kind).toBe('ok')
    expect(unwrapJdJsonp('fetchJSON_comment98({"comments":[]})')).toEqual({ comments: [] })

    const captureFn = vi.fn().mockResolvedValueOnce({
      title: '京东自营显示器',
      pagesCaptured: 0,
      riskTriggered: false,
      payloads: [],
      domComments: [
        {
          platformCommentId: '100012043978:dom-0',
          parentPlatformCommentId: null,
          text: '[规格: 27英寸4K] 色彩准，无坏点',
          likeCount: 0,
          replyCount: 0,
          publishedAt: null,
          depth: 1,
          replies: []
        }
      ]
    })

    const res = await fetchJdProductReviews({
      url: 'https://item.jd.com/100012043978.html',
      mode: 'guarded_comments',
      signal: new AbortController().signal,
      browserCaptureFn: captureFn
    })
    expect(res.comments).toHaveLength(1)
    expect(res.warnings).toContain('jd_dom_fallback')

    recordJdRiskCooldown()
    expect(getJdCooldownUntil()).not.toBeNull()
  })

  it('canonicalizes tracking URLs, extracts mobile SSR metadata, merges multi-page content, and parses avatars/numeric dates', async () => {
    const dirtyUrl =
      'https://item.jd.com/100232555859.html?extension_id=eyJhZCI6IjI2OCJ9&jd_pop=abc&abt=0'
    expect(canonicalJdUrl('100232555859', dirtyUrl)).toBe('https://item.jd.com/100232555859.html')
    expect(canonicalJdUrl('100232555859', 'https://npcitem.jd.hk/100232555859.html?spm=1')).toBe(
      'https://npcitem.jd.hk/100232555859.html'
    )
    expect(cleanJdTitle('京东(JD.COM)-正品低价、品质保障、配送及时、轻松购物！')).toBeUndefined()
    expect(
      cleanJdTitle('蓝月亮深层洁净洗衣液17斤家用装【图片 价格 品牌 评论】-京东')
    ).toBe('蓝月亮深层洁净洗衣液17斤家用装')

    // 无登录态优先抓 item.m.jd.com 移动 SSR 元数据
    const mobileFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('', { status: 403 }))
      .mockResolvedValueOnce(new Response('', { status: 403 }))
      .mockResolvedValueOnce(
        htmlRes(
          `<html><head><title>蓝月亮深层洁净洗衣液17斤家用装【图片 价格 品牌 评论】-京东</title></head>
          <script>window._itemOnly={"shopName":"蓝月亮京东自营旗舰店","venderId":"1000001195","brandName":"蓝月亮"};</script></html>`
        )
      )
    const probed = await fetchJdProductReviews({
      url: dirtyUrl,
      signal: new AbortController().signal,
      fetchFn: mobileFetch
    })
    expect(String(mobileFetch.mock.calls[2]?.[0])).toBe('https://item.m.jd.com/product/100232555859.html')
    expect(probed.content).toMatchObject({
      url: 'https://item.jd.com/100232555859.html',
      title: '蓝月亮深层洁净洗衣液17斤家用装',
      author: '蓝月亮京东自营旗舰店',
      authorUid: '1000001195',
      raw: { brandName: '蓝月亮', desc: '蓝月亮深层洁净洗衣液17斤家用装' }
    })

    // 多页翻页不覆盖首屏 tags/metrics/title，且缺 id 评论跨页不碰撞
    const multiFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonRes({
          productCommentSummary: { commentCount: 999 },
          hotCommentTagStatistics: [{ name: '去渍很强', count: 50 }],
          comments: [
            {
              referenceName: '蓝月亮洗衣液17斤',
              nickname: '买家A',
              userImageUrl: '//img10.360buyimg.com/avatarA.jpg',
              userLevel: 3,
              skuName: '薰衣草17斤',
              creationTime: '1700000000000',
              content: '第一页评论'
            }
          ]
        })
      )
      .mockResolvedValueOnce(
        jsonRes({
          comments: [{ content: '第二页无ID评论', creationTime: '2026-12-01' }]
        })
      )
    const multi = await fetchJdProductReviews({
      url: dirtyUrl,
      maxParentPages: 2,
      signal: new AbortController().signal,
      fetchFn: multiFetch
    })
    expect(multi.content.title).toBe('蓝月亮洗衣液17斤')
    expect((multi.content.raw as { tags: string[] }).tags).toEqual(['去渍很强(50)'])
    expect((multi.content.raw as { metrics: { commentCount: number } }).metrics.commentCount).toBe(999)
    expect(multi.comments).toHaveLength(2)
    expect(multi.comments[0]).toMatchObject({
      authorName: '买家A',
      authorAvatar: 'https://img10.360buyimg.com/avatarA.jpg',
      authorMeta: { userLevel: '3', sku: '薰衣草17斤' }
    })
    expect(multi.comments[0]?.publishedAt).toBe(new Date(1700000000000).toISOString())
    expect(multi.comments[1]?.platformCommentId).toBe('100232555859:p1-c-0')
  })
})
