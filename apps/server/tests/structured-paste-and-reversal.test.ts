import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { KeywordSearchItem } from '@goodnews/contracts'
import { openDatabase } from '../src/infra/db/connection.js'
import { runMigrations } from '../src/infra/db/migrate.js'
import { ContentRepository } from '../src/infra/db/repositories/content-repository.js'
import {
  analyzeCommentInsights,
  parsePastedReviewsText
} from '../src/services/comments/insights.js'
import type { CommentService } from '../src/services/comments/service.js'
import { tryParseStructuredReviewsPayload } from '../src/services/comments/structured-paste.js'
import { SecretBox } from '../src/services/credentials/crypto.js'
import { PlatformLoginService } from '../src/services/credentials/login-service.js'
import {
  isPlatformName,
  PLATFORM_NAMES,
  PlatformCredentialService
} from '../src/services/credentials/platform-credentials.js'
import {
  attachCollectAdvisoryToSearchItems,
  detectSocialPlatformFromUrl
} from '../src/services/search/bilibili-channel.js'

const mockCommentService = {
  fetchPreview: vi.fn()
} as unknown as CommentService

type CheckLoginFn = (task: unknown) => Promise<{ confirmed: boolean; cookie?: string }>

describe('structured-paste JSON/JSONP parsers', () => {
  it('returns null immediately for non-JSON plain text', () => {
    expect(tryParseStructuredReviewsPayload('味道很清香，低泡易漂洗不假滑！')).toBeNull()
    expect(tryParseStructuredReviewsPayload('')).toBeNull()
  })

  it('parses Taobao MTOP JSONP & v4 rateDetail with sku, appendedFeed, sellerReply, dedup, and placeholder skip', () => {
    const jsonp = `mtopjsonp1(${JSON.stringify({
      data: {
        rateList: [
          {
            id: 'tb-1001',
            userNick: '买***1',
            feedback: '刚收到味道很清香，低泡易漂洗，颜值高推荐入手',
            skuValueStr: '樱花香型 2kg*2瓶',
            interactInfo: { likeCount: '42' },
            appendedFeed: JSON.stringify({
              appendedFeedback: '用了一周瓶口密封漏液，洗完衣服发硬假滑，避雷！',
              likeCount: 19
            }),
            reply: '亲，很抱歉给您带来不便，请联系客服补发新瓶盖。'
          },
          {
            id: 'tb-1002',
            userNick: '买***2',
            feedback: '此用户没有填写评价',
            useful: 1
          },
          {
            id: 'tb-1003',
            userNick: '买***1',
            feedback: '刚收到味道很清香，低泡易漂洗，颜值高推荐入手',
            skuValueStr: '樱花香型 2kg*2瓶',
            interactInfo: { likeCount: 1 }
          }
        ]
      }
    })});`

    const parsed = parsePastedReviewsText(jsonp)
    expect(parsed).toHaveLength(3)
    expect(parsed[0]).toMatchObject({
      id: 'tb-1001',
      parentId: null,
      text: '[规格: 樱花香型 2kg*2瓶] 刚收到味道很清香，低泡易漂洗，颜值高推荐入手',
      author: '买***1',
      likeCount: 42,
      isReply: false
    })
    expect(parsed[1]).toMatchObject({
      parentId: 'tb-1001',
      text: '[追评] 用了一周瓶口密封漏液，洗完衣服发硬假滑，避雷！',
      likeCount: 19,
      isReply: true
    })
    expect(parsed[2]).toMatchObject({
      parentId: 'tb-1001',
      text: '[商家回复] 亲，很抱歉给您带来不便，请联系客服补发新瓶盖。',
      isReply: true
    })

    const v4 = JSON.stringify({
      rateDetail: {
        rateList: [
          {
            rateId: 'v4-1',
            rateContent: '洗完留香持久，性价比高',
            auctionSku: '补充装1L',
            useful: 7,
            appendComment: { content: '第二周发现去油污一般，领口洗不干净' },
            sellerReply: { content: '建议先涂抹领口静置5分钟再机洗' }
          }
        ]
      }
    })
    const parsedV4 = tryParseStructuredReviewsPayload(v4)
    expect(parsedV4).toHaveLength(3)
    expect(parsedV4?.[0]?.text).toBe('[规格: 补充装1L] 洗完留香持久，性价比高')
    expect(parsedV4?.[1]?.text).toBe('[追评] 第二周发现去油污一般，领口洗不干净')
    expect(parsedV4?.[2]?.text).toBe('[商家回复] 建议先涂抹领口静置5分钟再机洗')
  })

  it('parses JD JSONP with productColor/Size, afterUserComment days, and replies', () => {
    const jdJsonp = `fetchJSON_comment98(${JSON.stringify({
      productCommentSummary: { commentCount: 1200 },
      comments: [
        {
          id: 9001,
          nickname: '京***客',
          content: '快递很快包装完整，香味清新好闻，便宜大碗',
          productColor: '薰衣草香',
          productSize: '3kg装',
          usefulVoteCount: 55,
          afterDays: 15,
          afterUserComment: {
            hAfterUserComment: { content: '用了半个月严重漏液而且冲不干净假滑，失望退货' },
            usefulVoteCount: 28
          },
          replies: [
            { id: 'jr-1', nickname: '路人甲', content: '同感，泵头设计太差了', usefulVoteCount: 9 }
          ]
        },
        {
          guid: 'jd-9002',
          content: '系统默认好评',
          usefulVoteCount: 0
        }
      ]
    })});`

    const parsed = parsePastedReviewsText(jdJsonp)
    expect(parsed).toHaveLength(3)
    expect(parsed[0]).toMatchObject({
      id: '9001',
      parentId: null,
      text: '[规格: 薰衣草香 3kg装] 快递很快包装完整，香味清新好闻，便宜大碗',
      likeCount: 55,
      isReply: false
    })
    expect(parsed[1]).toMatchObject({
      parentId: '9001',
      text: '[15天后追评] 用了半个月严重漏液而且冲不干净假滑，失望退货',
      likeCount: 28,
      isReply: true
    })
    expect(parsed[2]).toMatchObject({
      parentId: '9001',
      text: '[互动回复] 同感，泵头设计太差了',
      likeCount: 9,
      isReply: true
    })
  })

  it('parses Xiaohongshu, Douyin, Bilibili JSON and merges multi-line NDJSON', () => {
    const xhsLine = JSON.stringify({
      data: {
        comments: [
          {
            id: 'x1',
            content: '这款洗护留香真的绝了，伪体香推荐',
            like_count: '1.2k',
            user_info: { nickname: '小红薯A' },
            sub_comments: [
              { id: 'x1-1', content: '敏感肌手洗会伤手吗？', like_count: '85', user_info: { nickname: '小红薯B' } }
            ]
          }
        ]
      }
    })
    const dyLine = JSON.stringify({
      comments: [
        {
          cid: 'd1',
          text: '性价比很高回购两次了',
          digg_count: 340,
          user: { nickname: '抖友1' },
          reply_comment: [{ cid: 'd1-1', text: '油渍去污一般，领口洗不干净', digg_count: 120, user: { nickname: '抖友2' } }]
        }
      ]
    })
    const biliLine = JSON.stringify({
      data: {
        top_replies: [
          { rpid: 700, like: 500, rcount: 1, member: { uname: 'UP主' }, content: { message: '实测配方表活温和不伤手' } }
        ],
        replies: [
          {
            rpid: 701,
            like: 210,
            rcount: 1,
            member: { uname: '观众A' },
            content: { message: '低泡易漂洗确实好冲洗' },
            replies: [
              { rpid: 702, like: 90, member: { uname: '观众B' }, content: { message: '但是味道太浓有点刺鼻' } }
            ]
          }
        ]
      }
    })

    const merged = tryParseStructuredReviewsPayload([xhsLine, dyLine, biliLine].join('\n'))
    expect(merged).toHaveLength(7)
    expect(merged?.find((i) => i.id === 'x1')?.likeCount).toBe(1200)
    expect(merged?.find((i) => i.id === 'x1-1')).toMatchObject({ parentId: 'x1', isReply: true, likeCount: 85 })
    expect(merged?.find((i) => i.id === 'd1-1')).toMatchObject({ parentId: 'd1', isReply: true, likeCount: 120 })
    expect(merged?.find((i) => i.id === '700')).toMatchObject({ isReply: false, likeCount: 500 })
    expect(merged?.find((i) => i.id === '702')).toMatchObject({ parentId: '701', isReply: true, likeCount: 90 })
  })
})

describe('plain-text follow-up linking & append_reversal debate detection', () => {
  const cleanups: Array<() => void> = []

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.()
  })

  it('links plain-text "15天后追评：" to previous root review and triggers append_reversal debate', async () => {
    const db = openDatabase(':memory:')
    runMigrations(db)
    cleanups.push(() => db.close())
    const contents = new ContentRepository(db)

    const rawText = `
a***1
2026-10-12
味道很清香，低泡易漂洗不假滑，便宜大碗推荐！
有用(60)
15天后追评：用了两周瓶口严重漏液，而且衣服洗完发硬，直接翻车避雷！
有用(45)

b***2
香味不错颜值高，留香很久很喜欢
有用(30)
└ 回复 @b***2：实测油渍洗不干净，去污一般别买
有用(22)
`

    const parsed = parsePastedReviewsText(rawText)
    expect(parsed).toHaveLength(4)
    expect(parsed[1]).toMatchObject({
      parentId: parsed[0]?.id,
      isReply: true,
      text: '[追评] 用了两周瓶口严重漏液，而且衣服洗完发硬，直接翻车避雷！',
      likeCount: 45
    })

    const result = await analyzeCommentInsights(
      { rawText, sourcePlatform: 'taobao', productName: '某香氛洗衣液' },
      { comments: mockCommentService, contents }
    )

    const reversal = result.threadDebates?.find((d) => d.kind === 'append_reversal')
    expect(reversal).toBeDefined()
    expect(reversal?.kindLabel).toBe('首评好评→追评翻车')
    expect(reversal?.rootId).toBe(parsed[0]?.id)
    expect(reversal?.topReplies[0]?.text).toContain('[追评]')
    expect(reversal?.takeaway).toContain('追评长测暴露')
    expect(reversal?.takeaway).toContain('耐用度与批次品控')

    const debunk = result.threadDebates?.find((d) => d.kind === 'debunk')
    expect(debunk).toBeDefined()
    expect(debunk?.rootId).toBe(parsed[2]?.id)
    expect(debunk?.kindLabel).toBe('楼中楼反转质疑')
    expect(result.source.scene).toBe('commerce')
  })
})

describe('scene-adaptive comment insights (discussion vs commerce)', () => {
  const cleanups: Array<() => void> = []

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.()
  })

  it('adapts current-affairs Bilibili threads without shopping copy, adds hot_discussion, caches insights, and supports sceneOverride', async () => {
    const db = openDatabase(':memory:')
    runMigrations(db)
    cleanups.push(() => db.close())
    const contents = new ContentRepository(db)

    const stored = contents.upsertContent({
      platform: 'bilibili',
      contentId: 'BV1politic999',
      url: 'https://www.bilibili.com/video/BV1politic999',
      title: '印度载人航天与科研投入深度观察',
      author: '时政观察员',
      authorUid: '10086',
      publishedAt: '2026-12-06T08:00:00.000Z',
      raw: {}
    })

    contents.insertComments(stored.id, [
      {
        platformCommentId: 'pol-1',
        parentPlatformCommentId: null,
        text: '谁说印度没载人上过太空的？有图有真相列出来了啊',
        likeCount: 286,
        replyCount: 19,
        publishedAt: '2026-12-06T09:00:00.000Z',
        depth: 1,
        authorName: '深空观察',
        authorUid: '20001',
        ipLocation: '广东',
        replies: [
          {
            platformCommentId: 'pol-1-r1',
            parentPlatformCommentId: 'pol-1',
            text: '那个是早期联合飞行任务，算不算独立载人还有争议',
            likeCount: 55,
            replyCount: 0,
            publishedAt: '2026-12-06T09:10:00.000Z',
            depth: 2,
            authorName: '航天迷',
            authorUid: '20002',
            ipLocation: '北京',
            replies: []
          }
        ]
      },
      {
        platformCommentId: 'pol-2',
        parentPlatformCommentId: null,
        text: '为什么这个时间点要突然提国家科技第一的目标？',
        likeCount: 120,
        replyCount: 4,
        publishedAt: null,
        depth: 1,
        authorName: '吃瓜观众',
        authorUid: '20003',
        ipLocation: '上海',
        replies: [
          {
            platformCommentId: 'pol-2-r1',
            parentPlatformCommentId: 'pol-2',
            text: '是不是要配合新一轮预算案通过？',
            likeCount: 30,
            replyCount: 0,
            publishedAt: null,
            depth: 2,
            authorName: '追问路人',
            authorUid: '20004',
            ipLocation: '浙江',
            replies: []
          }
        ]
      },
      {
        platformCommentId: 'pol-3',
        parentPlatformCommentId: null,
        text: '科研工业体系靠一代代积累，国家级项目尤其需要长期主义投入。',
        likeCount: 410,
        replyCount: 8,
        publishedAt: null,
        depth: 1,
        authorName: '观察者A',
        authorUid: '20005',
        ipLocation: '四川',
        replies: [
          {
            platformCommentId: 'pol-3-r1',
            parentPlatformCommentId: 'pol-3',
            text: '确实，基础工业底座跟不上光靠外部采购很难持续突破',
            likeCount: 68,
            replyCount: 0,
            publishedAt: null,
            depth: 2,
            authorName: '观察者B',
            authorUid: '20006',
            ipLocation: '江苏',
            replies: []
          },
          {
            platformCommentId: 'pol-3-r2',
            parentPlatformCommentId: 'pol-3',
            text: '看十年后的产业链兑现能力才更客观',
            likeCount: 25,
            replyCount: 0,
            publishedAt: null,
            depth: 2,
            replies: []
          }
        ]
      }
    ])

    const result = await analyzeCommentInsights(
      { contentId: stored.id },
      { comments: mockCommentService, contents }
    )

    expect(result.source.scene).toBe('discussion')
    expect(result.source.category).toBe('general')
    expect(result.complianceReminders).toEqual([])

    const serialized = JSON.stringify(result)
    expect(serialized).not.toContain('买前追问')
    expect(serialized).not.toContain('实测解答')
    expect(serialized).not.toContain('拔草')
    expect(serialized).not.toContain('详情页与置顶')
    expect(serialized).not.toContain('这款产品')
    expect(serialized).not.toContain('不花冤枉钱')
    expect(serialized).not.toContain('连续使用7天')

    const qaRespond = result.threadDebates?.find((d) => d.rootId === 'pol-1')
    expect(qaRespond?.kind).toBe('answered_qa')
    expect(qaRespond?.kindLabel).toBe('追问与回应')
    expect(qaRespond?.rootAuthor).toBe('深空观察')
    expect(qaRespond?.rootIpLocation).toBe('广东')
    expect(qaRespond?.topReplies[0]?.author).toBe('航天迷')
    expect(qaRespond?.takeaway).toContain('关注焦点')

    const qaFollow = result.threadDebates?.find((d) => d.rootId === 'pol-2')
    expect(qaFollow?.kindLabel).toBe('追问与回应')
    expect(qaFollow?.takeaway).toContain('继续追问')

    const hotDiscussion = result.threadDebates?.find((d) => d.kind === 'hot_discussion')
    expect(hotDiscussion).toBeDefined()
    expect(hotDiscussion?.kindLabel).toBe('楼中楼热议')
    expect(hotDiscussion?.rootId).toBe('pol-3')

    // 确认问句不会被硬塞进电商消费 FAQ 桶
    expect(result.faqItems.some((f) => f.question.includes('值不值得入手'))).toBe(false)
    expect(result.faqItems.some((f) => f.question.includes('哪里买'))).toBe(false)

    // 验证报告已缓存到数据库
    const cachedDetail = contents.getRecordDetail(stored.id)
    expect(cachedDetail?.insights?.source.scene).toBe('discussion')

    // 支持手动切换 sceneOverride
    const overrideRes = await analyzeCommentInsights(
      { contentId: stored.id, sceneOverride: 'commerce' },
      { comments: mockCommentService, contents }
    )
    expect(overrideRes.source.scene).toBe('commerce')
    expect(overrideRes.threadDebates?.find((d) => d.kind === 'answered_qa')?.kindLabel).toBe('疑问与回应')
  })

  it('uses discussion dimensions/lexicons, avoids "踹坑里" false positives, and folds pure URLs', async () => {
    const db = openDatabase(':memory:')
    runMigrations(db)
    cleanups.push(() => db.close())
    const contents = new ContentRepository(db)

    const stored = contents.upsertContent({
      platform: 'bilibili',
      contentId: 'BV1mil999',
      url: 'https://www.bilibili.com/video/BV1mil999',
      title: '卡壳处理真是这样吗？悬火哑火有什么区别【鉴定网络军事言论】',
      author: '装甲车Machinegun',
      authorUid: '650899373',
      publishedAt: '2026-12-06T08:00:00.000Z',
      raw: {}
    })

    contents.insertComments(stored.id, [
      {
        platformCommentId: 'mil-1',
        parentPlatformCommentId: null,
        text: '讲得太专业了，科普细节清晰，长知识了！',
        likeCount: 520,
        replyCount: 3,
        publishedAt: null,
        depth: 0,
        authorName: '军迷甲',
        replies: []
      },
      {
        platformCommentId: 'mil-2',
        parentPlatformCommentId: null,
        text: '我新兵时候遇到过扔手雷脱手，排长一脚把他踹坑里，现实已经被安全员制服了',
        likeCount: 227,
        replyCount: 0,
        publishedAt: null,
        depth: 0,
        authorName: '退伍老兵',
        replies: []
      },
      {
        platformCommentId: 'mil-3',
        parentPlatformCommentId: null,
        text: '根本不是这样处理的，这种影视片段完全不对，容易误导新人[doge]',
        likeCount: 310,
        replyCount: 2,
        publishedAt: null,
        depth: 0,
        authorName: '教官乙',
        replies: []
      },
      {
        platformCommentId: 'mil-url',
        parentPlatformCommentId: null,
        text: 'https://b23.tv/mall-i36ez-8J6b1',
        likeCount: 1709,
        replyCount: 0,
        publishedAt: null,
        depth: 0,
        authorName: '装甲车Machinegun',
        replies: []
      }
    ])

    const discussionRes = await analyzeCommentInsights(
      { contentId: stored.id },
      { comments: mockCommentService, contents }
    )
    expect(discussionRes.source.scene).toBe('discussion')
    expect(discussionRes.stats.collapsedWaterCount).toBe(1)
    expect(discussionRes.stats.effectiveCount).toBe(3)
    expect(discussionRes.stats.praiseCount).toBe(1)
    expect(discussionRes.stats.complaintCount).toBe(1)
    // 「踹坑里」不得再误判为质疑吐槽或信任避坑维度
    expect(discussionRes.topComplaints.some((c) => c.text.includes('踹坑里'))).toBe(false)
    expect(discussionRes.topComplaints[0]?.id).toBe('mil-3')
    expect(discussionRes.topPraises[0]?.id).toBe('mil-1')

    const dimKeys = discussionRes.dimensions.map((d) => d.key)
    expect(dimKeys).toContain('fact_detail')
    expect(dimKeys).toContain('viewpoint_debate')
    expect(dimKeys).toContain('experience_story')
    expect(dimKeys).toContain('meme_humor')
    expect(dimKeys).not.toContain('trust_risk')

    // 切换为通用消费视角时切回 GENERAL_DIMENSIONS
    const commerceRes = await analyzeCommentInsights(
      { contentId: stored.id, sceneOverride: 'commerce' },
      { comments: mockCommentService, contents }
    )
    expect(commerceRes.source.scene).toBe('commerce')
    expect(commerceRes.dimensions.some((d) => d.key === 'fact_detail')).toBe(false)
  })
})

describe('taobao/jd credentials, login checks, and search URL platform detection', () => {
  const dirs: string[] = []
  afterEach(() => {
    while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true })
  })

  it('stores, masks, lists, resolves, and removes taobao and jd credentials', () => {
    const dir = mkdtempSync(join(tmpdir(), 'goodnews-ecom-creds-'))
    dirs.push(dir)
    const db = openDatabase(':memory:')
    runMigrations(db)
    try {
      expect(PLATFORM_NAMES).toEqual(['bilibili', 'douyin', 'xiaohongshu', 'taobao', 'jd', 'x'])
      expect(isPlatformName('taobao')).toBe(true)
      expect(isPlatformName('jd')).toBe(true)

      const creds = new PlatformCredentialService(db, new SecretBox(dir))
      const tbCookie = 'unb=123456; cookie2=abcdef1234567890; _tb_token_=tb_secret_tok'
      const jdCookie = 'pt_key=AAJ_secret_jd_key_123456; pt_pin=jd_buyer_01'

      const tbView = creds.save('taobao', { cookie: tbCookie })
      const jdView = creds.save('jd', { cookie: jdCookie })

      expect(tbView.hasCookie).toBe(true)
      expect(tbView.cookieMasked).toContain('****')
      expect(tbView.cookieMasked).not.toContain('abcdef1234567890')
      expect(jdView.hasCookie).toBe(true)
      expect(jdView.cookieMasked).toContain('****')
      expect(jdView.cookieMasked).not.toContain('AAJ_secret_jd_key_123456')

      expect(creds.list().map((i) => i.platform)).toEqual([
        'bilibili',
        'douyin',
        'xiaohongshu',
        'taobao',
        'jd',
        'x'
      ])
      expect(creds.resolveCookie('taobao')).toBe(tbCookie)
      expect(creds.resolveCookie('jd')).toBe(jdCookie)

      creds.remove('taobao')
      expect(creds.get('taobao').hasCookie).toBe(false)
      expect(creds.resolveCookie('taobao')).toBeNull()
    } finally {
      db.close()
    }
  })

  it('verifies taobao and jd multi-domain cookie deduplication and login confirmation rules', async () => {
    const save = vi.fn()
    const svc = new PlatformLoginService({ save } as unknown as PlatformCredentialService, tmpdir())
    const check = (svc as unknown as { checkLoggedIn: CheckLoginFn }).checkLoggedIn.bind(svc)

    const seenUrls: unknown[] = []
    const makeTask = (platform: 'taobao' | 'jd', cookies: Array<{ name: string; value: string }>) => ({
      loginId: `login-${platform}`,
      platform,
      status: 'pending' as const,
      message: '',
      createdAt: Date.now(),
      context: {
        cookies: async (urls: unknown) => {
          seenUrls.push(urls)
          return cookies
        }
      }
    })

    // Taobao: missing session cookie -> false
    expect((await check(makeTask('taobao', [{ name: 'unb', value: '888' }]))).confirmed).toBe(false)
    // Taobao: valid user + session across domains with duplicate cookie2 -> confirmed & deduplicated
    const tbOk = await check(
      makeTask('taobao', [
        { name: 'unb', value: '888' },
        { name: 'cookie2', value: '1122334455' },
        { name: 'cookie2', value: '1122334455' },
        { name: '_m_h5_tk', value: 'tok_999' }
      ])
    )
    expect(tbOk.confirmed).toBe(true)
    expect(tbOk.cookie).toBe('unb=888; cookie2=1122334455; _m_h5_tk=tok_999')
    expect(seenUrls[0]).toEqual([
      'https://www.taobao.com',
      'https://www.tmall.com',
      'https://h5api.m.tmall.com'
    ])

    // JD: short pt_key -> false
    expect(
      (await check(makeTask('jd', [{ name: 'pt_key', value: 'short' }, { name: 'pt_pin', value: 'u1' }]))).confirmed
    ).toBe(false)
    // JD: pt_key >= 10 + pt_pin -> true
    const jdOk1 = await check(
      makeTask('jd', [
        { name: 'pt_key', value: 'AAJ1234567890' },
        { name: 'pt_pin', value: 'buyer_u1' },
        { name: 'pt_pin', value: 'buyer_u1' }
      ])
    )
    expect(jdOk1.confirmed).toBe(true)
    expect(jdOk1.cookie).toBe('pt_key=AAJ1234567890; pt_pin=buyer_u1')
    expect(seenUrls[seenUrls.length - 1]).toEqual([
      'https://www.jd.com',
      'https://item.jd.com',
      'https://club.jd.com'
    ])

    // JD: thor + unick -> true
    const jdOk2 = await check(
      makeTask('jd', [
        { name: 'thor', value: 'thor_token_value' },
        { name: 'unick', value: 'jd_nick' }
      ])
    )
    expect(jdOk2.confirmed).toBe(true)
  })

  it('detects taobao/tmall/jd URLs and attaches ecommerce collectAdvisory in search items', () => {
    expect(detectSocialPlatformFromUrl('https://item.taobao.com/item.htm?id=123456')).toBe('taobao')
    expect(detectSocialPlatformFromUrl('https://detail.tmall.com/item.htm?id=999')).toBe('taobao')
    expect(detectSocialPlatformFromUrl('https://detail.tmall.hk/hk/item.htm?id=999')).toBe('taobao')
    expect(detectSocialPlatformFromUrl('https://m.tb.cn/h.5xTest')).toBe('taobao')
    expect(detectSocialPlatformFromUrl('https://item.jd.com/100012345.html')).toBe('jd')
    expect(detectSocialPlatformFromUrl('https://npcitem.jd.hk/100012345.html')).toBe('jd')
    expect(detectSocialPlatformFromUrl('https://u.jd.com/abc')).toBe('jd')
    expect(detectSocialPlatformFromUrl('https://3.cn/1-abc')).toBe('jd')
    expect(detectSocialPlatformFromUrl('https://wqitem.jingxi.com/item/view?sku=1')).toBe('jd')

    const items: KeywordSearchItem[] = [
      {
        id: 'w-tb',
        channel: 'web',
        sourceName: 'Web',
        region: 'domestic',
        title: '某品牌香氛洗衣液 2kg',
        zhBrief: null,
        summary: '热销款',
        url: 'https://detail.tmall.com/item.htm?id=888999',
        author: null,
        publishedAt: null,
        metrics: { comments: 120 },
        isAdOrReseller: false,
        tags: []
      },
      {
        id: 'w-jd',
        channel: 'zh_guides',
        sourceName: 'Guides',
        region: 'domestic',
        title: '京东自营浓缩洗衣液',
        zhBrief: null,
        summary: '评价参考',
        url: 'https://item.jd.com/1000999888.html',
        author: null,
        publishedAt: null,
        metrics: {},
        isAdOrReseller: false,
        tags: []
      }
    ]
    const attached = attachCollectAdvisoryToSearchItems(items)
    expect(attached[0]?.collectAdvisory?.tier).toBe('recommended')
    expect(attached[0]?.collectAdvisory?.contentKindLabel).toContain('淘宝/天猫')
    expect(attached[1]?.collectAdvisory?.tier).toBe('worth_trying')
    expect(attached[1]?.collectAdvisory?.contentKindLabel).toContain('京东')
  })
})
