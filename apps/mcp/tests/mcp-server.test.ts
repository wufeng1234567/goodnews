import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GoodNewsHttpClient, isAutoStartableLoopbackUrl, type GoodNewsClient } from '../src/client.js'
import { compactBloggerPosts, formatLocalTime, formatRelativeAge } from '../src/formatters.js'
import { validateSafeImageDir } from '../src/media-download.js'
import { createGoodNewsMcpServer } from '../src/server.js'

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()!
    await fn()
  }
})

async function connectTestPair(clientMock: GoodNewsClient) {
  const server = createGoodNewsMcpServer(clientMock)
  const client = new Client({ name: 'test-host', version: '0.1.0' })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
  cleanups.push(async () => {
    await client.close().catch(() => undefined)
    await server.close().catch(() => undefined)
  })
  return { client, server }
}

describe('@goodnews/mcp server protocol integration (Phase 92)', () => {
  it('lists all 18 intel tools and 7 methodology prompts', async () => {
    const mockClient: GoodNewsClient = {
      requestJson: vi.fn(async () => ({})),
      streamCapture: vi.fn(async () => ({ batches: [], usedAccounts: [], warnings: [], totalItems: 0 }))
    }
    const { client } = await connectTestPair(mockClient)

    const tools = await client.listTools()
    expect(tools.tools.map((t) => t.name).sort()).toEqual([
      'goodnews_author_history',
      'goodnews_collect_comments',
      'goodnews_comment_insights',
      'goodnews_diagnostics',
      'goodnews_hot_feeds',
      'goodnews_inspect_topic',
      'goodnews_list_feedback',
      'goodnews_log_feedback',
      'goodnews_manage_sources',
      'goodnews_memory_search',
      'goodnews_read_source',
      'goodnews_read_x_tweet',
      'goodnews_search',
      'goodnews_source_reputation',
      'goodnews_trace',
      'goodnews_trace_history',
      'goodnews_x_posts',
      'goodnews_x_refresh'
    ])

    const prompts = await client.listPrompts()
    expect(prompts.prompts.map((p) => p.name).sort()).toEqual([
      'analyze_deals_and_risks',
      'build_learning_path',
      'daily_intel_briefing',
      'fact_check_claim',
      'product_reputation_audit',
      'self_iterate_goodnews',
      'social_campaign_insights'
    ])

    const dealPrompt = await client.getPrompt({
      name: 'analyze_deals_and_risks',
      arguments: { topic: 'Gemini Student Plan' }
    })
    expect(dealPrompt.messages[0]?.content.type).toBe('text')
    if (dealPrompt.messages[0]?.content.type === 'text') {
      expect(dealPrompt.messages[0].content.text).toContain('goodnews_read_x_tweet')
      expect(dealPrompt.messages[0].content.text).toContain('goodnews_log_feedback')
    }

    const learnPrompt = await client.getPrompt({
      name: 'build_learning_path',
      arguments: { topic: 'Rust Async', currentLevel: '有 TypeScript 经验', goal: '写高并发 CLI' }
    })
    expect(learnPrompt.messages[0]?.content.type).toBe('text')
    if (learnPrompt.messages[0]?.content.type === 'text') {
      const text = learnPrompt.messages[0].content.text
      expect(text).toContain('Rust Async')
      expect(text).toContain('有 TypeScript 经验')
      expect(text).toContain('写高并发 CLI')
      expect(text).toContain('recall_context')
      expect(text).toContain('search_vault')
      expect(text).toContain('goodnews_memory_search')
      expect(text).toContain('goodnews_source_reputation')
      expect(text).toContain('focusPreset="learn"')
      expect(text).toContain('goodnews_read_source')
      expect(text).toContain('goodnews_trace')
      expect(text).toContain('goodnews_author_history')
      expect(text).toContain('save_note(append=true)')
      expect(text).toContain('ingest_vault_path')
      expect(text).toContain('save_companion_note')
    }

    const socialPrompt = await client.getPrompt({
      name: 'social_campaign_insights',
      arguments: { product: '帕尼缇娜洗衣液', platform: '小红书' }
    })
    expect(socialPrompt.messages[0]?.content.type).toBe('text')
    if (socialPrompt.messages[0]?.content.type === 'text') {
      const text = socialPrompt.messages[0].content.text
      expect(text).toContain('帕尼缇娜洗衣液')
      expect(text).toContain('小红书')
      expect(text).toContain('goodnews_collect_comments')
      expect(text).toContain('goodnews_comment_insights')
      expect(text).toContain('goodnews_read_source')
      expect(text).toContain('404')
      expect(text).toContain('选题钩子')
      expect(text).toContain('FAQ')
      expect(text).toContain('合规')
      expect(text).toContain('MyVibe')
    }

    const socialPromptDefault = await client.getPrompt({
      name: 'social_campaign_insights',
      arguments: { product: '浓缩留香洗衣液' }
    })
    expect(socialPromptDefault.messages[0]?.content.type).toBe('text')
    if (socialPromptDefault.messages[0]?.content.type === 'text') {
      expect(socialPromptDefault.messages[0].content.text).toContain('小红书/抖音')
    }
  })

  it('dispatches search with useLlm=false, filters ads by default, and executes self-iteration tools', async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = []
    const mockClient: GoodNewsClient = {
      requestJson: vi.fn(async <T>(method: string, path: string, body?: unknown): Promise<T> => {
        calls.push({ method, path, body })
        if (path === '/search') {
          return {
            id: 'sr-1',
            query: 'Gemini student free',
            scope: 'overseas',
            timeRange: '24h',
            channels: ['x', 'web'],
            xSort: 'top',
            intent: 'deals',
            plan: {
              intent: 'deals',
              keywords: ['Gemini', 'student'],
              xZhQuery: 'Gemini',
              xEnQuery: 'Gemini',
              domesticNewsQuery: null,
              zhGuideQuery: null,
              githubQuery: null,
              hnQuery: null
            },
            summary: '',
            methods: [],
            items: [
              {
                id: 'x-1',
                channel: 'x',
                sourceName: 'X · 关注博主库',
                region: 'overseas',
                title: 'Free 0-dollar Pro guide',
                zhBrief: null,
                summary: 'Official student eligibility steps',
                url: 'https://x.com/dotey/status/1001',
                author: 'dotey',
                publishedAt: '2026-12-05T10:00:00Z',
                metrics: { likes: 120 },
                isAdOrReseller: false,
                tags: ['Gemini']
              },
              {
                id: 'x-2',
                channel: 'x',
                sourceName: 'X · 网页补搜',
                region: 'overseas',
                title: 'Paid reseller ad',
                zhBrief: null,
                summary: 'Paid service DM to buy',
                url: 'https://x.com/ad/status/1002',
                author: 'adbot',
                publishedAt: '2026-12-05T09:00:00Z',
                metrics: {},
                isAdOrReseller: true,
                tags: []
              }
            ],
            channelStats: [{ channel: 'x', label: 'X 推文', status: 'ok', count: 2, message: null }],
            warnings: [],
            xPoolLastRefreshedAt: '2026-12-05T00:00:00Z',
            createdAt: '2026-12-05T10:00:00Z'
          } as T
        }
        if (path === '/intel/read-x-tweet') {
          return {
            ok: true,
            url: 'https://x.com/dotey/status/1001',
            author: 'dotey',
            title: '@dotey: Full tweet',
            publishedAt: '2026-12-05T10:00:00Z',
            metrics: { likes: 120, retweets: 15 },
            content: 'Full text and top comments',
            links: []
          } as T
        }
        if (path === '/intel/read-source') {
          return {
            ok: true,
            kind: 'hackernews',
            platform: 'Hacker News',
            source: 'Hacker News',
            url: 'https://news.ycombinator.com/item?id=42000000',
            author: 'pg',
            title: 'Show HN: Fast local reader',
            publishedAt: '2026-12-05T12:00:00Z',
            metrics: { points: 320, comments: 42 },
            content: 'First-hand post body',
            comments: Array.from({ length: 26 }, (_, idx) => ({
              author: `dev${idx + 1}`,
              text: idx === 24 ? 'Floor 25 exact workaround' : `Comment ${idx + 1}`,
              publishedAt: '2026-12-05T13:15:00Z'
            })),
            links: [{ text: 'Original', url: 'https://example.org/post' }]
          } as T
        }
        if (path === '/intel/read-sources') {
          return {
            items: [
              {
                ok: true,
                kind: 'github',
                platform: 'GitHub',
                source: 'GitHub · openai/codex PR #13',
                url: 'https://github.com/openai/codex/pull/13',
                author: 'maintainer',
                title: 'Fix OAuth region 403 redirect',
                publishedAt: '2026-12-06T04:00:00Z',
                metrics: { comments: 3 },
                content: 'Merged PR description',
                comments: [
                  {
                    author: 'reviewer',
                    text: 'Verified fix on Windows',
                    publishedAt: '2026-12-06T04:30:00Z',
                    tag: 'pr_comment'
                  }
                ],
                links: []
              },
              {
                ok: true,
                kind: 'v2ex',
                platform: 'V2EX',
                source: 'V2EX · Google',
                url: 'https://www.v2ex.com/t/1199887',
                author: 'geek_cn',
                title: 'Antigravity 403 扫码解决记录',
                publishedAt: '2026-12-06T05:00:00Z',
                metrics: { comments: 12 },
                content: 'V2EX thread body',
                comments: [],
                links: []
              }
            ]
          } as T
        }
        if (path.startsWith('/intel/memory?')) {
          return {
            items: [
              {
                id: 'mem-1',
                url: 'https://github.com/openai/codex/pull/13',
                platform: 'GitHub',
                source: 'GitHub · openai/codex PR #13',
                author: 'maintainer',
                title: 'Fix OAuth region 403 redirect',
                summary: 'Merged PR fixing 403',
                contentSnippet: 'Clear cached region token and re-login',
                publishedAt: '2026-12-06T04:00:00Z',
                updatedAt: '2026-12-06T06:00:00Z',
                hitCount: 2
              }
            ]
          } as T
        }
        if (path === '/intel/diagnostics') {
          return {
            generatedAt: '2026-12-05T10:00:00Z',
            xBloggers: {
              total: 16,
              enabled: 16,
              fetched: 16,
              staleOver24h: 0,
              failedCount: 0,
              failedHandles: [],
              totalStoredPosts: 228
            },
            xSearchConfig: {
              mode: 'zero_login',
              indexProvider: 'none',
              hasIndexApiKey: false,
              allowLocalCookieFallback: false
            },
            xAccountsSummary: { total: 0, ready: 0, suspended: 0, expired: 0, cooldown: 0 },
            recentSearches: [],
            feedbackSummary: { openCount: 1, appliedCount: 0, recentOpen: [] },
            counts: { bookmarks: 2, globalHot: 12, sources: 5 }
          } as T
        }
        if (path === '/intel/feedback' && method === 'POST') {
          return {
            id: 'fb-1',
            ...(body as object),
            status: 'open',
            createdAt: '2026-12-05T10:00:00Z',
            updatedAt: '2026-12-05T10:00:00Z'
          } as T
        }
        if (path.startsWith('/intel/feedback/') && method === 'PATCH') {
          return { id: 'fb-1', status: 'applied', appliedActions: ['done'] } as T
        }
        return { items: [] } as T
      }),
      streamCapture: vi.fn(async () => ({
        batches: [{ label: '@OpenAI', status: 'ok', count: 16 }],
        usedAccounts: ['FxEmbed(免登录)'],
        warnings: [],
        totalItems: 16
      }))
    }
    const { client } = await connectTestPair(mockClient)

    const searchRes = await client.callTool({
      name: 'goodnews_search',
      arguments: { query: 'Gemini student free', scope: 'overseas', timeRange: '24h' }
    })
    expect(searchRes.isError).toBeFalsy()
    expect(calls[0]).toMatchObject({
      method: 'POST',
      path: '/search',
      body: { query: 'Gemini student free', scope: 'overseas', timeRange: '24h', useLlm: false }
    })
    const parsedSearch = JSON.parse(
      (searchRes.content[0] as { type: 'text'; text: string }).text
    ) as {
      totalReturned: number
      hiddenAdsCount: number
      xPoolRefreshedTime?: string
      xPoolStaleHint?: string
      items: Array<{ author: string }>
    }
    expect(parsedSearch.totalReturned).toBe(1)
    expect(parsedSearch.hiddenAdsCount).toBe(1)
    expect(parsedSearch.xPoolRefreshedTime).toBe('2026-12-05 08:00')
    expect(parsedSearch.xPoolStaleHint).toContain('goodnews_x_refresh')
    expect(parsedSearch.items[0]?.author).toBe('@dotey')

    const readRes = await client.callTool({
      name: 'goodnews_read_x_tweet',
      arguments: { url: 'https://x.com/dotey/status/1001' }
    })
    expect(readRes.isError).toBeFalsy()
    expect(JSON.parse((readRes.content[0] as { type: 'text'; text: string }).text).ok).toBe(true)

    const readSourceRes = await client.callTool({
      name: 'goodnews_read_source',
      arguments: { url: 'https://news.ycombinator.com/item?id=42000000' }
    })
    expect(readSourceRes.isError).toBeFalsy()
    const parsedSource = JSON.parse(
      (readSourceRes.content[0] as { type: 'text'; text: string }).text
    ) as {
      ok: boolean
      kind: string
      publishedDate: string
      sourceCitation: string
      comments: Array<{ publishedDate: string }>
    }
    expect(parsedSource.ok).toBe(true)
    expect(parsedSource.kind).toBe('hackernews')
    expect(parsedSource.publishedDate).toBe('2026-12-05')
    expect(parsedSource.sourceCitation).toContain('GoodNews · Hacker News')
    expect(parsedSource.comments).toHaveLength(26)
    expect(parsedSource.comments[0]?.publishedDate).toBe('2026-12-05')

    const batchReadRes = await client.callTool({
      name: 'goodnews_read_source',
      arguments: {
        urls: [
          'https://github.com/openai/codex/pull/13',
          'https://www.v2ex.com/t/1199887'
        ]
      }
    })
    expect(batchReadRes.isError).toBeFalsy()
    const parsedBatch = JSON.parse(
      (batchReadRes.content[0] as { type: 'text'; text: string }).text
    ) as {
      totalRequested: number
      okCount: number
      items: Array<{ publishedDate: string; sourceCitation: string; comments: Array<{ tag?: string }> }>
    }
    expect(parsedBatch.totalRequested).toBe(2)
    expect(parsedBatch.okCount).toBe(2)
    expect(parsedBatch.items[0]?.publishedDate).toBe('2026-12-06')
    expect(parsedBatch.items[0]?.sourceCitation).toContain('GitHub · openai/codex PR #13')
    expect(parsedBatch.items[0]?.comments[0]?.tag).toBe('pr_comment')

    const missingUrlRes = await client.callTool({
      name: 'goodnews_read_source',
      arguments: {}
    })
    expect(missingUrlRes.isError).toBe(true)

    const memRes = await client.callTool({
      name: 'goodnews_memory_search',
      arguments: { q: 'OAuth 403', platform: 'GitHub', limit: 5 }
    })
    expect(memRes.isError).toBeFalsy()
    const parsedMem = JSON.parse(
      (memRes.content[0] as { type: 'text'; text: string }).text
    ) as {
      totalReturned: number
      items: Array<{ publishedDate: string; sourceCitation: string; hitCount: number }>
    }
    expect(parsedMem.totalReturned).toBe(1)
    expect(parsedMem.items[0]?.publishedDate).toBe('2026-12-06')
    expect(parsedMem.items[0]?.sourceCitation).toContain('GitHub · openai/codex PR #13')
    expect(parsedMem.items[0]?.hitCount).toBe(2)

    const diagRes = await client.callTool({ name: 'goodnews_diagnostics', arguments: {} })
    expect(diagRes.isError).toBeFalsy()
    expect(
      JSON.parse((diagRes.content[0] as { type: 'text'; text: string }).text).xBloggers
        .totalStoredPosts
    ).toBe(228)

    const logRes = await client.callTool({
      name: 'goodnews_log_feedback',
      arguments: {
        query: 'Gemini student free',
        hostAgent: 'deepseek-harness',
        qualityScore: 4,
        gaps: ['None major'],
        suggestions: ['Keep refreshing']
      }
    })
    expect(logRes.isError).toBeFalsy()

    const patchRes = await client.callTool({
      name: 'goodnews_list_feedback',
      arguments: { action: 'update', id: 'fb-1', status: 'applied', appliedActions: ['done'] }
    })
    expect(patchRes.isError).toBeFalsy()
    expect(JSON.parse((patchRes.content[0] as { type: 'text'; text: string }).text).status).toBe(
      'applied'
    )
  })

  it('returns MCP isError=true without crashing when GoodNews backend fails', async () => {
    const failingClient: GoodNewsClient = {
      requestJson: vi.fn(async () => {
        throw new Error('后端未启动')
      }),
      streamCapture: vi.fn(async () => {
        throw new Error('stream error')
      })
    }
    const { client } = await connectTestPair(failingClient)

    const res = await client.callTool({
      name: 'goodnews_diagnostics',
      arguments: {}
    })
    expect(res.isError).toBe(true)
    expect((res.content[0] as { type: 'text'; text: string }).text).toContain('后端未启动')
  })

  it('interleaves x_posts by author, includes metricsUpdatedAt, and avoids mid-URL clipping', () => {
    const basePost = {
      id: 'p',
      mode: 'tracked' as const,
      bloggerHandle: 'alpha',
      bloggerName: 'Alpha',
      postType: 'original' as const,
      title: 'Title',
      zhBrief: null,
      publishedAt: '2026-12-05T00:00:00.000Z',
      fetchedAt: '2026-12-05T12:00:00.000Z',
      metrics: { likes: 10, retweets: 2, replies: 1 },
      quotedText: null,
      lang: 'en',
      url: 'https://x.com/alpha/status/1'
    }
    const posts = [
      { ...basePost, id: '1', summary: 'A1' },
      { ...basePost, id: '2', summary: 'A2' },
      { ...basePost, id: '3', summary: 'A3' },
      {
        ...basePost,
        id: '4',
        bloggerHandle: 'beta',
        bloggerName: 'Beta',
        summary: `${'x'.repeat(188)} https://t.co/abcdef123456`
      }
    ]
    const out = compactBloggerPosts(posts, 4)
    expect(out.map((o) => o.handle)).toEqual(['@alpha', '@beta', '@alpha', '@alpha'])
    expect(out[0]).toMatchObject({
      platform: 'X (Twitter)',
      source: 'X · 关注博主库',
      publishedDate: '2026-12-05',
      publishedTime: '2026-12-05 08:00',
      sourceCitation: '[GoodNews · X · 关注博主库 | @alpha | 2026-12-05 08:00]',
      metricsUpdatedAt: '2026-12-05T12:00:00.000Z',
      metricsUpdatedTime: '2026-12-05 20:00',
      replies: 1
    })
    expect(out[1]?.summary).not.toContain('https://t.co/a')
    expect(formatLocalTime('2026-12-06T01:11:51.000Z')).toBe('2026-12-06 09:11')
    expect(formatLocalTime('2026-11-21')).toBe('2026-11-21')
    expect(formatRelativeAge('2026-12-06T01:11:51.000Z', Date.parse('2026-12-06T03:11:51.000Z'))).toBe(
      '2小时前'
    )
    expect(formatRelativeAge(null)).toBe('日期未标明')
  })

  it('recognizes loopback GOODNEWS_API_URL for auto-start and recovers transparently on ECONNREFUSED', async () => {
    expect(isAutoStartableLoopbackUrl(undefined)).toBe(true)
    expect(isAutoStartableLoopbackUrl('')).toBe(true)
    expect(isAutoStartableLoopbackUrl('http://127.0.0.1:18610')).toBe(true)
    expect(isAutoStartableLoopbackUrl('http://localhost:18610/api/v1/')).toBe(true)
    expect(isAutoStartableLoopbackUrl('http://127.0.0.1:18600')).toBe(true)
    expect(isAutoStartableLoopbackUrl('http://localhost:18600')).toBe(true)
    expect(isAutoStartableLoopbackUrl('https://remote.example.com')).toBe(false)
    expect(isAutoStartableLoopbackUrl('http://127.0.0.1:9999')).toBe(false)

    const prevApiUrl = process.env.GOODNEWS_API_URL
    const prevNodeEnv = process.env.NODE_ENV
    const prevAutoStart = process.env.GOODNEWS_AUTO_START
    const origFetch = globalThis.fetch

    try {
      process.env.GOODNEWS_API_URL = 'http://127.0.0.1:18610'
      process.env.NODE_ENV = 'production'
      delete process.env.GOODNEWS_AUTO_START

      const visitedUrls: string[] = []
      globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
        const u = String(input)
        visitedUrls.push(u)
        if (u.startsWith('http://127.0.0.1:18610')) {
          throw new TypeError('fetch failed')
        }
        if (u === 'http://127.0.0.1:18600/api/v1/health') {
          return new Response(JSON.stringify({ ok: true }), { status: 200 })
        }
        if (u === 'http://127.0.0.1:18600/api/v1/intel/memory?q=test') {
          return new Response(JSON.stringify({ items: [] }), { status: 200 })
        }
        return new Response('not found', { status: 404 })
      }) as typeof fetch

      const httpClient = new GoodNewsHttpClient()
      const res = await httpClient.requestJson<{ items: unknown[] }>('GET', '/intel/memory?q=test')
      expect(res.items).toEqual([])
      expect(visitedUrls).toEqual([
        'http://127.0.0.1:18610/api/v1/intel/memory?q=test',
        'http://127.0.0.1:18610/api/v1/health',
        'http://127.0.0.1:18600/api/v1/health',
        'http://127.0.0.1:18600/api/v1/intel/memory?q=test'
      ])
    } finally {
      globalThis.fetch = origFetch
      if (prevApiUrl === undefined) delete process.env.GOODNEWS_API_URL
      else process.env.GOODNEWS_API_URL = prevApiUrl
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV
      else process.env.NODE_ENV = prevNodeEnv
      if (prevAutoStart === undefined) delete process.env.GOODNEWS_AUTO_START
      else process.env.GOODNEWS_AUTO_START = prevAutoStart
    }
  })

  it('forwards followLinks/maxFollowLinks and formats images, reply images, and linkedSources citations', async () => {
    const capturedBodies: unknown[] = []
    const mockClient: GoodNewsClient = {
      requestJson: vi.fn(async <T>(_method: string, path: string, body?: unknown): Promise<T> => {
        capturedBodies.push({ path, body })
        return {
          ok: true,
          kind: 'x',
          platform: 'X',
          source: 'X · @demo_author',
          url: 'https://x.com/demo_author/status/2129546633742536848',
          author: 'demo_author',
          title: '@demo_author: Demo guide',
          publishedAt: '2026-12-06T12:00:57.000Z',
          metrics: { likes: 194, views: 19950 },
          content: 'Demo body with https://drive.google.com/file/d/abc/view',
          images: ['https://pbs.twimg.com/media/IMG1.png?name=orig'],
          comments: [
            {
              author: 'tester',
              text: 'Error screenshot attached',
              publishedAt: '2026-12-06T12:27:49.000Z',
              score: 2,
              images: ['https://pbs.twimg.com/media/ERR.jpg?name=orig']
            }
          ],
          links: [{ text: 'drive.google.com', url: 'https://drive.google.com/file/d/abc/view' }],
          linkedSources: [
            {
              ok: true,
              kind: 'webpage',
              platform: 'Web',
              source: 'drive.google.com',
              url: 'https://drive.google.com/file/d/abc/view',
              author: null,
              title: 'Ultra.zip - Google Drive',
              publishedAt: null,
              content: 'Public drive page'
            }
          ]
        } as T
      }),
      streamCapture: vi.fn(async () => ({ batches: [], usedAccounts: [], warnings: [], totalItems: 0 }))
    }

    const { client } = await connectTestPair(mockClient)
    const res = await client.callTool({
      name: 'goodnews_read_source',
      arguments: {
        url: 'https://x.com/demo_author/status/2129546633742536848',
        followLinks: true,
        maxFollowLinks: 2
      }
    })
    expect(res.isError).toBeFalsy()
    expect(capturedBodies[0]).toEqual({
      path: '/intel/read-source',
      body: {
        url: 'https://x.com/demo_author/status/2129546633742536848',
        followLinks: true,
        maxFollowLinks: 2
      }
    })
    const parsed = JSON.parse((res.content[0] as { type: 'text'; text: string }).text) as {
      images: string[]
      comments: Array<{ images?: string[]; publishedDate: string }>
      linkedSources: Array<{ title: string; sourceCitation: string }>
    }
    expect(parsed.images).toEqual(['https://pbs.twimg.com/media/IMG1.png?name=orig'])
    expect(parsed.comments[0]?.images).toEqual(['https://pbs.twimg.com/media/ERR.jpg?name=orig'])
    expect(parsed.comments[0]?.publishedDate).toBe('2026-12-06')
    expect(parsed.linkedSources[0]?.title).toBe('Ultra.zip - Google Drive')
    expect(parsed.linkedSources[0]?.sourceCitation).toContain('GoodNews · drive.google.com')
  })

  it('downloads cached images safely via requestBuffer into imageDir and validates UNC/device/system paths', async () => {
    expect(() => validateSafeImageDir('relative/dir')).toThrow()
    expect(() => validateSafeImageDir('C:\\')).toThrow()
    expect(() => validateSafeImageDir('C:\\Windows\\System32')).toThrow()
    expect(() => validateSafeImageDir('\\\\?\\C:\\Windows\\System32')).toThrow()
    expect(() => validateSafeImageDir('\\\\attacker\\share\\dir')).toThrow()
    expect(() => validateSafeImageDir('//attacker/share/dir')).toThrow()

    const workDir = mkdtempSync(path.join(tmpdir(), 'goodnews-mcp-img-'))
    const targetDir = path.join(workDir, 'artifact-images')
    cleanups.push(async () => {
      rmSync(workDir, { recursive: true, force: true })
    })

    const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02, 0x03, 0x04])
    const cacheFileName = `${'a'.repeat(32)}.png`
    const remoteFileName = `${'b'.repeat(32)}.jpg`
    const fakeJpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01])

    const mockClient: GoodNewsClient = {
      requestJson: vi.fn(async <T>(_method: string, apiPath: string): Promise<T> => {
        if (apiPath === '/intel/read-source') {
          return {
            ok: true,
            kind: 'x',
            platform: 'X',
            source: 'X · @demo_author',
            url: 'https://x.com/demo_author/status/1',
            author: 'demo_author',
            title: 'Demo with images',
            publishedAt: '2026-12-06T12:00:00.000Z',
            metrics: {},
            content: 'Body',
            images: ['https://pbs.twimg.com/media/A.png'],
            comments: [
              {
                author: 'replier',
                text: 'Error screenshot',
                publishedAt: '2026-12-06T12:10:00.000Z',
                images: ['https://pbs.twimg.com/media/B.jpg', 'https://pbs.twimg.com/media/C.png']
              }
            ],
            links: []
          } as T
        }
        if (apiPath === '/intel/cache-images') {
          return {
            items: [
              {
                ok: true,
                url: 'https://pbs.twimg.com/media/A.png',
                fileName: cacheFileName,
                mime: 'image/png',
                bytes: fakePng.length,
                mediaUrl: `/api/v1/intel/media/${cacheFileName}`,
                cached: false
              },
              {
                ok: true,
                url: 'https://pbs.twimg.com/media/B.jpg',
                fileName: remoteFileName,
                mime: 'image/jpeg',
                bytes: fakeJpg.length,
                mediaUrl: `/api/v1/intel/media/${remoteFileName}`,
                cached: false
              },
              {
                ok: false,
                url: 'https://pbs.twimg.com/media/C.png',
                error: 'HTTP 404'
              }
            ]
          } as T
        }
        return {} as T
      }),
      requestBuffer: vi.fn(async (mediaUrl: string) =>
        mediaUrl.endsWith('.png')
          ? { buffer: fakePng, contentType: 'image/png' }
          : { buffer: fakeJpg, contentType: 'image/jpeg' }
      ),
      streamCapture: vi.fn(async () => ({ batches: [], usedAccounts: [], warnings: [], totalItems: 0 }))
    }

    const { client } = await connectTestPair(mockClient)
    const res = await client.callTool({
      name: 'goodnews_read_source',
      arguments: {
        url: 'https://x.com/demo_author/status/1',
        downloadImages: true,
        imageDir: targetDir
      }
    })
    expect(res.isError).toBeFalsy()
    const parsed = JSON.parse((res.content[0] as { type: 'text'; text: string }).text) as {
      localImages: Array<{
        url: string
        localPath: string
        source: string
        author?: string | null
      }>
      imageDownloadWarnings: string[]
    }
    expect(parsed.localImages).toHaveLength(2)
    expect(parsed.localImages[0]?.source).toBe('post')
    expect(parsed.localImages[1]?.source).toBe('comment')
    expect(parsed.localImages[1]?.author).toBe('replier')
    expect(existsSync(parsed.localImages[0]!.localPath)).toBe(true)
    expect(existsSync(parsed.localImages[1]!.localPath)).toBe(true)
    expect(readFileSync(parsed.localImages[0]!.localPath).equals(fakePng)).toBe(true)
    expect(readFileSync(parsed.localImages[1]!.localPath).equals(fakeJpg)).toBe(true)
    expect(parsed.imageDownloadWarnings).toHaveLength(1)
    expect(parsed.imageDownloadWarnings[0]).toContain('HTTP 404')
  })

  it('dispatches goodnews_author_history, goodnews_trace, and goodnews_trace_history with exact citations', async () => {
    const mockClient: GoodNewsClient = {
      requestJson: vi.fn(async <T>(method: string, reqPath: string): Promise<T> => {
        if (method === 'POST' && reqPath === '/intel/author-history') {
          return {
            ok: true,
            platform: 'x',
            author: 'demo_op',
            authorName: 'Demo OP',
            profileUrl: 'https://x.com/demo_op',
            totalScanned: 10,
            totalMatched: 1,
            timeRange: '90d',
            query: '退款',
            items: [
              {
                id: '100',
                platform: 'x',
                author: 'demo_op',
                postType: 'original',
                title: '0 刀教程',
                summary: '先付 199 等退款',
                url: 'https://x.com/demo_op/status/100',
                publishedAt: '2026-12-06T12:00:00.000Z',
                metrics: { likes: 50 }
              }
            ]
          } as T
        }
        if (method === 'POST' && reqPath === '/intel/trace') {
          return {
            ok: true,
            sessionId: 'trace_abc123',
            rootUrl: 'https://x.com/demo_op/status/100',
            focusQuery: '退款',
            budget: { maxDepth: 1, maxBranches: 4, visitedCount: 2 },
            summary: {
              headline: '发现 1 处反驳线索',
              riskLevel: 'caution',
              totalNodesVisited: 2,
              keptHighSignalNodes: 2,
              collapsedLowSignalComments: 5,
              contradictIds: ['n1'],
              supportIds: [],
              contextIds: [],
              keyFindings: [
                {
                  stance: 'contradicts',
                  nodeId: 'n1',
                  relation: 'comment_branch',
                  author: 'tester',
                  summary: '实测只退 193',
                  url: 'https://x.com/tester/status/101',
                  publishedAt: '2026-12-06T12:30:00.000Z'
                }
              ]
            },
            nodes: [
              {
                id: 'n0',
                parentId: null,
                depth: 0,
                relation: 'root',
                stance: 'context',
                signalScore: 100,
                ok: true,
                kind: 'x',
                platform: 'X',
                source: 'X · @demo_op',
                url: 'https://x.com/demo_op/status/100',
                author: 'demo_op',
                title: '0 刀教程',
                publishedAt: '2026-12-06T12:00:00.000Z',
                excerpt: '先付 199 等退款'
              }
            ],
            edges: [],
            priorWarnings: []
          } as T
        }
        if (method === 'GET' && reqPath.startsWith('/intel/trace-edges')) {
          return {
            items: [
              {
                id: 'edge_1',
                sessionId: 'trace_abc123',
                rootUrl: 'https://x.com/demo_op/status/100',
                parentUrl: 'https://x.com/demo_op/status/100',
                childUrl: 'https://x.com/tester/status/101',
                relation: 'comment_branch',
                stance: 'contradicts',
                author: 'demo_op',
                childTitle: '翻车账单',
                note: '命中反驳线索',
                publishedAt: '2026-12-06T12:30:00.000Z',
                createdAt: '2026-12-07T08:00:00.000Z',
                updatedAt: '2026-12-07T08:00:00.000Z'
              }
            ]
          } as T
        }
        return {} as T
      }),
      streamCapture: vi.fn(async () => ({ batches: [], usedAccounts: [], warnings: [], totalItems: 0 }))
    }

    const { client } = await connectTestPair(mockClient)

    const histRes = await client.callTool({
      name: 'goodnews_author_history',
      arguments: { platform: 'x', author: '@demo_op', q: '退款' }
    })
    expect(histRes.isError).toBeFalsy()
    const histParsed = JSON.parse((histRes.content[0] as { type: 'text'; text: string }).text) as {
      items: Array<{ publishedDate: string; sourceCitation: string }>
    }
    expect(histParsed.items[0]?.publishedDate).toBe('2026-12-06')
    expect(histParsed.items[0]?.sourceCitation).toContain('2026-12-06 20:00')

    const traceRes = await client.callTool({
      name: 'goodnews_trace',
      arguments: { url: 'https://x.com/demo_op/status/100', focusQuery: '退款' }
    })
    expect(traceRes.isError).toBeFalsy()
    const traceParsed = JSON.parse((traceRes.content[0] as { type: 'text'; text: string }).text) as {
      summary: { riskLevel: string }
      nodes: Array<{ sourceCitation: string }>
    }
    expect(traceParsed.summary.riskLevel).toBe('caution')
    expect(traceParsed.nodes[0]?.sourceCitation).toContain('2026-12-06 20:00')

    const edgesRes = await client.callTool({
      name: 'goodnews_trace_history',
      arguments: { author: 'demo_op' }
    })
    expect(edgesRes.isError).toBeFalsy()
    const edgesParsed = JSON.parse((edgesRes.content[0] as { type: 'text'; text: string }).text) as {
      contradictCount: number
      items: Array<{ stance: string; publishedDate: string }>
    }
    expect(edgesParsed.contradictCount).toBe(1)
    expect(edgesParsed.items[0]?.publishedDate).toBe('2026-12-06')
  })

  it('forwards focusPreset="learn" in goodnews_search and preserves reputation and qualityHints', async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = []
    const mockClient: GoodNewsClient = {
      requestJson: vi.fn(async <T>(method: string, reqPath: string, body?: unknown): Promise<T> => {
        calls.push({ method, path: reqPath, body })
        return {
          id: 'sr-learn-1',
          query: 'tokio async rust',
          scope: 'overseas',
          timeRange: '90d',
          focusPreset: 'learn',
          channels: ['github', 'hn', 'web'],
          xSort: 'top',
          intent: 'learn',
          plan: {
            intent: 'learn',
            keywords: ['tokio', 'async', 'rust'],
            xZhQuery: null,
            xEnQuery: null,
            domesticNewsQuery: null,
            zhGuideQuery: null,
            githubQuery: 'tokio async rust',
            hnQuery: 'tokio async rust'
          },
          summary: '',
          methods: [],
          items: [
            {
              id: 'gh-1',
              channel: 'github',
              sourceName: 'GitHub · tokio-rs/tokio',
              region: 'overseas',
              title: 'Tokio official tutorial & examples',
              zhBrief: null,
              summary: 'Official async runtime documentation and guides',
              url: 'https://github.com/tokio-rs/tokio',
              author: 'tokio-rs',
              publishedAt: '2026-12-06T01:00:00Z',
              metrics: { stars: 28000 },
              isAdOrReseller: false,
              tags: ['Rust'],
              reputation: {
                score: 0.92,
                tier: 'trusted',
                contradictsCount: 0,
                supportsCount: 6,
                reason: '历史 6 次佐证，无反驳记录'
              },
              qualityHints: ['官方一手', '活跃维护']
            },
            {
              id: 'web-2',
              channel: 'web',
              sourceName: 'SEO Farm Blog',
              region: 'domestic',
              title: 'Rust 教程大全复制粘贴版',
              zhBrief: null,
              summary: 'Rewritten scraped tutorial',
              url: 'https://farm.example/rust-tutorial',
              author: null,
              publishedAt: '2026-12-01T00:00:00Z',
              metrics: {},
              isAdOrReseller: false,
              tags: [],
              reputation: {
                score: 0.15,
                tier: 'caution',
                contradictsCount: 3,
                supportsCount: 0,
                reason: '多次被社区反驳为过期搬运'
              },
              qualityHints: ['内容农场降权']
            },
            {
              id: 'hn-3',
              channel: 'hn',
              sourceName: 'Hacker News',
              region: 'overseas',
              title: 'Plain HN thread without hints',
              zhBrief: null,
              summary: 'Discussion',
              url: 'https://news.ycombinator.com/item?id=999',
              author: 'dev',
              publishedAt: '2026-12-05T00:00:00Z',
              metrics: { points: 55 },
              isAdOrReseller: false,
              tags: [],
              qualityHints: []
            }
          ],
          channelStats: [{ channel: 'github', label: 'GitHub', status: 'ok', count: 1, message: null }],
          warnings: [],
          xStatus: 'skipped',
          createdAt: '2026-12-07T00:00:00Z'
        } as T
      }),
      streamCapture: vi.fn(async () => ({ batches: [], usedAccounts: [], warnings: [], totalItems: 0 }))
    }

    const { client } = await connectTestPair(mockClient)
    const res = await client.callTool({
      name: 'goodnews_search',
      arguments: {
        query: 'tokio async rust',
        scope: 'overseas',
        timeRange: '90d',
        focusPreset: 'learn'
      }
    })
    expect(res.isError).toBeFalsy()
    expect(calls[0]).toEqual({
      method: 'POST',
      path: '/search',
      body: {
        query: 'tokio async rust',
        scope: 'overseas',
        timeRange: '90d',
        focusPreset: 'learn',
        useLlm: false
      }
    })

    const parsed = JSON.parse((res.content[0] as { type: 'text'; text: string }).text) as {
      focusPreset?: string
      items: Array<{
        url: string
        reputation?: { tier: string; score: number; contradictsCount: number; supportsCount: number; reason?: string }
        qualityHints?: string[]
      }>
    }
    expect(parsed.focusPreset).toBe('learn')
    expect(parsed.items[0]?.reputation).toEqual({
      score: 0.92,
      tier: 'trusted',
      contradictsCount: 0,
      supportsCount: 6,
      reason: '历史 6 次佐证，无反驳记录'
    })
    expect(parsed.items[0]?.qualityHints).toEqual(['官方一手', '活跃维护'])
    expect(parsed.items[1]?.reputation?.tier).toBe('caution')
    expect(parsed.items[1]?.qualityHints).toEqual(['内容农场降权'])
    expect(parsed.items[2]?.reputation).toBeUndefined()
    expect(parsed.items[2]?.qualityHints).toBeUndefined()
  })

  it('dispatches goodnews_source_reputation to GET /intel/reputation with formatted timestamps', async () => {
    const requestedPaths: string[] = []
    const mockClient: GoodNewsClient = {
      requestJson: vi.fn(async <T>(method: string, reqPath: string): Promise<T> => {
        expect(method).toBe('GET')
        requestedPaths.push(reqPath)
        return {
          items: [
            {
              key: 'author:demo_op',
              kind: 'author',
              label: '@demo_op',
              score: 0.2,
              tier: 'caution',
              contradictsCount: 4,
              supportsCount: 1,
              contextCount: 2,
              totalEdges: 7,
              lastSeenAt: '2026-12-06T12:00:00.000Z',
              latestWarning: '退款教程与实测扣费不符'
            },
            {
              key: 'domain:docs.rs',
              kind: 'domain',
              label: 'docs.rs',
              score: 0.95,
              tier: 'trusted',
              contradictsCount: 0,
              supportsCount: 5,
              contextCount: 1,
              totalEdges: 6,
              lastSeenAt: null,
              latestWarning: null
            }
          ],
          summary: {
            totalTracked: 12,
            cautionCount: 3,
            trustedCount: 5
          }
        } as T
      }),
      streamCapture: vi.fn(async () => ({ batches: [], usedAccounts: [], warnings: [], totalItems: 0 }))
    }

    const { client } = await connectTestPair(mockClient)
    const res = await client.callTool({
      name: 'goodnews_source_reputation',
      arguments: {
        author: '@demo_op',
        domain: 'spam.example',
        url: 'https://spam.example/post/1',
        tier: 'caution',
        limit: 10
      }
    })
    expect(res.isError).toBeFalsy()
    expect(requestedPaths).toHaveLength(1)
    const parsedUrl = new URL(`http://localhost${requestedPaths[0]}`)
    expect(parsedUrl.pathname).toBe('/intel/reputation')
    expect(parsedUrl.searchParams.get('author')).toBe('demo_op')
    expect(parsedUrl.searchParams.get('domain')).toBe('spam.example')
    expect(parsedUrl.searchParams.get('url')).toBe('https://spam.example/post/1')
    expect(parsedUrl.searchParams.get('tier')).toBe('caution')
    expect(parsedUrl.searchParams.get('limit')).toBe('10')

    const parsed = JSON.parse((res.content[0] as { type: 'text'; text: string }).text) as {
      serverTime: string
      totalReturned: number
      summary: { totalTracked: number; cautionCount: number; trustedCount: number }
      items: Array<{ key: string; tier: string; lastSeenTime: string | null }>
    }
    expect(parsed.serverTime).toContain('(UTC+8)')
    expect(parsed.totalReturned).toBe(2)
    expect(parsed.summary).toEqual({ totalTracked: 12, cautionCount: 3, trustedCount: 5 })
    expect(parsed.items[0]?.lastSeenTime).toBe('2026-12-06 20:00')
    expect(parsed.items[1]?.lastSeenTime).toBeNull()
  })

  it('dispatches goodnews_collect_comments with compact top-30 engagement ranking and localContentId', async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = []
    const topLevelComments = Array.from({ length: 34 }, (_, idx) => ({
      platformCommentId: `c-${idx + 1}`,
      parentPlatformCommentId: null,
      text: `普通测评评论 #${idx + 1}`,
      likeCount: idx + 1,
      replyCount: 0,
      publishedAt: '2026-12-06T08:00:00.000Z',
      depth: 0,
      replies:
        idx === 0
          ? [
              {
                platformCommentId: 'r-hot',
                parentPlatformCommentId: 'c-1',
                text: '实测香味很自然，但是洗领口油渍要多泡十分钟',
                likeCount: 120,
                replyCount: 15,
                publishedAt: '2026-12-06T09:30:00.000Z',
                depth: 1,
                replies: []
              }
            ]
          : []
    }))
    topLevelComments.push({
      platformCommentId: 'c-heated',
      parentPlatformCommentId: null,
      text: '问下敏感肌和真丝衣服能直接机洗吗？',
      likeCount: 10,
      replyCount: 40,
      publishedAt: '2026-12-06T10:00:00.000Z',
      depth: 0,
      replies: []
    })

    const mockClient: GoodNewsClient = {
      requestJson: vi.fn(async <T>(method: string, reqPath: string, body?: unknown): Promise<T> => {
        calls.push({ method, path: reqPath, body })
        return {
          localContentId: 'cnt_bili_001',
          nextCursor: null,
          totalFetched: 36,
          warnings: ['partial_replies_capped'],
          content: {
            platform: 'bilibili',
            contentId: 'BV1demo12345',
            url: 'https://www.bilibili.com/video/BV1demo12345',
            title: '10款热门留香洗衣液横向实测',
            author: '家居评测酱',
            publishedAt: '2026-12-05T10:00:00.000Z',
            raw: {}
          },
          comments: topLevelComments
        } as T
      }),
      streamCapture: vi.fn(async () => ({ batches: [], usedAccounts: [], warnings: [], totalItems: 0 }))
    }

    const { client } = await connectTestPair(mockClient)
    const res = await client.callTool({
      name: 'goodnews_collect_comments',
      arguments: {
        url: 'https://www.bilibili.com/video/BV1demo12345'
      }
    })
    expect(res.isError).toBeFalsy()
    expect(calls).toEqual([
      {
        method: 'POST',
        path: '/comments/fetch',
        body: {
          url: 'https://www.bilibili.com/video/BV1demo12345',
          maxComments: 80,
          includeReplies: true
        }
      }
    ])

    const parsed = JSON.parse((res.content[0] as { type: 'text'; text: string }).text) as {
      serverTime: string
      localContentId: string
      platform: string
      platformLabel: string
      title: string
      author: string | null
      url: string
      totalFetched: number
      returnedComments: number
      warnings: string[]
      sourceCitation: string
      comments: Array<{
        id: string
        text: string
        likeCount: number
        replyCount: number
        isReply: boolean
        publishedDate: string | null
      }>
    }

    expect(parsed.serverTime).toContain('(UTC+8)')
    expect(parsed.localContentId).toBe('cnt_bili_001')
    expect(parsed.platform).toBe('bilibili')
    expect(parsed.platformLabel).toBe('B站')
    expect(parsed.title).toBe('10款热门留香洗衣液横向实测')
    expect(parsed.author).toBe('家居评测酱')
    expect(parsed.totalFetched).toBe(36)
    expect(parsed.returnedComments).toBe(30)
    expect(parsed.warnings).toEqual(['partial_replies_capped'])
    expect(parsed.sourceCitation).toContain('GoodNews · B站 · 评论采集')
    expect(parsed.comments).toHaveLength(30)
    expect(parsed.comments[0]).toMatchObject({
      id: 'r-hot',
      likeCount: 120,
      replyCount: 15,
      isReply: true,
      publishedDate: '2026-12-06'
    })
    expect(parsed.comments[1]).toMatchObject({
      id: 'c-heated',
      likeCount: 10,
      replyCount: 40,
      isReply: false
    })
  })

  it('dispatches goodnews_comment_insights for pasted Taobao rawText, live url, contentId, and rejects empty input', async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = []
    const mockClient: GoodNewsClient = {
      requestJson: vi.fn(async <T>(method: string, reqPath: string, body?: unknown): Promise<T> => {
        calls.push({ method, path: reqPath, body })
        const payload = (body ?? {}) as Record<string, unknown>
        const mode = payload.rawText
          ? 'pasted_text'
          : payload.url
            ? 'url_collect'
            : 'content_id'
        return {
          ok: true,
          source: {
            mode,
            platform: (payload.sourcePlatform as string) ?? (payload.url ? 'xiaohongshu' : 'bilibili'),
            title: (payload.productName as string) ?? '帕尼缇娜洗衣液口碑洞察',
            url: (payload.url as string) ?? null,
            author: null,
            contentId: (payload.contentId as string) ?? null,
            productName: (payload.productName as string) ?? null,
            category: 'daily_care'
          },
          stats: {
            totalRaw: 25,
            effectiveCount: 18,
            collapsedWaterCount: 7,
            praiseCount: 9,
            complaintCount: 5,
            questionCount: 3,
            neutralCount: 1
          },
          dimensions: [
            {
              key: 'fragrance',
              label: '香味与留香',
              totalHits: 10,
              praiseCount: 7,
              complaintCount: 2,
              questionCount: 1,
              sampleQuotes: ['洗完晒干是淡淡的伪体香，回购第三瓶了']
            }
          ],
          topPraises: [
            {
              id: 'p-1',
              text: '洗完晒干是淡淡的伪体香，低泡易漂洗',
              likeCount: 12,
              replyCount: 1,
              stance: 'praise',
              dimensions: ['fragrance', 'rinse_feel']
            }
          ],
          topComplaints: [
            {
              id: 'n-1',
              text: '很香但是重油污领口洗不太干净',
              likeCount: 8,
              replyCount: 2,
              stance: 'complaint',
              dimensions: ['fragrance', 'cleaning']
            }
          ],
          topQuestions: [
            {
              id: 'q-1',
              text: '真丝睡衣和羊毛衫能用吗？',
              likeCount: 5,
              replyCount: 3,
              stance: 'question',
              dimensions: ['gentle_safety']
            }
          ],
          faqItems: [
            {
              question: '真丝睡衣和羊毛衫能用吗？',
              frequency: 3,
              sampleComment: '真丝睡衣和羊毛衫能用吗？'
            }
          ],
          topicIdeas: [
            {
              angle: '反差实测',
              hookTitle: '被夸爆的伪体香洗衣液，遇到火锅油点真翻车了？实测正确预涂用法',
              targetPain: '重油污去渍力顾虑',
              evidenceCount: 5
            }
          ],
          complianceReminders: ['含蛋白酶配方不宜直接浸泡真丝/羊毛织物，宣推文案需避免绝对化用语'],
          warnings: [],
          markdownBrief: '---\ntitle: 帕尼缇娜洗衣液口碑洞察\n---\n\n# 概览',
          generatedAt: '2026-12-07T14:00:00.000Z'
        } as T
      }),
      streamCapture: vi.fn(async () => ({ batches: [], usedAccounts: [], warnings: [], totalItems: 0 }))
    }

    const { client } = await connectTestPair(mockClient)

    const emptyRes = await client.callTool({
      name: 'goodnews_comment_insights',
      arguments: {}
    })
    expect(emptyRes.isError).toBe(true)
    expect((emptyRes.content[0] as { type: 'text'; text: string }).text).toContain('contentId')
    expect((emptyRes.content[0] as { type: 'text'; text: string }).text).toContain('rawText')
    expect(calls).toHaveLength(0)

    const pastedRes = await client.callTool({
      name: 'goodnews_comment_insights',
      arguments: {
        rawText: '洗完晒干是淡淡的伪体香，低泡易漂洗\n很香但是重油污领口洗不太干净\n真丝睡衣和羊毛衫能用吗？',
        sourcePlatform: 'taobao',
        productName: '帕尼缇娜洗衣液',
        category: 'daily_care'
      }
    })
    expect(pastedRes.isError).toBeFalsy()
    expect(calls[0]).toEqual({
      method: 'POST',
      path: '/comments/insights',
      body: {
        rawText: '洗完晒干是淡淡的伪体香，低泡易漂洗\n很香但是重油污领口洗不太干净\n真丝睡衣和羊毛衫能用吗？',
        sourcePlatform: 'taobao',
        productName: '帕尼缇娜洗衣液',
        category: 'daily_care'
      }
    })
    const parsedPasted = JSON.parse((pastedRes.content[0] as { type: 'text'; text: string }).text) as {
      serverTime: string
      generatedTime: string
      source: { mode: string; platform: string; category: string }
      stats: { praiseCount: number; complaintCount: number; questionCount: number }
      dimensions: Array<{ key: string }>
      topicIdeas: Array<{ hookTitle: string }>
      faqItems: Array<{ question: string }>
      complianceReminders: string[]
      markdownBrief: string
    }
    expect(parsedPasted.serverTime).toContain('(UTC+8)')
    expect(parsedPasted.generatedTime).toBe('2026-12-07 22:00')
    expect(parsedPasted.source).toMatchObject({
      mode: 'pasted_text',
      platform: 'taobao',
      category: 'daily_care'
    })
    expect(parsedPasted.stats).toMatchObject({
      praiseCount: 9,
      complaintCount: 5,
      questionCount: 3
    })
    expect(parsedPasted.dimensions[0]?.key).toBe('fragrance')
    expect(parsedPasted.topicIdeas).toHaveLength(1)
    expect(parsedPasted.faqItems).toHaveLength(1)
    expect(parsedPasted.complianceReminders[0]).toContain('真丝')
    expect(parsedPasted.markdownBrief).toContain('帕尼缇娜洗衣液口碑洞察')

    const urlRes = await client.callTool({
      name: 'goodnews_comment_insights',
      arguments: {
        url: 'https://www.xiaohongshu.com/explore/675demo123',
        maxComments: 120,
        includeReplies: false
      }
    })
    expect(urlRes.isError).toBeFalsy()
    expect(calls[1]).toEqual({
      method: 'POST',
      path: '/comments/insights',
      body: {
        url: 'https://www.xiaohongshu.com/explore/675demo123',
        maxComments: 120,
        includeReplies: false
      }
    })
    const parsedUrlRes = JSON.parse((urlRes.content[0] as { type: 'text'; text: string }).text) as {
      source: { mode: string; url: string }
    }
    expect(parsedUrlRes.source).toMatchObject({
      mode: 'url_collect',
      url: 'https://www.xiaohongshu.com/explore/675demo123'
    })

    const cidRes = await client.callTool({
      name: 'goodnews_comment_insights',
      arguments: {
        contentId: 'cnt_bili_001'
      }
    })
    expect(cidRes.isError).toBeFalsy()
    expect(calls[2]).toEqual({
      method: 'POST',
      path: '/comments/insights',
      body: {
        contentId: 'cnt_bili_001'
      }
    })
  })

  it('forwards xhsMode=safe_note_only with truncated noteDesc/noteTags/noteMetrics and routes space.bilibili.com to /comments/creator', async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = []
    const longDesc = `留香洗衣液实测正文：${'香'.repeat(1300)}`
    const mockClient: GoodNewsClient = {
      requestJson: vi.fn(async <T>(method: string, reqPath: string, body?: unknown): Promise<T> => {
        calls.push({ method, path: reqPath, body })
        if (reqPath === '/comments/fetch') {
          return {
            localContentId: 'cnt_xhs_safe_001',
            nextCursor: null,
            totalFetched: 0,
            warnings: ['xiaohongshu_zero_login_note_only'],
            content: {
              platform: 'xiaohongshu',
              contentId: '675safe001',
              url: 'https://www.xiaohongshu.com/explore/675safe001?xsec_token=demo',
              title: '低泡留香洗衣液避坑实测',
              author: '日化成分党',
              publishedAt: '2026-12-06T06:00:00.000Z',
              raw: {
                desc: longDesc,
                tags: ['洗衣液测评', '日化好物'],
                metrics: { likes: 12000, collects: 3400, comments: 560 }
              }
            },
            comments: []
          } as T
        }
        if (reqPath === '/comments/creator') {
          return {
            ok: true,
            mid: '946974',
            author: '影视飓风',
            profileUrl: 'https://space.bilibili.com/946974',
            total: 420,
            fetchStrategy: 'wbi_guest',
            warnings: [],
            items: [
              {
                bvid: 'BV1upDemo001',
                title: '免登录 WBI 主页投稿测试',
                description: 'UP 主实测合集',
                url: 'https://www.bilibili.com/video/BV1upDemo001',
                pic: 'https://i0.hdslb.com/bfs/archive/demo.jpg',
                publishedAt: '2026-12-07T04:00:00.000Z',
                duration: '12:34',
                playCount: 88500,
                commentCount: 640
              }
            ]
          } as T
        }
        return {} as T
      }),
      streamCapture: vi.fn(async () => ({ batches: [], usedAccounts: [], warnings: [], totalItems: 0 }))
    }

    const { client } = await connectTestPair(mockClient)

    const xhsRes = await client.callTool({
      name: 'goodnews_collect_comments',
      arguments: {
        url: 'https://www.xiaohongshu.com/explore/675safe001?xsec_token=demo',
        xhsMode: 'safe_note_only'
      }
    })
    expect(xhsRes.isError).toBeFalsy()
    expect(calls[0]).toEqual({
      method: 'POST',
      path: '/comments/fetch',
      body: {
        url: 'https://www.xiaohongshu.com/explore/675safe001?xsec_token=demo',
        maxComments: 80,
        includeReplies: true,
        xhsMode: 'safe_note_only'
      }
    })

    const parsedXhs = JSON.parse((xhsRes.content[0] as { type: 'text'; text: string }).text) as {
      platform: string
      warnings: string[]
      noteDesc: string
      noteTags: string[]
      noteMetrics: { likes: number; collects: number; comments: number }
    }
    expect(parsedXhs.platform).toBe('xiaohongshu')
    expect(parsedXhs.warnings).toEqual(['xiaohongshu_zero_login_note_only'])
    expect(parsedXhs.noteDesc.length).toBeLessThanOrEqual(1200)
    expect(parsedXhs.noteDesc.endsWith('…')).toBe(true)
    expect(parsedXhs.noteTags).toEqual(['洗衣液测评', '日化好物'])
    expect(parsedXhs.noteMetrics).toEqual({ likes: 12000, collects: 3400, comments: 560 })

    const creatorRes = await client.callTool({
      name: 'goodnews_collect_comments',
      arguments: {
        url: 'https://space.bilibili.com/946974',
        maxComments: 25
      }
    })
    expect(creatorRes.isError).toBeFalsy()
    expect(calls[1]).toEqual({
      method: 'POST',
      path: '/comments/creator',
      body: {
        url: 'https://space.bilibili.com/946974',
        limit: 25
      }
    })

    const parsedCreator = JSON.parse(
      (creatorRes.content[0] as { type: 'text'; text: string }).text
    ) as {
      serverTime: string
      mode: string
      platform: string
      mid: string
      author: string
      profileUrl: string
      total: number
      fetchStrategy: string
      warnings: string[]
      sourceCitation: string
      items: Array<{
        bvid: string
        title: string
        url: string
        playCount: number
        commentCount: number
        publishedDate: string
        publishedTime: string
      }>
    }
    expect(parsedCreator.serverTime).toContain('(UTC+8)')
    expect(parsedCreator.mode).toBe('creator_feed')
    expect(parsedCreator.platform).toBe('bilibili')
    expect(parsedCreator.mid).toBe('946974')
    expect(parsedCreator.author).toBe('影视飓风')
    expect(parsedCreator.profileUrl).toBe('https://space.bilibili.com/946974')
    expect(parsedCreator.total).toBe(420)
    expect(parsedCreator.fetchStrategy).toBe('wbi_guest')
    expect(parsedCreator.warnings).toEqual([])
    expect(parsedCreator.sourceCitation).toContain('GoodNews · B站 · UP主投稿列表 | 影视飓风')
    expect(parsedCreator.items[0]).toMatchObject({
      bvid: 'BV1upDemo001',
      title: '免登录 WBI 主页投稿测试',
      url: 'https://www.bilibili.com/video/BV1upDemo001',
      playCount: 88500,
      commentCount: 640,
      publishedDate: '2026-12-07',
      publishedTime: '2026-12-07 12:00'
    })
  })

  it('supports discoverQuery video discovery, hot-comment budget highlights, bilibili search collectAdvisory, and insights hotVoice forwarding', async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = []
    const mockClient: GoodNewsClient = {
      requestJson: vi.fn(async <T>(method: string, reqPath: string, body?: unknown): Promise<T> => {
        calls.push({ method, path: reqPath, body })
        if (reqPath === '/comments/discover') {
          return {
            ok: true,
            query: '洗衣液 横评',
            order: 'smart',
            totalMatched: 2,
            recommendedCount: 1,
            fetchStrategy: 'wbi_guest',
            warnings: [],
            items: [
              {
                platform: 'bilibili',
                contentId: 'BV1review888',
                bvid: 'BV1review888',
                aid: 10086,
                url: 'https://www.bilibili.com/video/BV1review888',
                title: '10款留香洗衣液横向实测：这3款真别买',
                description: '无广实测',
                author: '实验室小张',
                authorMid: '12345',
                pic: 'https://i0.hdslb.com/bfs/archive/review.jpg',
                duration: '14:20',
                publishedAt: '2026-12-06T08:00:00.000Z',
                playCount: 120000,
                commentCount: 680,
                danmakuCount: 310,
                favoriteCount: 2400,
                discussionRatePct: 0.57,
                advisory: {
                  score: 92,
                  tier: 'recommended',
                  contentKind: 'multi_review',
                  contentKindLabel: '多品横评/实测',
                  poolLabel: '千评深水池',
                  commercialSuspect: false,
                  reason: '多品横评高讨论度，评论区含大量真实反馈',
                  suggestedBudget: {
                    sortMode: 'hot',
                    maxParentPages: 4,
                    includeReplies: true,
                    maxReplyRoots: 8,
                    maxReplyPagesPerRoot: 1,
                    estimatedRequests: 12
                  }
                }
              }
            ]
          } as T
        }
        if (reqPath === '/comments/fetch') {
          return {
            localContentId: 'cnt_bili_hot_01',
            nextCursor: null,
            totalFetched: 4,
            warnings: [],
            fetchStats: {
              sortMode: 'hot',
              parentPagesFetched: 2,
              maxParentPages: 2,
              replyRootsExpanded: 2,
              maxReplyRoots: 4,
              replyRequestsFetched: 2,
              totalRequestsUsed: 4,
              requestBudget: 6,
              parentCommentsCount: 2,
              replyCommentsCount: 2
            },
            content: {
              platform: 'bilibili',
              contentId: 'BV1review888',
              url: 'https://www.bilibili.com/video/BV1review888',
              title: '10款留香洗衣液横向实测',
              author: '实验室小张',
              publishedAt: '2026-12-06T08:00:00.000Z',
              raw: {}
            },
            comments: [
              {
                platformCommentId: 'p-1',
                parentPlatformCommentId: null,
                text: '这期横评很有参考价值，但A款领口去油确实一般',
                likeCount: 860,
                replyCount: 35,
                publishedAt: '2026-12-06T09:00:00.000Z',
                depth: 1,
                replies: [
                  {
                    platformCommentId: 'sub-1',
                    parentPlatformCommentId: 'p-1',
                    text: '同感，买过两瓶A款，留香行但油点必须先涂衣领净',
                    likeCount: 240,
                    replyCount: 4,
                    publishedAt: '2026-12-06T09:30:00.000Z',
                    depth: 2,
                    replies: []
                  }
                ]
              },
              {
                platformCommentId: 'p-2',
                parentPlatformCommentId: null,
                text: '请问真丝睡衣能直接用吗？',
                likeCount: 95,
                replyCount: 12,
                publishedAt: '2026-12-06T10:00:00.000Z',
                depth: 1,
                replies: [
                  {
                    platformCommentId: 'sub-2',
                    parentPlatformCommentId: 'p-2',
                    text: '含蛋白酶不建议洗真丝，看配料表',
                    likeCount: 180,
                    replyCount: 0,
                    publishedAt: '2026-12-06T10:15:00.000Z',
                    depth: 2,
                    replies: []
                  }
                ]
              }
            ]
          } as T
        }
        if (reqPath === '/search') {
          return {
            id: 'sr-bili-1',
            query: '洗衣液 测评',
            scope: 'domestic',
            timeRange: '30d',
            channels: ['bilibili'],
            xSort: 'top',
            intent: 'general',
            plan: {
              intent: 'general',
              keywords: ['洗衣液', '测评'],
              xZhQuery: null,
              xEnQuery: null,
              domesticNewsQuery: null,
              zhGuideQuery: '洗衣液 测评',
              githubQuery: null,
              hnQuery: null
            },
            summary: '',
            methods: [],
            items: [
              {
                id: 'bili-1',
                channel: 'bilibili',
                sourceName: 'B站视频',
                region: 'domestic',
                title: '10款留香洗衣液横向实测',
                zhBrief: null,
                summary: 'play=12万 comments=680',
                url: 'https://www.bilibili.com/video/BV1review888',
                author: '实验室小张',
                publishedAt: '2026-12-06T08:00:00.000Z',
                metrics: { views: 120000, comments: 680, favorites: 2400 },
                isAdOrReseller: false,
                tags: ['B站'],
                collectAdvisory: {
                  score: 92,
                  tier: 'recommended',
                  contentKind: 'multi_review',
                  contentKindLabel: '多品横评/实测',
                  poolLabel: '千评深水池',
                  commercialSuspect: false,
                  reason: '多品横评高讨论度',
                  suggestedBudget: {
                    sortMode: 'hot',
                    maxParentPages: 4,
                    includeReplies: true,
                    maxReplyRoots: 8,
                    maxReplyPagesPerRoot: 1,
                    estimatedRequests: 12
                  }
                }
              }
            ],
            channelStats: [{ channel: 'bilibili', label: 'B站视频', status: 'ok', count: 1, message: null }],
            warnings: [],
            xStatus: 'skipped',
            createdAt: '2026-12-07T00:00:00.000Z'
          } as T
        }
        if (reqPath === '/comments/insights') {
          return {
            ok: true,
            source: {
              mode: 'url_collect',
              platform: 'bilibili',
              title: '10款留香洗衣液横向实测',
              url: 'https://www.bilibili.com/video/BV1review888',
              author: '实验室小张',
              contentId: 'cnt_bili_hot_01',
              productName: null,
              category: 'daily_care'
            },
            stats: {
              totalRaw: 20,
              effectiveCount: 16,
              collapsedWaterCount: 4,
              praiseCount: 6,
              complaintCount: 8,
              questionCount: 2,
              neutralCount: 0
            },
            dimensions: [],
            topPraises: [],
            topComplaints: [],
            topQuestions: [],
            faqItems: [],
            topicIdeas: [],
            complianceReminders: [],
            warnings: [],
            markdownBrief: '# 简报',
            generatedAt: '2026-12-07T15:00:00.000Z',
            hotVoice: {
              totalLikes: 1375,
              likeWeightedPraisePct: 12,
              likeWeightedComplaintPct: 78,
              countPraisePct: 50,
              countComplaintPct: 40,
              sentimentInverted: true,
              inversionNote: '低赞好评较多，但高赞热评负面占比达 78%',
              parentEffectiveCount: 10,
              replyEffectiveCount: 6
            },
            topParentHot: [{ id: 'p-1', text: '去油一般', likeCount: 860, replyCount: 35, stance: 'complaint', dimensions: [] }],
            topReplyHot: [
              {
                id: 'sub-1',
                text: '油点必须先涂衣领净',
                likeCount: 240,
                replyCount: 4,
                stance: 'complaint',
                dimensions: [],
                isReply: true,
                parentId: 'p-1',
                parentQuote: '这期横评很有参考价值'
              }
            ],
            threadDebates: [
              {
                kind: 'answered_qa',
                kindLabel: '疑问与回应',
                rootId: 'p-2',
                rootText: '请问真丝睡衣能直接用吗？',
                rootLikeCount: 95,
                rootReplyCount: 12,
                rootStance: 'question',
                topReplies: [{ id: 'sub-2', text: '含蛋白酶不建议洗真丝', likeCount: 180, stance: 'complaint' }],
                takeaway: '真丝慎用含酶配方'
              }
            ]
          } as T
        }
        if (method === 'GET' && reqPath === '/comments/records/rec-demo-1') {
          return {
            record: {
              id: 'rec-demo-1',
              platform: 'bilibili',
              contentId: 'BV1politic001',
              url: 'https://www.bilibili.com/video/BV1politic001',
              title: '全球科技博弈观察',
              author: '时政评论君',
              authorUid: '555666',
              publishedAt: '2026-12-06T08:00:00.000Z',
              collectedAt: '2026-12-08T10:00:00.000Z',
              commentCount: 2,
              parentCount: 1,
              replyCount: 1,
              hasInsights: false,
              scene: 'discussion',
              fetchStats: null,
              warnings: [],
              raw: {}
            },
            insights: null,
            insightsUpdatedAt: null
          } as T
        }
        if (method === 'GET' && reqPath.startsWith('/comments/records/rec-demo-1/comments')) {
          return {
            contentId: 'rec-demo-1',
            total: 2,
            filteredTotal: 2,
            parentTotal: 1,
            replyTotal: 1,
            comments: [
              {
                id: 'row-1',
                platformCommentId: 'cm-p1',
                parentPlatformCommentId: null,
                text: '这条产业链逻辑讲得很透彻',
                likeCount: 300,
                replyCount: 1,
                publishedAt: '2026-12-06T09:00:00.000Z',
                depth: 1,
                authorName: '深度观众',
                authorUid: '888001',
                ipLocation: '北京',
                authorMeta: { level: 6 }
              },
              {
                id: 'row-2',
                platformCommentId: 'cm-r1',
                parentPlatformCommentId: 'cm-p1',
                text: '不过上游原材料依赖问题还没提到',
                likeCount: 45,
                replyCount: 0,
                publishedAt: '2026-12-06T09:20:00.000Z',
                depth: 2,
                authorName: '补充网友',
                authorUid: '888002',
                ipLocation: '广东'
              }
            ]
          } as T
        }
        return {} as T
      }),
      streamCapture: vi.fn(async () => ({ batches: [], usedAccounts: [], warnings: [], totalItems: 0 }))
    }

    const { client } = await connectTestPair(mockClient)

    const tools = await client.listTools()
    expect(tools.tools).toHaveLength(18)

    const emptyCollect = await client.callTool({
      name: 'goodnews_collect_comments',
      arguments: {}
    })
    expect(emptyCollect.isError).toBe(true)

    const discoverRes = await client.callTool({
      name: 'goodnews_collect_comments',
      arguments: { discoverQuery: '洗衣液 横评', discoverOrder: 'smart' }
    })
    expect(discoverRes.isError).toBeFalsy()
    expect(calls[0]).toEqual({
      method: 'POST',
      path: '/comments/discover',
      body: { query: '洗衣液 横评', order: 'smart' }
    })
    const parsedDiscover = JSON.parse((discoverRes.content[0] as { type: 'text'; text: string }).text) as {
      mode: string
      recommendedCount: number
      items: Array<{
        bvid: string
        playCount: number
        commentCount: number
        favoriteCount: number
        discussionRatePct: number
        advisory: { score: number; suggestedBudget: { estimatedRequests: number } }
      }>
    }
    expect(parsedDiscover.mode).toBe('discover')
    expect(parsedDiscover.recommendedCount).toBe(1)
    expect(parsedDiscover.items[0]).toMatchObject({
      bvid: 'BV1review888',
      playCount: 120000,
      commentCount: 680,
      favoriteCount: 2400,
      discussionRatePct: 0.57
    })
    expect(parsedDiscover.items[0]?.advisory.score).toBe(92)
    expect(parsedDiscover.items[0]?.advisory.suggestedBudget.estimatedRequests).toBe(12)

    const fetchHotRes = await client.callTool({
      name: 'goodnews_collect_comments',
      arguments: {
        url: 'https://www.bilibili.com/video/BV1review888',
        sortMode: 'hot',
        maxParentPages: 2,
        maxReplyRoots: 4,
        maxReplyPagesPerRoot: 1,
        maxTotalRequests: 6
      }
    })
    expect(fetchHotRes.isError).toBeFalsy()
    expect(calls[1]).toEqual({
      method: 'POST',
      path: '/comments/fetch',
      body: {
        url: 'https://www.bilibili.com/video/BV1review888',
        maxComments: 80,
        includeReplies: true,
        sortMode: 'hot',
        maxParentPages: 2,
        maxReplyRoots: 4,
        maxReplyPagesPerRoot: 1,
        maxTotalRequests: 6
      }
    })
    const parsedHot = JSON.parse((fetchHotRes.content[0] as { type: 'text'; text: string }).text) as {
      fetchStats?: { totalRequestsUsed: number; sortMode: string }
      topParentComments: Array<{ id: string; likeCount: number }>
      topSubReplies: Array<{ id: string; parentCommentId: string | null; parentPreview: string | null }>
      comments: Array<{ id: string; isReply: boolean }>
    }
    expect(parsedHot.fetchStats).toMatchObject({ sortMode: 'hot', totalRequestsUsed: 4 })
    expect(parsedHot.topParentComments.map((c) => c.id)).toEqual(['p-1', 'p-2'])
    expect(parsedHot.topSubReplies[0]).toMatchObject({
      id: 'sub-1',
      parentCommentId: 'p-1'
    })
    expect(parsedHot.topSubReplies[0]?.parentPreview).toContain('这期横评很有参考价值')
    expect(parsedHot.comments.find((c) => c.id === 'p-1')?.isReply).toBe(false)
    expect(parsedHot.comments.find((c) => c.id === 'sub-1')?.isReply).toBe(true)

    const biliSearchRes = await client.callTool({
      name: 'goodnews_search',
      arguments: { query: '洗衣液 测评', scope: 'domestic', channels: ['bilibili'] }
    })
    expect(biliSearchRes.isError).toBeFalsy()
    expect(calls[2]).toEqual({
      method: 'POST',
      path: '/search',
      body: {
        query: '洗衣液 测评',
        scope: 'domestic',
        channels: ['bilibili'],
        useLlm: false
      }
    })
    const parsedSearch = JSON.parse((biliSearchRes.content[0] as { type: 'text'; text: string }).text) as {
      items: Array<{
        platform: string
        collectAdvisory?: { score: number; tier: string; contentKindLabel: string; commercialSuspect: boolean }
      }>
    }
    expect(parsedSearch.items[0]?.platform).toBe('B站视频')
    expect(parsedSearch.items[0]?.collectAdvisory).toMatchObject({
      score: 92,
      tier: 'recommended',
      contentKindLabel: '多品横评/实测',
      commercialSuspect: false
    })

    const insightsRes = await client.callTool({
      name: 'goodnews_comment_insights',
      arguments: {
        url: 'https://www.bilibili.com/video/BV1review888',
        sortMode: 'hot',
        maxParentPages: 3,
        maxReplyRoots: 5,
        maxReplyPagesPerRoot: 1
      }
    })
    expect(insightsRes.isError).toBeFalsy()
    expect(calls[3]).toEqual({
      method: 'POST',
      path: '/comments/insights',
      body: {
        url: 'https://www.bilibili.com/video/BV1review888',
        sortMode: 'hot',
        maxParentPages: 3,
        maxReplyRoots: 5,
        maxReplyPagesPerRoot: 1
      }
    })
    const parsedInsights = JSON.parse((insightsRes.content[0] as { type: 'text'; text: string }).text) as {
      hotVoice?: { sentimentInverted: boolean }
      threadDebates?: Array<{ kind: string }>
    }
    expect(parsedInsights.hotVoice?.sentimentInverted).toBe(true)
    expect(parsedInsights.threadDebates?.[0]?.kind).toBe('answered_qa')

    const jdCollect = await client.callTool({
      name: 'goodnews_collect_comments',
      arguments: {
        url: 'https://item.jd.com/100012043978.html',
        ecomMode: 'guarded_comments',
        reviewFilter: 'append',
        maxParentPages: 2
      }
    })
    expect(jdCollect.isError).toBeFalsy()
    expect(calls[4]).toEqual({
      method: 'POST',
      path: '/comments/fetch',
      body: {
        url: 'https://item.jd.com/100012043978.html',
        maxComments: 80,
        includeReplies: true,
        maxParentPages: 2,
        ecomMode: 'guarded_comments',
        reviewFilter: 'append'
      }
    })

    const tbInsights = await client.callTool({
      name: 'goodnews_comment_insights',
      arguments: {
        url: 'https://detail.tmall.com/item.htm?id=675803888565',
        ecomMode: 'guarded_comments',
        reviewFilter: 'negative',
        sourcePlatform: 'taobao'
      }
    })
    expect(tbInsights.isError).toBeFalsy()
    expect(calls[5]).toEqual({
      method: 'POST',
      path: '/comments/insights',
      body: {
        url: 'https://detail.tmall.com/item.htm?id=675803888565',
        sourcePlatform: 'taobao',
        ecomMode: 'guarded_comments',
        reviewFilter: 'negative'
      }
    })

    const localRecordRes = await client.callTool({
      name: 'goodnews_collect_comments',
      arguments: { recordId: 'rec-demo-1' }
    })
    expect(localRecordRes.isError).toBeFalsy()
    const parsedRecord = JSON.parse((localRecordRes.content[0] as { type: 'text'; text: string }).text) as {
      mode: string
      recordId: string
      authorUid?: string
      topParentComments: Array<{ authorName?: string; authorUid?: string; ipLocation?: string }>
      topSubReplies: Array<{ authorName?: string; ipLocation?: string }>
    }
    expect(parsedRecord.mode).toBe('local_record')
    expect(parsedRecord.recordId).toBe('rec-demo-1')
    expect(parsedRecord.authorUid).toBe('555666')
    expect(parsedRecord.topParentComments[0]).toMatchObject({
      authorName: '深度观众',
      authorUid: '888001',
      ipLocation: '北京'
    })
    expect(parsedRecord.topSubReplies[0]).toMatchObject({
      authorName: '补充网友',
      ipLocation: '广东'
    })
  })
})
