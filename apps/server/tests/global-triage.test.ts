import { afterEach, describe, expect, it, vi } from 'vitest'

const { mockProxyFetch } = vi.hoisted(() => ({
  mockProxyFetch: vi.fn()
}))
vi.mock('../src/infra/net/proxy.js', () => ({
  proxyFetch: mockProxyFetch
}))

import { parseFeed } from '../src/services/ingest/rss.js'
import {
  GLOBAL_SEED_SOURCES,
  fetchPublicGlobalSource,
  parseHfDailyPapers,
  parseHnAlgolia,
  parseRedditListing
} from '../src/services/hot/global-feeds.js'
import {
  inferV2exNodesForQuery,
  searchGeekForumsViaBing
} from '../src/services/search/community-sources.js'
import {
  buildTitleKey,
  cleanAndDedupeCandidates,
  normalizeGlobalUrl,
  titleSimilarity
} from '../src/services/hot/triage/layer1-clean.js'
import { scoreCandidates } from '../src/services/hot/triage/layer2-score.js'
import type { FlashLlm } from '../src/services/hot/triage/layer3-flash.js'
import { runTriagePipeline } from '../src/services/hot/triage/pipeline.js'
import type { RawGlobalCandidate } from '../src/services/hot/triage/types.js'

const ATOM_FEED = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>The Verge AI</title>
  <entry>
    <title>OpenAI &amp; Anthropic Release New Safety Spec</title>
    <link rel="self" href="https://www.theverge.com/rss/self" />
    <link rel="alternate" type="text/html" href="https://www.theverge.com/ai/2026/12/safety-spec" />
    <published>2026-12-04T07:00:00-05:00</published>
    <author><name>Bo Moore</name></author>
    <content type="html">&lt;p&gt;Detailed &lt;b&gt;AI safety&lt;/b&gt; summary.&lt;/p&gt;</content>
  </entry>
</feed>`

const RSS_WITH_DC = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel>
    <item>
      <title>EU Tariffs Debate Escalates</title>
      <link>https://www.theguardian.com/world/2026/dec/04/eu-tariffs?utm_source=rss</link>
      <dc:creator>Peter Muiruri</dc:creator>
      <pubDate>Fri, 04 Dec 2026 07:00:39 GMT</pubDate>
      <description><![CDATA[<p>European ministers met over tariffs.</p>]]></description>
    </item>
  </channel>
</rss>`

afterEach(() => {
  mockProxyFetch.mockReset()
})

describe('parseFeed (fast-xml-parser)', () => {
  it('parses Atom entries with rel=alternate link and author.name', () => {
    const items = parseFeed(ATOM_FEED)
    expect(items).toHaveLength(1)
    expect(items[0]).toEqual({
      title: 'OpenAI & Anthropic Release New Safety Spec',
      url: 'https://www.theverge.com/ai/2026/12/safety-spec',
      content: 'Detailed AI safety summary.',
      author: 'Bo Moore',
      publishedAt: '2026-12-04T12:00:00.000Z'
    })
  })

  it('parses RSS 2.0 dc:creator and handles malformed non-feed input safely', () => {
    const items = parseFeed(RSS_WITH_DC)
    expect(items).toHaveLength(1)
    expect(items[0]?.author).toBe('Peter Muiruri')
    expect(items[0]?.publishedAt).toBe('2026-12-04T07:00:39.000Z')
    expect(parseFeed('<html><body>not rss</body></html>')).toEqual([])
  })
})

describe('global-feeds', () => {
  it('contains all 18 expected seed sources with proper X filters, Telegram, and GitHub Trending seeds', () => {
    const ids = GLOBAL_SEED_SOURCES.map((s) => s.id)
    expect(ids).toEqual([
      'src-x-news',
      'src-x-trending',
      'src-x-ai',
      'src-x-politics',
      'src-hf-papers',
      'src-hn-ai',
      'src-techcrunch-ai',
      'src-verge-ai',
      'src-bbc-world',
      'src-guardian-world',
      'src-reddit-localllama',
      'src-reddit-openai',
      'src-reddit-claude',
      'src-openai-blog',
      'src-v2ex-hot',
      'src-nodeseek-rss',
      'src-tg-durov',
      'src-github-trending'
    ])
    const xAi = GLOBAL_SEED_SOURCES.find((s) => s.id === 'src-x-ai')
    const xPol = GLOBAL_SEED_SOURCES.find((s) => s.id === 'src-x-politics')
    const tgSeed = GLOBAL_SEED_SOURCES.find((s) => s.id === 'src-tg-durov')
    const ghSeed = GLOBAL_SEED_SOURCES.find((s) => s.id === 'src-github-trending')
    expect(xAi?.url).toContain('-filter%3Areplies')
    expect(xPol?.url).toContain('-filter%3Areplies')
    expect(tgSeed?.platform).toBe('telegram')
    expect(tgSeed?.enabled).toBe(true)
    expect(ghSeed?.platform).toBe('github')
    expect(ghSeed?.url).toBe('https://github.com/trending?since=daily')
    expect(GLOBAL_SEED_SOURCES.filter((s) => s.requiresXAuth)).toHaveLength(4)
  })

  it('infers targeted V2EX nodes and parses Bing geek forum search hits', async () => {
    expect(inferV2exNodesForQuery('Claude Code Anthropic 额度')).toEqual(['claude'])
    expect(inferV2exNodesForQuery('OpenAI Codex GPT-5')).toEqual(['openai'])
    expect(inferV2exNodesForQuery('Antigravity 反重力 登录 403')).toEqual(['google'])
    expect(inferV2exNodesForQuery('Cursor MCP 编程')).toEqual(['programmer', 'create'])
    expect(inferV2exNodesForQuery('Claude 免费试用 羊毛')).toEqual(['claude', 'deals'])

    const bingHtml = `
      <ol id="b_results">
        <li class="b_algo">
          <h2><a href="https://linux.do/t/topic/512345">Antigravity 改区美国 403 扫码解决方案 - LINUX DO</a></h2>
          <p>2026年12月5日 · 实测绑定美区账号后清除缓存重新登录即可解决 403。</p>
        </li>
        <li class="b_algo">
          <h2><a href="https://www.nodeseek.com/post-223344-1">Gemini 学生优惠最新风控说明 - NodeSeek</a></h2>
          <p>2026-12-04 亲测需要真实教育邮箱。</p>
        </li>
        <li class="b_algo">
          <h2><a href="https://www.v2ex.com/t/1199887">Claude Code CLI 踩坑记录 - V2EX</a></h2>
          <p>Dec 3, 2026 分享终端配置经验。</p>
        </li>
      </ol>
    `
    mockProxyFetch.mockResolvedValueOnce(new Response(bingHtml, { status: 200 }))
    const entries = await searchGeekForumsViaBing('Antigravity 403')
    expect(entries).toHaveLength(3)
    expect(entries.map((e) => e.sourceName)).toEqual(['Linux.do', 'NodeSeek', 'V2EX'])
    expect(entries[0]?.publishedAt).toBe('2026-12-05')
    expect(entries[1]?.publishedAt).toBe('2026-12-04')
    expect(entries[2]?.publishedAt).toBe('2026-12-03')
  })

  it('parses HuggingFace Daily Papers and Hacker News Algolia payloads', () => {
    const hfSource = GLOBAL_SEED_SOURCES.find((s) => s.id === 'src-hf-papers')!
    const hfItems = parseHfDailyPapers(
      [
        {
          publishedAt: '2026-12-04T08:00:00.000Z',
          numComments: 4,
          paper: {
            id: '2612.05100',
            title: 'Small-Large LLM Collaboration',
            summary: 'Efficient speculative routing.',
            upvotes: 42,
            authors: [{ name: 'Alice' }, { name: 'Bob' }, { name: 'Carol' }, { name: 'Dave' }]
          }
        }
      ],
      hfSource
    )
    expect(hfItems).toHaveLength(1)
    expect(hfItems[0]?.url).toBe('https://huggingface.co/papers/2612.05100')
    expect(hfItems[0]?.author).toBe('Alice, Bob, Carol (+1)')
    expect(hfItems[0]?.metrics).toEqual({ upvotes: 42, comments: 4 })

    const hnSource = GLOBAL_SEED_SOURCES.find((s) => s.id === 'src-hn-ai')!
    const hnItems = parseHnAlgolia(
      {
        hits: [
          {
            objectID: '50749376',
            title: 'Prelude 9B &amp; Open Weights',
            url: 'https://openeurollm.eu/blog/prelude',
            author: 'magru',
            points: 320,
            num_comments: 98,
            created_at: '2026-12-04T09:00:00Z'
          }
        ]
      },
      hnSource
    )
    expect(hnItems).toHaveLength(1)
    expect(hnItems[0]?.title).toBe('Prelude 9B & Open Weights')
    expect(hnItems[0]?.metrics).toEqual({ points: 320, comments: 98 })

    const redditSource = GLOBAL_SEED_SOURCES.find((s) => s.id === 'src-reddit-localllama')!
    const redditItems = parseRedditListing(
      {
        data: {
          children: [
            {
              data: {
                title: 'Pinned Megathread',
                permalink: '/r/LocalLLaMA/comments/pin1/',
                stickied: true
              }
            },
            {
              data: {
                title: 'Qwen3-32B local quant benchmark &amp; tips',
                permalink: '/r/LocalLLaMA/comments/abc123/qwen3/',
                url: 'https://github.com/example/qwen3-bench',
                selftext: 'Runs at 45 tok/s on 24GB VRAM.',
                author: 'localllm_user',
                score: 480,
                num_comments: 62,
                created_utc: 1796400000
              }
            }
          ]
        }
      },
      redditSource
    )
    expect(redditItems).toHaveLength(1)
    expect(redditItems[0]?.platform).toBe('reddit')
    expect(redditItems[0]?.url).toBe('https://www.reddit.com/r/LocalLLaMA/comments/abc123/qwen3/')
    expect(redditItems[0]?.author).toBe('u/localllm_user')
    expect(redditItems[0]?.metrics).toEqual({ points: 480, comments: 62 })
  })

  it('fetches Guardian RSS with honest RSS UA and force proxy mode', async () => {
    mockProxyFetch.mockResolvedValue(new Response(RSS_WITH_DC, { status: 200 }))
    const guardian = GLOBAL_SEED_SOURCES.find((s) => s.id === 'src-guardian-world')!
    const items = await fetchPublicGlobalSource(guardian)

    expect(items).toHaveLength(1)
    expect(items[0]?.platform).toBe('rss')
    expect(items[0]?.author).toBe('Peter Muiruri')
    expect(mockProxyFetch).toHaveBeenCalledWith(
      guardian.url,
      expect.objectContaining({
        headers: expect.objectContaining({ 'user-agent': 'goodnews-rss-reader/1.0' })
      }),
      { mode: 'force' }
    )
  })
})

describe('triage Layer 1 cleaning & cross-source dedupe', () => {
  it('normalizes X and media tracking URLs cleanly', () => {
    expect(
      normalizeGlobalUrl('https://twitter.com/alice/status/123456/photo/1?s=20&t=abc')
    ).toBe('https://x.com/alice/status/123456')
    expect(
      normalizeGlobalUrl('https://www.bbc.co.uk/news/articles/c123?at_medium=RSS&at_campaign=rss')
    ).toBe('https://www.bbc.co.uk/news/articles/c123')
    expect(buildTitleKey('OpenAI Cuts API Price - Reuters')).toBe('openaicutsapiprice')
    expect(
      titleSimilarity(
        'Edmundo González returns from exile in Spain',
        'Edmundo González returns from exile'
      )
    ).toBeGreaterThanOrEqual(0.72)
  })

  it('drops promoted/spam/sports/short noise and merges cross-source duplicates', () => {
    const now = '2026-12-04T12:00:00.000Z'
    const candidates: RawGlobalCandidate[] = [
      {
        sourceId: 'src-x-ai',
        platform: 'x',
        sourceName: 'X AI',
        categoryHint: 'ai',
        title: 'Promoted AI Ad',
        summary: 'Sponsored message',
        url: 'https://x.com/ad/status/1',
        author: 'ad',
        publishedAt: now,
        metrics: { likes: 500 },
        isPromoted: true
      },
      {
        sourceId: 'src-x-ai',
        platform: 'x',
        sourceName: 'X AI',
        categoryHint: 'ai',
        title: 'Comment "AGENT" and I\'ll DM you our prompt pack!',
        summary: 'FREE Pro access for 1 year if you follow + RT',
        url: 'https://x.com/spam/status/2',
        author: 'spam',
        publishedAt: now,
        metrics: { likes: 400 }
      },
      {
        sourceId: 'src-aljazeera',
        platform: 'rss',
        sourceName: 'Al Jazeera',
        categoryHint: 'politics',
        title: 'Arsenal VAR review controversy',
        summary: 'Premier League match dispute',
        url: 'https://www.aljazeera.com/sports/2026/12/4/arsenal-var?traffic_source=rss',
        author: null,
        publishedAt: now,
        metrics: {}
      },
      {
        sourceId: 'src-x-politics',
        platform: 'x',
        sourceName: 'X 国际时政高赞',
        categoryHint: 'politics',
        title: 'Senate grills Nvidia CEO Jensen Huang over AI chip export controls',
        summary: 'Lawmakers pressed on export enforcement.',
        url: 'https://twitter.com/news/status/999/photo/1?s=20',
        author: 'news',
        publishedAt: now,
        metrics: { likes: 1200, retweets: 300 }
      },
      {
        sourceId: 'src-bbc-world',
        platform: 'rss',
        sourceName: 'BBC World News',
        categoryHint: 'politics',
        title: 'Senate grills Nvidia CEO Jensen Huang over AI chip export controls - BBC',
        summary: 'BBC coverage of the US Senate committee hearing on AI chip export controls.',
        url: 'https://www.bbc.co.uk/news/articles/huang123?at_medium=RSS',
        author: null,
        publishedAt: now,
        metrics: {}
      }
    ]

    const { passed, dropped } = cleanAndDedupeCandidates(candidates, now)
    expect(dropped).toHaveLength(3)
    expect(dropped.map((d) => d.dropReason)).toEqual([
      '广告或推广内容',
      '疑似评论引流或抽奖推广',
      '非目标频道路径（体育/视频杂项）'
    ])
    expect(passed).toHaveLength(1)
    // 权威直链 BBC 优先保留，并合并 X 来源标注
    expect(passed[0]?.sourceId).toBe('src-bbc-world')
    expect(passed[0]?.alsoReportedBy).toContain('X 国际时政高赞')
    expect(passed[0]?.metrics.likes).toBe(1200)
  })
})

describe('triage Layer 2 scoring & Layer 3 Flash pipeline', () => {
  it('scores AI and politics items transparently and drops off-topic lifestyle/sports', async () => {
    const nowMs = Date.parse('2026-12-04T12:00:00.000Z')
    const nowIso = new Date(nowMs).toISOString()
    const staleIso = new Date(nowMs - 120 * 3_600_000).toISOString()

    const candidates: RawGlobalCandidate[] = [
      {
        sourceId: 'src-hf-papers',
        platform: 'huggingface',
        sourceName: 'HuggingFace Daily Papers',
        categoryHint: 'ai',
        title: 'DeepSeek-V4 Open-Weight Reasoning Model with Speculative Decoding',
        summary: 'New open-weight MoE model achieves SOTA benchmark inference speed.',
        url: 'https://huggingface.co/papers/2612.99999',
        author: 'Research Team',
        publishedAt: nowIso,
        metrics: { upvotes: 65, comments: 12 }
      },
      {
        sourceId: 'src-bbc-world',
        platform: 'rss',
        sourceName: 'BBC World News',
        categoryHint: 'politics',
        title: 'EU announces new tariffs and export controls amid trade war summit',
        summary: 'European lawmakers backed new sanctions and bilateral talks.',
        url: 'https://www.bbc.co.uk/news/articles/eu-trade',
        author: null,
        publishedAt: nowIso,
        metrics: {}
      },
      {
        sourceId: 'src-guardian-world',
        platform: 'rss',
        sourceName: 'The Guardian World',
        categoryHint: 'politics',
        title: 'Chelsea vs Liverpool Premier League match preview',
        summary: 'Football fans await tonight kickoff.',
        url: 'https://www.theguardian.com/football/2026/dec/04/preview',
        author: 'Sports Desk',
        publishedAt: nowIso,
        metrics: {}
      },
      {
        sourceId: 'src-techcrunch-ai',
        platform: 'rss',
        sourceName: 'TechCrunch AI',
        categoryHint: 'ai',
        title: 'Old OpenAI announcement from last week',
        summary: 'Stale item beyond 96 hours.',
        url: 'https://techcrunch.com/2026/11/25/old-openai',
        author: 'Staff',
        publishedAt: staleIso,
        metrics: {}
      }
    ]

    const result = await runTriagePipeline(candidates, {
      useLlm: false,
      fetchedAt: nowIso,
      now: nowMs
    })

    expect(result.flashUsed).toBe(false)
    expect(result.kept).toHaveLength(2)
    expect(result.kept[0]?.category).toBe('ai')
    expect(result.kept[0]?.triageMethod).toBe('rule_only')
    expect(result.kept[0]?.matchedTags.length).toBeGreaterThan(0)
    expect(result.kept[1]?.category).toBe('politics')
    expect(result.dropped).toHaveLength(2)
  })

  it('batches Flash calls (max 32, batch size 16), reuses cache, and degrades gracefully on batch error', async () => {
    const nowMs = Date.parse('2026-12-04T12:00:00.000Z')
    const nowIso = new Date(nowMs).toISOString()

    // 构造 35 条互不重复的有效 AI 候选：第 0 条命中缓存，剩余 34 条按 Top 32 拆为 2 批（16 + 16）
    const candidates: RawGlobalCandidate[] = Array.from({ length: 35 }, (_, idx) => ({
      sourceId: 'src-techcrunch-ai',
      platform: 'rss',
      sourceName: 'TechCrunch AI',
      categoryHint: 'ai',
      title: `OpenAI LabBatch${idx} Releases AlphaCode${idx} Model Variant${idx}`,
      summary: `Detailed LLM benchmark report for release ${idx} with open-weight tools.`,
      url: `https://techcrunch.com/2026/12/04/ai-update-${idx}`,
      author: 'Tech Reporter',
      publishedAt: nowIso,
      metrics: {}
    }))

    const cleaned = cleanAndDedupeCandidates(candidates, nowIso)
    const scored = scoreCandidates(cleaned.passed, nowMs)
    const cachedTarget = scored[0]!
    const existingBriefs = new Map([
      [
        cachedTarget.contentHash,
        {
          zhBrief: '缓存命中：OpenAI 发布模型评测更新。',
          category: 'ai' as const,
          triageMethod: 'flash_llm' as const
        }
      ]
    ])

    let callCount = 0
    const mockLlm: FlashLlm = {
      hasApiKey: () => true,
      complete: vi.fn(async () => {
        callCount += 1
        if (callCount >= 2) {
          throw new Error('simulated batch 2 persistent failure')
        }
        return JSON.stringify({
          items: Array.from({ length: 16 }, (_, i) => ({
            i,
            keep: i !== 15,
            cat: 'ai',
            brief: i !== 15 ? `中文速览条目 ${i}：LLM 工具基准更新。` : '',
            reason: i === 15 ? '标题党营销' : ''
          }))
        })
      })
    }

    const result = await runTriagePipeline(candidates, {
      llm: mockLlm,
      existingBriefs,
      fetchedAt: nowIso,
      now: nowMs
    })

    // 第 0 条走缓存，剩下 34 条取 Top 32 -> 第 1 批成功（1 次），第 2 批及拆分半批均失败（3 次）
    expect(callCount).toBe(4)
    expect(result.flashUsed).toBe(true)

    const cachedItem = result.items.find((it) => it.url === cachedTarget.url)
    expect(cachedItem?.zhBrief).toBe('缓存命中：OpenAI 发布模型评测更新。')
    expect(cachedItem?.triageMethod).toBe('flash_llm')

    const flashDrops = result.dropped.filter((it) => it.dropReason?.startsWith('Flash复筛：'))
    expect(flashDrops).toHaveLength(1)

    // 第 2 批失败平滑降级为 rule_only 保留
    const ruleFallbacks = result.kept.filter((it) => it.triageMethod === 'rule_only')
    expect(ruleFallbacks.length).toBeGreaterThanOrEqual(16)
  })

  it('drops NSFW/adult spam mentioning AI keywords in Layer 1 before scoring or Flash LLM', () => {
    const { passed, dropped } = cleanAndDedupeCandidates([
      {
        sourceId: 'src-x-ai',
        platform: 'x',
        sourceName: 'X AI',
        categoryHint: 'ai',
        title: 'ChatGPT 约炮 NSFW OnlyFans 成人福利合集，点主页领取',
        summary: 'NSFW adult content promo with ChatGPT tag.',
        url: 'https://x.com/spammer/status/999001',
        author: 'spammer',
        publishedAt: '2026-12-04T12:00:00.000Z',
        metrics: { likes: 500 }
      }
    ])

    expect(passed).toHaveLength(0)
    expect(dropped).toHaveLength(1)
    expect(dropped[0]?.dropReason).toBe('疑似低俗或色情引流内容')
  })

  it('recovers Flash briefs via half-batch split retry when full batch returns malformed JSON', async () => {
    const nowMs = Date.parse('2026-12-04T12:00:00.000Z')
    const nowIso = new Date(nowMs).toISOString()

    const candidates: RawGlobalCandidate[] = Array.from({ length: 16 }, (_, idx) => ({
      sourceId: 'src-techcrunch-ai',
      platform: 'rss',
      sourceName: 'TechCrunch AI',
      categoryHint: 'ai',
      title: `OpenAI QuoteTest${idx} Releases "QuotedVariant${idx}" Benchmark`,
      summary: `Detailed LLM quote report ${idx} with "quoted phrase".`,
      url: `https://techcrunch.com/2026/12/04/quote-recover-${idx}`,
      author: 'Tech Reporter',
      publishedAt: nowIso,
      metrics: {}
    }))

    let callCount = 0
    const mockLlm: FlashLlm = {
      hasApiKey: () => true,
      complete: vi.fn(async (messages) => {
        callCount += 1
        const userText = typeof messages[1]?.content === 'string' ? messages[1].content : ''
        expect(userText).not.toContain('"')
        if (callCount === 1) {
          return '{"items":[{"i":0,"keep":true,"cat":"ai","brief":"未转义"引号导致JSON失效"}]}'
        }
        return JSON.stringify({
          items: Array.from({ length: 8 }, (_, i) => ({
            i,
            keep: true,
            cat: 'ai',
            brief: `拆批恢复成功 ${callCount}-${i}：OpenAI 发布基准测试更新。`,
            reason: ''
          }))
        })
      })
    }

    const result = await runTriagePipeline(candidates, {
      llm: mockLlm,
      fetchedAt: nowIso,
      now: nowMs
    })

    expect(callCount).toBe(3)
    expect(result.flashUsed).toBe(true)
    expect(result.kept).toHaveLength(16)
    expect(result.kept.every((it) => it.triageMethod === 'flash_llm' && Boolean(it.zhBrief))).toBe(true)
  })

  it('emits streaming rule triage and per-batch Flash callbacks in chronological order', async () => {
    const nowMs = Date.parse('2026-12-04T12:00:00.000Z')
    const nowIso = new Date(nowMs).toISOString()

    const candidates: RawGlobalCandidate[] = Array.from({ length: 18 }, (_, idx) => ({
      sourceId: 'src-hn-ai',
      platform: 'hackernews',
      sourceName: 'Hacker News AI',
      categoryHint: 'ai',
      title: `OpenAI StreamEventModel${idx} Benchmark`,
      summary: `Release ${idx} for open-weight transformer evaluation.`,
      url: `https://news.ycombinator.com/item?id=${99000 + idx}`,
      author: 'researcher',
      publishedAt: nowIso,
      metrics: { points: 200 + idx }
    }))

    const events: string[] = []
    let batchNo = 0
    const mockLlm: FlashLlm = {
      hasApiKey: () => true,
      complete: vi.fn(async () => {
        batchNo += 1
        const size = batchNo === 1 ? 16 : 2
        return JSON.stringify({
          items: Array.from({ length: size }, (_, i) => ({
            i,
            keep: true,
            cat: 'ai',
            brief: `流式中文速览 B${batchNo}-${i}`,
            reason: ''
          }))
        })
      })
    }

    const result = await runTriagePipeline(candidates, {
      llm: mockLlm,
      fetchedAt: nowIso,
      now: nowMs,
      onRuleTriageDone: ({ items }) => {
        events.push(`rule:${items.length}`)
      },
      onFlashBatchStart: ({ batchIndex, batchTotal }) => {
        events.push(`start:${batchIndex + 1}/${batchTotal}`)
      },
      onFlashBatchDone: ({ batchIndex, batchTotal, updated }) => {
        events.push(`done:${batchIndex + 1}/${batchTotal}:${updated.length}`)
      }
    })

    expect(result.flashUsed).toBe(true)
    expect(events).toEqual(['rule:18', 'start:1/2', 'done:1/2:16', 'start:2/2', 'done:2/2:2'])
  })
})
