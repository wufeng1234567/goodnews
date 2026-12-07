import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { KeywordSearchItem, KeywordSearchReport, XBloggerView } from '@goodnews/contracts'
import { planSteps } from '../src/agent/planner.js'
import { openDatabase } from '../src/infra/db/connection.js'
import type { LlmMessage } from '../src/services/llm/client.js'
import { runMigrations } from '../src/infra/db/migrate.js'
import { SecretBox } from '../src/services/credentials/crypto.js'
import { PlatformCredentialService } from '../src/services/credentials/platform-credentials.js'
import {
  capSearchItemsPerSource,
  isGuideUrlBlocked,
  isHardNoise,
  isResellerOrAd,
  parseGoogleNewsRssTitle
} from '../src/services/search/channels.js'
import { inferV2exNodesForQuery } from '../src/services/search/community-sources.js'
import {
  buildGithubScopedQueries,
  parseGithubTrendingQueryIntent
} from '../src/services/search/dev-channels.js'
import { queryLocalBloggerPool, stripXHotBoilerplate } from '../src/services/search/x-local-pool.js'
import { buildCompactCommunityQuery } from '../src/services/search/web-channels.js'
import {
  buildHeuristicPlan,
  buildRulePlan,
  compactShortEnQuery,
  detectSearchIntent,
  extractPrimaryEntityAnchors,
  matchesQueryRelevance,
  planKeywordSearch,
  sanitizeXQuery,
  splitSearchKeywords
} from '../src/services/search/planner.js'
import {
  dedupeAndSort,
  filterByTimeRange,
  KeywordSearchService
} from '../src/services/search/service.js'
import {
  formatMethodSourceLabel,
  groundMethods,
  synthesizeKeywordSearch
} from '../src/services/search/synthesizer.js'
import {
  extractPublishedDateFromHtmlSnippet,
  getRedditCooldownUntilForTest,
  parseRedditSearchPayload,
  resetRedditCircuitBreakerForTest,
  runRedditChannel
} from '../src/services/search/web-channels.js'
import { runXChannelAccountFree } from '../src/services/search/x-channel-fallback.js'
import {
  captureTrackedBloggersPublic,
  parseJinaProfileMarkdown,
  parseSyndicationTimelineHtml
} from '../src/services/x-bloggers/capture-public.js'

describe('keyword cross-search (Phase 73)', () => {
  it('plans deals queries with short zhGuideQuery, no min_faves, and strict scope isolation', () => {
    expect(detectSearchIntent('谷歌 Gemini 低价 会员 免费学生认证')).toBe('deals')
    expect(detectSearchIntent('DeepSeek 豆包 通义千问 最新活动')).toBe('vendor_news')

    const allPlan = buildRulePlan('谷歌 Gemini AI Pro 学生认证 低价 跨区', 'all')
    expect(allPlan.intent).toBe('deals')
    expect(allPlan.xZhQuery).not.toContain('min_faves')
    expect(allPlan.xEnQuery).not.toContain('min_faves')
    expect(allPlan.zhGuideQuery?.split(/\s+/).length).toBeLessThanOrEqual(4)
    expect(allPlan.domesticNewsQuery).toBeTruthy()

    const domPlan = buildRulePlan('DeepSeek 豆包 通义千问 最新动向', 'domestic')
    expect(domPlan.xZhQuery).toBeNull()
    expect(domPlan.xEnQuery).toBeNull()
    expect(domPlan.githubQuery).toBeNull()
    expect(domPlan.hnQuery).toBeNull()
    expect(domPlan.domesticNewsQuery).toContain('DeepSeek')

    const overPlan = buildRulePlan('Gemini student discount', 'overseas')
    expect(overPlan.domesticNewsQuery).toBeNull()
    expect(overPlan.zhGuideQuery).toBeNull()
    expect(overPlan.xEnQuery).toBeTruthy()
  })

  it('flags paid reseller/代过 spam while keeping genuine DIY tips', () => {
    expect(isResellerOrAd('日区学生认证100%代过 小店已经开始供货 人工发货')).toBe(true)
    expect(isResellerOrAd('加微信接单代充 过完包退')).toBe(true)
    expect(isResellerOrAd('Gemini Plus 12 个月到货了，限量！卖完就没了 🛒')).toBe(true)
    expect(isResellerOrAd('只要参与一下 Google AI 课程就能直接送 3 个月正价 Gemini Pro')).toBe(false)
    expect(isResellerOrAd('VPN 挂日本 IP 选日区绑定 Visa 卡每月 30 元订阅 Gemini AI Pro')).toBe(false)

    expect(isHardNoise('GemCities – Free Gemini:// capsule hosting')).toBe(true)
    expect(isHardNoise('Gemini AI Pro 港区优惠 40 港币每月')).toBe(false)
  })

  it('parses Google News RSS media suffix cleanly', () => {
    expect(parseGoogleNewsRssTitle('DeepSeek开源昇腾推理代码 - 财联社')).toEqual({
      title: 'DeepSeek开源昇腾推理代码',
      media: '财联社'
    })
    expect(parseGoogleNewsRssTitle('纯标题不含后缀')).toEqual({
      title: '纯标题不含后缀',
      media: null
    })
  })

  it('grounds synthesized methods strictly to retrieved item URLs', () => {
    const items: KeywordSearchItem[] = [
      {
        id: '1',
        channel: 'x',
        sourceName: 'X 中文检索',
        region: 'overseas',
        title: '日本 IP 订阅日区 Gemini AI Pro 教程',
        zhBrief: null,
        summary: '',
        url: 'https://x.com/demo/status/1',
        author: 'demo',
        publishedAt: '2026-12-04T00:00:00.000Z',
        metrics: { likes: 100 },
        isAdOrReseller: false,
        tags: ['Gemini']
      }
    ]

    const methods = groundMethods(
      [
        {
          title: '日区低价订阅',
          product: 'Gemini AI Pro',
          regionOrChannel: '日本区',
          howTo: '切换日本 IP 后绑卡订阅',
          caveat: '需海外 Visa/MasterCard',
          sourceIndexes: [0, 99]
        },
        {
          title: '虚构方法',
          product: 'Test',
          regionOrChannel: '未知',
          howTo: '不存在的链接',
          caveat: '',
          sourceIndexes: [99]
        }
      ],
      items
    )

    expect(methods).toHaveLength(1)
    expect(methods[0]?.sourceUrls).toEqual(['https://x.com/demo/status/1'])
    expect(methods[0]?.sources).toEqual([{ label: 'X @demo', url: 'https://x.com/demo/status/1' }])
  })

  it('splits space-separated keywords without vague filler and ranks full matches highest', () => {
    expect(splitSearchKeywords('gemini 免费')).toEqual(['gemini', '免费'])
    expect(splitSearchKeywords('openai gpt, 低价、跨区')).toEqual(['openai', 'gpt', '低价', '跨区'])
    expect(splitSearchKeywords('LiWithDream/agy-studio')).toEqual(['LiWithDream/agy-studio'])
    expect(buildRulePlan('LiWithDream/agy-studio', 'all').githubQuery).toBe('LiWithDream/agy-studio')
    expect(splitSearchKeywords('免费/白嫖/优惠')).toEqual(['免费', '白嫖', '优惠'])

    const plan = buildRulePlan('gemini', 'overseas')
    expect(plan.keywords).toEqual(['gemini'])
    expect(plan.xZhQuery).not.toContain('海外')
    expect(plan.xZhQuery).not.toContain('最新')
    expect(plan.xEnQuery).not.toContain('overseas')

    const splitPlan = buildRulePlan('gemini 免费', 'overseas')
    expect(splitPlan.keywords).toEqual(['gemini', '免费'])
    expect(splitPlan.xZhQuery).toContain('免费')
    expect(splitPlan.githubQuery).toBe('gemini free')
    expect(splitPlan.hnQuery).toBe('gemini free')

    const partialItem: KeywordSearchItem = {
      id: 'partial',
      channel: 'github',
      sourceName: 'GitHub',
      region: 'overseas',
      title: 'prompts.chat',
      zhBrief: null,
      summary: 'Awesome prompts for Gemini and ChatGPT',
      url: 'https://github.com/f/prompts.chat',
      author: 'f',
      publishedAt: '2026-12-04T00:00:00.000Z',
      metrics: { stars: 179000 },
      isAdOrReseller: false,
      tags: []
    }
    const fullMatchItem: KeywordSearchItem = {
      id: 'full',
      channel: 'x',
      sourceName: 'X 中文检索',
      region: 'overseas',
      title: '完成谷歌免费课程即可免费领取 3 个月 Gemini Pro',
      zhBrief: null,
      summary: '',
      url: 'https://x.com/example/status/2',
      author: 'example',
      publishedAt: '2026-12-04T00:00:00.000Z',
      metrics: { likes: 12 },
      isAdOrReseller: false,
      tags: []
    }
    const ranked = dedupeAndSort([partialItem, fullMatchItem], ['gemini', '免费'])
    expect(ranked[0]?.id).toBe('full')

    // Deals synonym expansion boosts HK regional promo even without literal '免费'
    const hkPromo: KeywordSearchItem = {
      id: 'hk',
      channel: 'x',
      sourceName: 'X 英文检索',
      region: 'overseas',
      title: '港区大羊毛 Gemini Pro 一个月只需34元 40港币/月',
      zhBrief: null,
      summary: '',
      url: 'https://x.com/example/status/3',
      author: 'example',
      publishedAt: '2026-12-04T00:00:00.000Z',
      metrics: { likes: 28 },
      isAdOrReseller: false,
      tags: []
    }
    const rankedWithPromo = dedupeAndSort([partialItem, hkPromo], ['gemini', '免费'])
    expect(rankedWithPromo[0]?.id).toBe('hk')
  })

  it('filters items strictly by timeRange and formats short GitHub source labels', () => {
    const now = new Date('2026-12-05T12:00:00.000Z').getTime()
    const itemAt = (id: string, iso: string | null, channel: KeywordSearchItem['channel'] = 'x', title = 't'): KeywordSearchItem => ({
      id,
      channel,
      sourceName: 'test',
      region: 'overseas',
      title,
      zhBrief: null,
      summary: '',
      url: `https://example.com/${id}`,
      author: null,
      publishedAt: iso,
      metrics: {},
      isAdOrReseller: false,
      tags: []
    })

    const items = [
      itemAt('fresh', '2026-12-05T06:00:00.000Z'),
      itemAt('week', '2026-12-01T00:00:00.000Z'),
      itemAt('month', '2026-11-20T00:00:00.000Z'),
      itemAt('old', '2026-06-01T00:00:00.000Z'),
      itemAt('stale-guide', null, 'zh_guides', '2024 Gemini 免费教程')
    ]

    expect(filterByTimeRange(items, '24h', now).map((i) => i.id)).toEqual(['fresh'])
    expect(filterByTimeRange(items, '7d', now).map((i) => i.id)).toEqual(['fresh', 'week'])
    expect(filterByTimeRange(items, '30d', now).map((i) => i.id)).toEqual(['fresh', 'week', 'month'])
    expect(filterByTimeRange(items, 'all', now)).toHaveLength(5)

    const ghItem = itemAt('gh', '2026-12-04T00:00:00.000Z', 'github', 'open-free-llm-api/awesome-freellm-apis')
    expect(formatMethodSourceLabel(ghItem)).toBe('awesome-freellm-apis')
  })

  it('persists, lists, loads, and deletes keyword search history in SQLite', () => {
    const dir = mkdtempSync(join(tmpdir(), 'goodnews-search-'))
    const db = openDatabase(':memory:')
    runMigrations(db)
    const creds = new PlatformCredentialService(db, new SecretBox(dir))
    const service = new KeywordSearchService(db, creds, dir)

    const sample: KeywordSearchReport = {
      id: 'ks-1',
      query: 'Gemini 免费学生认证',
      scope: 'all',
      channels: ['x', 'domestic_news'],
      xSort: 'top',
      intent: 'deals',
      plan: buildRulePlan('Gemini 免费学生认证', 'all'),
      summary: '共找到 2 个实操渠道',
      methods: [
        {
          title: '学生认证免费 12 个月',
          product: 'Google AI Pro',
          regionOrChannel: '官方学生通道',
          howTo: '提交在读学生认证即可申请',
          caveat: '需支持地区网络环境',
          sourceUrls: ['https://x.com/example/status/1']
        }
      ],
      items: [],
      channelStats: [],
      warnings: [],
      xStatus: 'ok',
      createdAt: '2026-12-05T04:00:00.000Z'
    }

    try {
      service.saveReport(sample)
      expect(service.getLatest()?.id).toBe('ks-1')
      expect(service.getById('ks-1')?.methods).toHaveLength(1)
      const hist = service.listHistory(10)
      expect(hist).toHaveLength(1)
      expect(hist[0]?.methodCount).toBe(1)
      expect(service.deleteById('ks-1')).toBe(true)
      expect(service.getLatest()).toBeNull()
    } finally {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('routes AI deal/search prompts to keyword_search in agent planner', () => {
    expect(planSteps('帮我搜一下 Gemini 低价会员 羊毛渠道')).toEqual(['keyword_search'])
    expect(planSteps('全网搜国产大模型最新优惠活动')).toEqual(['keyword_search'])
  })

  it('injects focusPreset and customPrompt directives into synthesis prompt', async () => {
    const promptsSeen: string[] = []
    const fakeLlm = {
      hasApiKey: () => true,
      async complete(messages: LlmMessage[]) {
        promptsSeen.push(typeof messages[0]?.content === 'string' ? messages[0].content : '')
        return JSON.stringify({
          summary: '已按避坑视角整理 1 条风险要点。',
          methods: [
            {
              title: '低价代充封号风险',
              product: 'ChatGPT',
              regionOrChannel: '风控预警',
              howTo: '共享卡段付款易触发账号批量冻结',
              caveat: '优先使用官方渠道付款',
              sourceIndexes: [0]
            }
          ],
          resellerIndexes: []
        })
      }
    }

    const out = await synthesizeKeywordSearch({
      query: 'ChatGPT Plus',
      intent: 'general',
      focusPreset: 'pitfalls',
      customPrompt: '优先列明卡段风控',
      llm: fakeLlm,
      items: [
        {
          id: 'i1',
          channel: 'x',
          sourceName: 'X @tester',
          region: 'overseas',
          title: 'ChatGPT risk alert',
          zhBrief: null,
          summary: '虚拟卡段触发大批冻结',
          url: 'https://x.com/tester/status/1',
          author: '@tester',
          publishedAt: '2026-12-05T00:00:00.000Z',
          metrics: { likes: 12 },
          isAdOrReseller: false,
          tags: []
        }
      ]
    })

    expect(promptsSeen[0]).toContain('Focus Angle (PITFALLS)')
    expect(promptsSeen[0]).toContain('优先列明卡段风控')
    expect(out.methods).toHaveLength(1)
  })

  it('strictly drops zero-match unrelated items even when total >= 5 and parses Reddit JSON', () => {
    const item = (id: string, title: string): KeywordSearchItem => ({
      id,
      channel: 'x',
      sourceName: 'X',
      region: 'overseas',
      title,
      zhBrief: null,
      summary: '',
      url: `https://x.com/demo/status/${id}`,
      author: 'demo',
      publishedAt: '2026-12-05T00:00:00.000Z',
      metrics: { likes: 500 },
      isAdOrReseller: false,
      tags: []
    })

    const ranked = dedupeAndSort(
      [
        item('1', 'Bitcoin crashes today'),
        item('2', 'Football score update'),
        item('3', 'Crypto airdrop alerts'),
        item('4', 'Unrelated weather forecast'),
        item('5', 'Stock market rally'),
        item('6', 'Gemini 学生认证免费 12 个月官方入口')
      ],
      ['gemini', '学生认证']
    )
    expect(ranked.map((i) => i.id)).toEqual(['6'])

    const redditItems = parseRedditSearchPayload({
      data: {
        children: [
          {
            data: {
              title: 'Gemini Pro student offer works in JP region',
              selftext: 'Verified with edu card.',
              permalink: '/r/GoogleGeminiAI/comments/abc123/gemini_student/',
              subreddit: 'GoogleGeminiAI',
              author: 'helper1',
              created_utc: 1764920000,
              score: 42,
              num_comments: 15,
              over_18: false
            }
          },
          {
            data: {
              title: 'NSFW spam',
              permalink: '/r/test/comments/999/',
              over_18: true
            }
          }
        ]
      }
    })
    expect(redditItems).toHaveLength(1)
    expect(redditItems[0]).toMatchObject({
      channel: 'reddit',
      sourceName: 'Reddit · r/GoogleGeminiAI',
      url: 'https://www.reddit.com/r/GoogleGeminiAI/comments/abc123/gemini_student/',
      metrics: { points: 42, comments: 15 }
    })
  })

  it('prevents substring "ai" false positives, requires core entity hits, and labels reddit/web sources', () => {
    const tokens = splitSearchKeywords('Gemini student plan free Google AI Pro 学生免费 地区限制')
    expect(tokens).toEqual([
      'Gemini',
      'student',
      'plan',
      'free',
      'Google',
      'AI',
      'Pro',
      '学生免费',
      '地区限制'
    ])

    const make = (
      id: string,
      title: string,
      summary: string,
      channel: KeywordSearchItem['channel'] = 'x',
      sourceName = 'X 中文检索'
    ): KeywordSearchItem => ({
      id,
      channel,
      sourceName,
      region: 'overseas',
      title,
      zhBrief: null,
      summary,
      url: `https://example.com/${id}`,
      author: null,
      publishedAt: '2026-12-05T08:00:00.000Z',
      metrics: {},
      isAdOrReseller: false,
      tags: []
    })

    const trump = make(
      'trump',
      'Trump Claims U.S. Total Control of Greenland at Defense Forum',
      'President Trump announced America now holds complete control of Greenland.'
    )
    const zhuhai = make(
      'zhuhai',
      'Zhuhai Airshow 2026 Prepares with J-35 Debut and Navy Ships',
      'Jets streak overhead in Zhuhai.'
    )
    const gta = make(
      'gta',
      'GTA VI Faces China Backlash Over Taiwan Flag in Game',
      'Taiwan flag stood out in game.'
    )
    const speed = make(
      'speed',
      'IShowSpeed Lands in Shanghai to Kick Off Asia Tour',
      'IShowSpeed burst onto Shanghai streets.'
    )
    const genericStudent = make(
      'student-only',
      'Free student metro plan in London',
      'No tech product mentioned.'
    )
    const realOffer = make(
      'real-gemini',
      'Claim a Google One student offer (Google AI Pro)',
      '仅限支持国家或地区，香港及中国大陆不在支持列表，需 SheerID 学生认证。',
      'web',
      'AI 联网 · Google 帮助中心'
    )
    const realReddit = make(
      'real-reddit',
      'Google AI Pro student discount eligibility by country',
      'Gemini Pro 1-year free student offer discussion.',
      'reddit',
      'Reddit · r/GoogleGeminiAI'
    )

    expect(matchesQueryRelevance(`${trump.title} ${trump.summary}`, tokens).relevant).toBe(false)
    expect(matchesQueryRelevance(`${zhuhai.title} ${zhuhai.summary}`, tokens).relevant).toBe(false)
    expect(matchesQueryRelevance(`${gta.title} ${gta.summary}`, tokens).relevant).toBe(false)
    expect(matchesQueryRelevance(`${speed.title} ${speed.summary}`, tokens).relevant).toBe(false)
    expect(matchesQueryRelevance(`${genericStudent.title} ${genericStudent.summary}`, tokens).relevant).toBe(false)

    const ranked = dedupeAndSort([trump, zhuhai, gta, speed, genericStudent, realOffer, realReddit], tokens)
    expect(ranked.map((r) => r.id).sort()).toEqual(['real-gemini', 'real-reddit'])
    expect(formatMethodSourceLabel(realOffer)).toBe('Google 帮助中心')
    expect(formatMethodSourceLabel(realReddit)).toBe('Reddit · r/GoogleGeminiAI')
  })

  it('compacts long LLM AND queries in planKeywordSearch so GitHub/HN/X keep high recall', async () => {
    expect(
      compactShortEnQuery('Gemini student plan free Google AI Pro region restriction', null)
    ).toBe('Gemini student')
    expect(
      sanitizeXQuery(
        'Gemini student plan free Google AI Pro region restriction -filter:replies',
        '(Gemini OR "Google AI Pro") (student OR free) -filter:replies'
      )
    ).toBe('(Gemini OR "Google AI Pro") (student OR free) -filter:replies')

    const overConjunctiveLlm = {
      hasApiKey: () => true,
      async complete() {
        return JSON.stringify({
          intent: 'deals',
          xZhQuery: 'Gemini student plan 学生免费 Google AI Pro 地区限制 -filter:replies',
          xEnQuery: 'Gemini student plan free Google AI Pro region restriction -filter:replies',
          domesticNewsQuery: null,
          zhGuideQuery: null,
          githubQuery: 'Gemini student plan free Google AI Pro region restriction',
          hnQuery: 'Gemini student plan free Google AI Pro region restriction'
        })
      }
    }

    const plan = await planKeywordSearch(
      'Gemini student plan free Google AI Pro 学生免费 地区限制',
      'overseas',
      overConjunctiveLlm,
      true
    )

    expect(plan.xZhQuery).toContain('OR')
    expect(plan.xEnQuery).toContain('OR')
    expect(plan.githubQuery?.split(/\s+/).length).toBeLessThanOrEqual(3)
    expect(plan.githubQuery).toBe('Gemini student')
    expect(plan.hnQuery).toBe('Gemini student')
  })

  it('enforces primary entity anchor guard and builds clean mixed CN+EN githubQuery', () => {
    const fullTokens = splitSearchKeywords('Antigravity 反重力 改区 美国 403 扫码')
    expect(extractPrimaryEntityAnchors(fullTokens)).toEqual(['Antigravity', '反重力'])

    const cnBrandTokens = splitSearchKeywords('华为云 码道 登录 429 报错 解决')
    expect(extractPrimaryEntityAnchors(cnBrandTokens)).toEqual(['华为云', '码道'])

    const queryTokens = splitSearchKeywords('Antigravity 改区 美国 403')
    expect(extractPrimaryEntityAnchors(queryTokens)).toEqual(['Antigravity'])
    expect(matchesQueryRelevance('美国国会质询黄仁勋芯片出口', queryTokens).relevant).toBe(false)
    expect(matchesQueryRelevance('美国签证预约系统 403 报错汇总', queryTokens).relevant).toBe(false)
    expect(matchesQueryRelevance('Antigravity 改区美国后报 403 解法', queryTokens).relevant).toBe(true)
    expect(matchesQueryRelevance('反重力 改区美国后报 403 解法', queryTokens).relevant).toBe(true)

    const mixedPlan = buildHeuristicPlan('反重力 Antigravity 登录 403 扫码', 'all')
    expect(mixedPlan.intent).toBe('general')
    expect(mixedPlan.githubQuery).toBe('Antigravity 403')

    const regionTroubleshootPlan = buildRulePlan('Antigravity 改区 美国 403', 'all')
    expect(regionTroubleshootPlan.intent).toBe('general')
    expect(regionTroubleshootPlan.githubQuery).toBe('Antigravity 403')

    const zhAliasPlan = buildRulePlan('反重力 登录 403 扫码', 'all')
    expect(zhAliasPlan.githubQuery).toBe('Antigravity 403')

    const cjkOnlyPlan = buildRulePlan('飞书 扫码 登录 报错', 'all')
    expect(cjkOnlyPlan.githubQuery).toBe('飞书')
  })

  it('trips and resets Reddit 403 circuit breaker and uses zero-key fast recall before LLM fallback', async () => {
    resetRedditCircuitBreakerForTest()
    expect(getRedditCooldownUntilForTest()).toBe(0)

    let directRedditCalls = 0
    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url.includes('reddit.com/search.json')) {
        directRedditCalls += 1
        return new Response('Forbidden', { status: 403 })
      }
      if (url.includes('news.google.com/rss/search')) {
        const rss = `<?xml version="1.0" encoding="UTF-8"?>
          <rss version="2.0"><channel>
            <item>
              <title>Antigravity 403 region fix thread - Reddit</title>
              <link>https://www.reddit.com/r/AntigravityIDE/comments/1a2b3c/region_403_fix/</link>
              <pubDate>Fri, 05 Dec 2026 08:00:00 GMT</pubDate>
              <description>How to fix 403 verification loop</description>
            </item>
          </channel></rss>`
        return new Response(rss, { status: 200, headers: { 'content-type': 'application/rss+xml' } })
      }
      if (url.includes('hn.algolia.com/api/v1/search')) {
        return new Response(
          JSON.stringify({
            hits: [
              {
                title: 'Antigravity login 403 discussion on r/coding',
                url: 'https://www.reddit.com/r/coding/comments/9z8y7x/antigravity_login_403/',
                created_at: '2026-12-05T10:00:00.000Z',
                points: 35,
                num_comments: 14
              }
            ]
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
      return new Response('Not Found', { status: 404 })
    })

    const htmlSearchFn = vi.fn(async () => [])
    const llmSearchFn = vi.fn(async () => [])
    const modelCfg = {
      provider: 'openai-compatible' as const,
      baseUrl: 'http://127.0.0.1:3425/v1',
      apiKey: 'local-key',
      model: 'deepseek-flash'
    }

    try {
      const t0 = 1_700_000_000_000
      const first = await runRedditChannel('Antigravity 403', '30d', undefined, modelCfg, {
        enableCircuitBreaker: true,
        enableZeroKeyFallback: true,
        fetchFn: mockFetch as never,
        htmlSearchFn,
        llmSearchFn,
        nowMs: t0
      })

      expect(directRedditCalls).toBe(1)
      expect(getRedditCooldownUntilForTest()).toBe(t0 + 30 * 60_000)
      expect(first.stat.status).toBe('ok')
      expect(first.items).toHaveLength(2)
      expect(llmSearchFn).not.toHaveBeenCalled()

      // 冷却窗口内再次调用，彻底跳过 reddit.com/search.json 直连探测
      const second = await runRedditChannel('Antigravity 403', '30d', undefined, modelCfg, {
        enableCircuitBreaker: true,
        enableZeroKeyFallback: true,
        fetchFn: mockFetch as never,
        htmlSearchFn,
        llmSearchFn,
        nowMs: t0 + 5 * 60_000
      })
      expect(directRedditCalls).toBe(1)
      expect(second.items).toHaveLength(2)

      resetRedditCircuitBreakerForTest()
      expect(getRedditCooldownUntilForTest()).toBe(0)

      await runRedditChannel('Antigravity 403', '30d', undefined, modelCfg, {
        enableCircuitBreaker: true,
        enableZeroKeyFallback: true,
        fetchFn: mockFetch as never,
        htmlSearchFn,
        llmSearchFn,
        nowMs: t0 + 6 * 60_000
      })
      expect(directRedditCalls).toBe(2)
    } finally {
      resetRedditCircuitBreakerForTest()
    }
  })

  it('preserves local SQLite X hits under strict budget, extracts HTML dates, and recovers @deepseek_ai/@karpathy', async () => {
    const db = openDatabase(':memory:')
    runMigrations(db)
    try {
      const nowIso = new Date().toISOString()
      db.prepare(
        `INSERT INTO x_blogger_posts (
           id, tweet_id, mode, blogger_handle, post_type, title, summary, quoted_text, url, url_hash,
           published_at, fetched_at, metrics_json
         ) VALUES (
           'p-ag-local', '8801', 'tracked', 'dotey', 'original',
           'Antigravity 美区 403 扫码排障记录', '使用美区账号验证即可通过', NULL,
           'https://x.com/dotey/status/8801', 'h8801', ?, ?, '{"likes":66}'
         )`
      ).run(nowIso, nowIso)

      const plan = buildRulePlan('反重力 Antigravity 登录 403 扫码', 'all')
      const started = Date.now()
      const xRes = await runXChannelAccountFree({
        plan,
        keywords: plan.keywords,
        timeRange: '7d',
        db,
        networkBudgetMs: 220,
        resolvedModelConfig: {
          provider: 'openai-compatible',
          baseUrl: 'http://127.0.0.1:3425/v1',
          apiKey: 'local',
          model: 'deepseek-flash'
        },
        llmWebSearchFn: () => new Promise(() => {}),
        htmlFallbackSearchFn: async () => []
      })
      const elapsed = Date.now() - started
      expect(elapsed).toBeLessThan(1_500)
      expect(xRes.stat.status).toBe('ok')
      expect(xRes.items.map((i) => i.url)).toEqual(['https://x.com/dotey/status/8801'])
    } finally {
      db.close()
    }

    expect(
      extractPublishedDateFromHtmlSnippet(
        '<html><head><meta property="article:published_time" content="2026-12-04T09:30:00Z"></head></html>'
      )
    ).toBe('2026-12-04T09:30:00.000Z')
    expect(
      extractPublishedDateFromHtmlSnippet(
        '<script type="application/ld+json">{"@type":"TechArticle","datePublished":"2026-12-03"}</script>'
      )
    ).toBe('2026-12-03')

    const syndHtml = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
      props: {
        pageProps: {
          timeline: {
            entries: [
              {
                type: 'tweet',
                content: {
                  tweet: {
                    id_str: '1990011223344',
                    full_text: 'DeepSeek-V3.2 inference engine open-sourced today.',
                    created_at: 'Fri Dec 04 12:00:00 +0000 2026',
                    favorite_count: 4200,
                    retweet_count: 800,
                    user: { screen_name: 'deepseek_ai', name: 'DeepSeek' }
                  }
                }
              }
            ]
          }
        }
      }
    })}</script>`
    const syndParsed = parseSyndicationTimelineHtml(syndHtml, 'deepseek_ai')
    expect(syndParsed.tweets).toHaveLength(1)
    expect(syndParsed.tweets[0]?.url).toBe('https://x.com/deepseek_ai/status/1990011223344')

    const jinaMd = [
      'Title: Andrej Karpathy (@karpathy) / X',
      'New LLM tokenization lecture notes and repo walkthrough 2026-12-05',
      '[12:30 PM](https://x.com/karpathy/status/1990099887766)'
    ].join('\n')
    const jinaParsed = parseJinaProfileMarkdown(jinaMd, 'karpathy')
    expect(jinaParsed).toHaveLength(1)
    expect(jinaParsed[0]?.bloggerHandle).toBe('karpathy')
    expect(jinaParsed[0]?.publishedAt).toBe('2026-12-05T00:00:00.000Z')

    const nowIso = new Date().toISOString()
    const bloggers: XBloggerView[] = [
      {
        id: 'b-ds',
        handle: 'deepseek_ai',
        displayName: 'DeepSeek',
        xUserId: null,
        bio: null,
        followersCount: null,
        avatarUrl: null,
        groupName: '官方动态',
        sourceAccountId: null,
        enabled: true,
        pinned: false,
        lastFetchedAt: null,
        lastStatus: null,
        lastError: null,
        createdAt: nowIso,
        updatedAt: nowIso
      }
    ]
    const fallbackRes = await captureTrackedBloggersPublic({
      bloggers,
      timeRange: '30d',
      fetchProfileTweets: async () => {
        throw new Error('FxEmbed 接口返回 HTTP 503')
      },
      fallbackProfileTweets: async () => ({
        tweets: [
          {
            tweetId: '1990011223344',
            bloggerHandle: 'deepseek_ai',
            bloggerName: 'DeepSeek',
            postType: 'original',
            title: 'DeepSeek update',
            summary: 'DeepSeek update summary',
            url: 'https://x.com/deepseek_ai/status/1990011223344',
            publishedAt: nowIso,
            metrics: { likes: 500 },
            quotedText: null,
            lang: 'en'
          }
        ],
        validEmpty: false
      })
    })
    expect(fallbackRes.tweets).toHaveLength(1)
    expect(fallbackRes.errorsByHandle.size).toBe(0)
    expect(fallbackRes.countsByHandle.get('deepseek_ai')).toBe(1)
  })

  it('retains GitHub Issues via sourceName/url anchor, keeps evergreen canonical repo, blocks scraper mirrors & stealth resellers, and drops off-topic mainstream brand tweets', () => {
    expect(isGuideUrlBlocked('https://stargazers.cn/repo/foo/bar')).toBe(true)
    expect(isGuideUrlBlocked('https://p.codekk.com/detail/Android/foo')).toBe(true)
    expect(isGuideUrlBlocked('https://blog.gitcode.com/12345.html')).toBe(true)
    expect(isGuideUrlBlocked('https://linux.do/t/topic/998877')).toBe(false)

    expect(
      isResellerOrAd('daichongaixiamo/chatgpt-plus-pro-codex-cn-guide https://github.com/daichongaixiamo/x')
    ).toBe(true)
    expect(isResellerOrAd('警惕低价代充黑卡触发封号风控指南')).toBe(false)

    const qrKeywords = splitSearchKeywords('google-qr-sms-helper TL SNlM0e')
    const nowMs = new Date('2026-12-06T12:00:00.000Z').getTime()
    const evergreenRepo: KeywordSearchItem = {
      id: 'gh-repo',
      channel: 'github',
      sourceName: 'GitHub',
      region: 'overseas',
      title: 'havenicec/google-qr-sms-helper',
      zhBrief: null,
      summary: 'Google QR verification helper',
      url: 'https://github.com/havenicec/google-qr-sms-helper',
      author: 'havenicec',
      publishedAt: '2026-10-20T00:00:00.000Z',
      metrics: { stars: 68 },
      isAdOrReseller: false,
      tags: []
    }
    const ghIssue: KeywordSearchItem = {
      id: 'gh-issue-14',
      channel: 'github',
      sourceName: 'GitHub · havenicec/google-qr-sms-helper Issue',
      region: 'overseas',
      title: '[#14] 扫码后提示未知原因无法处理',
      zhBrief: null,
      summary: '重试依然弹二维码循环',
      url: 'https://github.com/havenicec/google-qr-sms-helper/issues/14',
      author: 'user1',
      publishedAt: '2026-12-04T00:00:00.000Z',
      metrics: { comments: 9 },
      isAdOrReseller: false,
      tags: []
    }

    const timeKept = filterByTimeRange([evergreenRepo, ghIssue], '30d', nowMs, qrKeywords)
    expect(timeKept.map((i) => i.id)).toEqual(['gh-repo', 'gh-issue-14'])
    const qrRanked = dedupeAndSort(timeKept, qrKeywords)
    expect(qrRanked).toHaveLength(2)

    const claudeKeywords = splitSearchKeywords('Claude Code 429 rate limit fix')
    const offTopicClaude: KeywordSearchItem = {
      id: 'off-claude',
      channel: 'x',
      sourceName: 'X · 关注博主库',
      region: 'overseas',
      title: 'MiniMax M4 vs Claude 3.7 coding benchmark',
      zhBrief: null,
      summary: 'Detailed evaluation of coding models',
      url: 'https://x.com/oran_ge/status/1',
      author: 'oran_ge',
      publishedAt: '2026-12-05T00:00:00.000Z',
      metrics: { likes: 200 },
      isAdOrReseller: false,
      tags: []
    }
    const realClaude429: KeywordSearchItem = {
      id: 'on-claude-429',
      channel: 'reddit',
      sourceName: 'Reddit · r/ClaudeAI',
      region: 'overseas',
      title: 'Claude Code 429 rate limit fix after token refresh',
      zhBrief: null,
      summary: 'Clear ~/.claude auth cache to stop 429 loop',
      url: 'https://www.reddit.com/r/ClaudeAI/comments/1abcde/fix_429/',
      author: 'u/dev',
      publishedAt: '2026-12-05T00:00:00.000Z',
      metrics: { points: 55 },
      isAdOrReseller: false,
      tags: []
    }
    const offTopicIssue429: KeywordSearchItem = {
      id: 'issue-num-429',
      channel: 'github',
      sourceName: 'GitHub · foo/bar PR',
      region: 'overseas',
      title: '[#429] chore: add CLAUDE.md instructions',
      zhBrief: null,
      summary: 'Adds project conventions file',
      url: 'https://github.com/foo/bar/pull/429',
      author: 'foo',
      publishedAt: '2026-12-05T00:00:00.000Z',
      metrics: { comments: 1 },
      isAdOrReseller: false,
      tags: []
    }
    const claudeRanked = dedupeAndSort(
      [offTopicClaude, offTopicIssue429, realClaude429],
      claudeKeywords
    )
    expect(claudeRanked.map((i) => i.id)).toEqual(['on-claude-429'])
  })

  it('caps per-source flooding, compacts community queries, and maps Grok/subscription nodes on V2EX', () => {
    const mk = (id: string, media: string) => ({
      id,
      sourceName: `国内新闻 · ${media}`,
      url: `https://news.google.com/rss/articles/${id}`
    })
    const flooded = [
      mk('o1', 'OrcaRouter'),
      mk('o2', 'OrcaRouter'),
      mk('o3', 'OrcaRouter'),
      mk('o4', 'OrcaRouter'),
      mk('o5', 'OrcaRouter'),
      mk('k1', '36Kr'),
      mk('a1', 'AIBase'),
      mk('i1', 'IT之家'),
      mk('s1', '少数派')
    ]
    const capped = capSearchItemsPerSource(flooded, {
      maxPerSource: 2,
      maxTotal: 18,
      minKeep: 6
    })
    expect(capped.filter((x) => x.sourceName.includes('OrcaRouter'))).toHaveLength(2)
    expect(capped.map((x) => x.id)).toEqual(['o1', 'o2', 'k1', 'a1', 'i1', 's1'])

    expect(buildCompactCommunityQuery('Grok 套餐 优惠 白嫖 Ultra Plus Premium', 3)).toBe(
      'Grok 套餐 优惠'
    )
    expect(inferV2exNodesForQuery('Grok 套餐 优惠')).toEqual(['programmer', 'deals'])

    // 精确 owner/repo 附带排障关键词时必须保留核心词，不再丢词只扫全仓最新 Issue
    const magpiePlan = buildRulePlan(
      'yetone/magpie codex workbuddy 100001 OR tooLongUnsaid OR "prompt is too long"',
      'all'
    )
    expect(magpiePlan.githubQuery).toContain('yetone/magpie')
    expect(magpiePlan.githubQuery).toContain('100001')
    expect(magpiePlan.githubQuery).toContain('tooLongUnsaid')

    const codexLoginPlan = buildRulePlan('openai/codex login auth OAuth 403 error', 'overseas')
    expect(codexLoginPlan.githubQuery).toContain('openai/codex')
    expect(codexLoginPlan.githubQuery).toContain('403')

    const approvalPlan = buildRulePlan(
      'codex desktop full access approval_policy computer use 权限 批准',
      'all'
    )
    expect(approvalPlan.githubQuery).toContain('approval_policy')

    const scopedMagpie = buildGithubScopedQueries(
      'yetone/magpie codex 切换 OR switch OR failover OR account',
      '90d',
      10
    )
    expect(scopedMagpie.ownerRepo).toBe('yetone/magpie')
    expect(scopedMagpie.hasExtraKeywords).toBe(true)
    expect(scopedMagpie.issueQuery).not.toContain('切换')
    expect(scopedMagpie.issueQuery).not.toContain(' OR ')
    expect(scopedMagpie.relaxedIssueQuery).toBe('repo:yetone/magpie codex')

    // 长尾排障检索（codex add-phone 手机号）过滤掉仅泛提 codex 的 V2EX 帖
    const codexPhoneKws = splitSearchKeywords('codex add-phone 手机号')
    const genericCodexV2: KeywordSearchItem = {
      id: 'v2-generic',
      channel: 'zh_guides',
      sourceName: 'V2EX · OpenAI',
      region: 'domestic',
      title: '下个月不会续订 Codex 了，写代码不如其他模型',
      zhBrief: null,
      summary: '分享一下最近用 Codex 写项目的主观感受',
      url: 'https://www.v2ex.com/t/1262003',
      author: 'u1',
      publishedAt: '2026-12-06T00:00:00.000Z',
      metrics: { comments: 58 },
      isAdOrReseller: false,
      tags: []
    }
    const exactCodexPhone: KeywordSearchItem = {
      id: 'gh-phone',
      channel: 'github',
      sourceName: 'GitHub · openai/codex Issue',
      region: 'overseas',
      title: 'Windows Codex login redirects to add-phone and rejects phone',
      zhBrief: null,
      summary: 'After signing in redirected to auth.openai.com/add-phone',
      url: 'https://github.com/openai/codex/issues/45647',
      author: 'kmj0810',
      publishedAt: '2026-12-06T00:00:00.000Z',
      metrics: { comments: 1 },
      isAdOrReseller: false,
      tags: []
    }
    const filteredCodex = dedupeAndSort([genericCodexV2, exactCodexPhone], codexPhoneKws)
    expect(filteredCodex.map((i) => i.id)).toEqual(['gh-phone'])
  })

  it('routes GitHub trending search intent cleanly and filters X trend boilerplate false positives', () => {
    const planZh = buildRulePlan('github 热门项目 trending', 'all')
    expect(planZh.githubQuery).toBe('github trending')

    const planLang = buildRulePlan('github python 本周热门项目', 'all')
    expect(planLang.githubQuery).toBe('github trending python weekly')

    expect(parseGithubTrendingQueryIntent('github trending')).toEqual({
      language: null,
      since: 'daily'
    })
    expect(parseGithubTrendingQueryIntent('github trending rust weekly')).toEqual({
      language: 'rust',
      since: 'weekly'
    })
    expect(parseGithubTrendingQueryIntent('yetone/magpie trending')).toBeNull()
    expect(parseGithubTrendingQueryIntent('github codex trending')).toBeNull()

    expect(stripXHotBoilerplate('Only on X · Trending · 418K posts')).toBe('')
    expect(stripXHotBoilerplate('Technology · Trending in US · 12.5K posts')).toBe('Technology')

    const dir = mkdtempSync(join(tmpdir(), 'goodnews-x-trend-filter-'))
    try {
      const db = openDatabase(join(dir, 'test.db'))
      runMigrations(db)
      const nowIso = new Date().toISOString()
      db.prepare(
        `INSERT INTO global_hot_items (
           id, source_id, platform, source_name, category, title, title_key, summary,
           url, url_hash, content_hash, published_at, fetched_at, metrics_json, score,
           score_breakdown_json, matched_tags_json, triage_status, triage_method
         ) VALUES (?, ?, 'x', 'X Explore Trending', 'other', ?, ?, ?, ?, ?, ?, ?, ?, '{}', 60, '{}', '[]', 'kept', 'rule_only')`
      ).run(
        'x-trend-noise',
        'src-x-trending',
        '#WilliamEstConcertD1',
        'williamestconcertd1',
        'Only on X · Trending · 418K posts',
        'https://x.com/search?q=%23WilliamEstConcertD1&src=trend_click',
        'hash-noise',
        'chash-noise',
        nowIso,
        nowIso
      )
      db.prepare(
        `INSERT INTO global_hot_items (
           id, source_id, platform, source_name, category, title, title_key, summary,
           url, url_hash, content_hash, published_at, fetched_at, metrics_json, score,
           score_breakdown_json, matched_tags_json, triage_status, triage_method
         ) VALUES (?, ?, 'x', 'X AI 大模型高赞', 'ai', ?, ?, ?, ?, ?, ?, ?, ?, '{}', 80, '{}', '[]', 'kept', 'rule_only')`
      ).run(
        'x-github-real',
        'src-x-ai',
        'Top GitHub Trending AI repos this week: Strata and OpenUI',
        'topgithubtrendingairepos',
        'Strata and OpenUI jumped to top of GitHub Trending today',
        'https://x.com/ai_builder/status/2129999999999999999',
        'hash-real',
        'chash-real',
        nowIso,
        nowIso
      )

      const kws = splitSearchKeywords('github 热门项目 trending')
      const hits = queryLocalBloggerPool(db, '7d', kws)
      expect(hits.map((h) => h.url)).toEqual([
        'https://x.com/ai_builder/status/2129999999999999999'
      ])
      db.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
