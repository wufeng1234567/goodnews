import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { KeywordSearchItem, XBloggerView } from '@goodnews/contracts'
import { buildApp } from '../src/app.js'
import type { Env } from '../src/config/env.js'
import { openDatabase } from '../src/infra/db/connection.js'
import { runMigrations } from '../src/infra/db/migrate.js'
import { SettingsRepository } from '../src/infra/db/repositories/settings-repository.js'
import { SecretBox } from '../src/services/credentials/crypto.js'
import { PlatformCredentialService } from '../src/services/credentials/platform-credentials.js'
import { XAccountService } from '../src/services/credentials/x-accounts.js'
import { XAccountScheduler } from '../src/services/credentials/x-scheduler.js'
import {
  detectFxEmbedUserSuspended,
  detectSuspendedApiPayload,
  isSuspendedUrl,
  probeFxEmbedHandleSuspended
} from '../src/services/credentials/x-suspension.js'
import { inferExactDateFromTextOrUrl, runXSearchChannel } from '../src/services/search/channels.js'
import { decayGlobalHotScore } from '../src/services/hot/global-service.js'
import { buildRulePlan } from '../src/services/search/planner.js'
import {
  filterXItemsWithDiversityFallback,
  hasExplicitCommercialCue
} from '../src/services/search/service.js'
import {
  buildXFanoutQueries,
  runXChannelAccountFree
} from '../src/services/search/x-channel-fallback.js'
import { captureTrackedBloggersPublic } from '../src/services/x-bloggers/capture-public.js'
import { CURATED_X_BLOGGERS } from '../src/services/x-bloggers/presets.js'
import {
  parseBravePayload,
  parseSearxngPayload,
  parseSerperPayload,
  parseTavilyPayload,
  searchFreeIndex
} from '../src/services/x-public/free-index-search.js'
import {
  parseFxEmbedProfilePayload,
  parseXTweetUrl
} from '../src/services/x-public/fxembed.js'
import { XSearchApiConfigService } from '../src/services/x-public/search-api-config.js'

const tempDirs: string[] = []
const ORIGIN = 'http://127.0.0.1:18620'

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'goodnews-xpub-'))
  tempDirs.push(dir)
  return dir
}

function makeTestEnv(dir: string): Env {
  return {
    NODE_ENV: 'test',
    PORT: 3000,
    LOG_LEVEL: 'silent',
    DATA_DIR: dir,
    LLM_PROVIDER: 'openai-compatible',
    OPENAI_BASE_URL: '',
    OPENAI_API_KEY: '',
    OPENAI_MODEL: 'deepseek-flash'
  }
}

function buildMockCookie(tag: string): string {
  const authToken = ['mock', 'auth', tag, '1234567890'].join('_')
  const ct0 = ['mock', 'csrf', tag, '0987654321'].join('_')
  return `auth_token=${authToken}; ct0=${ct0}`
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('zero-cost X public mode, diversity fallback, and suspension check (Phase 90)', () => {
  it('parses X tweet URLs including /i/status paths and ignores non-tweet URLs', () => {
    expect(parseXTweetUrl('https://x.com/OpenAI/status/2128580034936087028?s=20')).toEqual({
      handle: 'OpenAI',
      tweetId: '2128580034936087028'
    })
    expect(parseXTweetUrl('https://twitter.com/i/status/1987654321098765432')).toEqual({
      handle: null,
      tweetId: '1987654321098765432'
    })
    expect(parseXTweetUrl('https://x.com/OpenAI')).toBeNull()
  })

  it('parses FxEmbed profile payload with retweet/reply filtering, quotes, and X Articles', () => {
    const payload = {
      code: 200,
      results: [
        {
          id: '2001',
          url: 'https://x.com/OpenAI/status/2001',
          text: 'Gemini student discount note',
          created_timestamp: 1796328000,
          likes: 120,
          reposts: 15,
          replies: 8,
          views: 5400,
          replying_to: null,
          lang: 'en',
          author: { screen_name: 'OpenAI', name: 'OpenAI' },
          quote: {
            text: 'Official terms apply',
            author: { screen_name: 'GoogleAI' }
          },
          article: {
            title: 'Long Guide',
            content: {
              blocks: [{ text: 'First paragraph.' }, { text: 'Second paragraph.' }]
            }
          }
        },
        {
          id: '2002',
          url: 'https://x.com/OtherUser/status/2002',
          text: 'Reposted insight',
          created_timestamp: 1796327000,
          reposted_by: { screen_name: 'OpenAI' },
          author: { screen_name: 'OtherUser', name: 'Other' },
          lang: 'en'
        },
        {
          id: '2003',
          url: 'https://x.com/OpenAI/status/2003',
          text: '@someone thanks!',
          created_timestamp: 1796326000,
          replying_to: 'someone',
          author: { screen_name: 'OpenAI', name: 'OpenAI' },
          lang: 'en'
        }
      ]
    }

    const defaultItems = parseFxEmbedProfilePayload(payload, 'OpenAI')
    expect(defaultItems).toHaveLength(1)
    expect(defaultItems[0]?.postType).toBe('quote')
    expect(defaultItems[0]?.summary).toContain('Long Guide')
    expect(defaultItems[0]?.quotedText).toBe('@GoogleAI: Official terms apply')
    expect(defaultItems[0]?.metrics.views).toBe(5400)

    const withAll = parseFxEmbedProfilePayload(payload, 'OpenAI', {
      includeRetweets: true,
      includeReplies: true
    })
    expect(withAll).toHaveLength(3)
    expect(withAll[1]?.postType).toBe('retweet')
    expect(withAll[1]?.bloggerHandle).toBe('OpenAI')
    expect(withAll[2]?.postType).toBe('reply')
  })

  it('persists zero-login X search config with encrypted free-index key & validation', async () => {
    const dir = makeTempDir()
    const db = openDatabase(':memory:')
    runMigrations(db)
    const repo = new SettingsRepository(db)
    const secretBox = new SecretBox(dir)
    const svc = new XSearchApiConfigService(repo, secretBox)

    try {
      expect(svc.getPublic()).toEqual({
        mode: 'zero_login',
        indexProvider: 'none',
        hasIndexApiKey: false,
        indexApiKeyMasked: null,
        searxngBaseUrl: 'http://127.0.0.1:8888',
        allowLocalCookieFallback: false,
        updatedAt: null
      })

      const runtimeSecret = ['test', 'serper', 'free', '998877'].join('_')
      const saved = svc.update({
        indexProvider: 'serper',
        indexApiKey: runtimeSecret,
        allowLocalCookieFallback: true
      })
      expect(saved.mode).toBe('zero_login')
      expect(saved.indexProvider).toBe('serper')
      expect(saved.hasIndexApiKey).toBe(true)
      expect(saved.indexApiKeyMasked).toContain('****')
      expect(saved.allowLocalCookieFallback).toBe(true)
      expect(svc.resolve().indexApiKey).toBe(runtimeSecret)

      svc.update({
        indexProvider: 'serper',
        indexApiKey: saved.indexApiKeyMasked ?? '',
        allowLocalCookieFallback: false
      })
      expect(svc.resolve().indexApiKey).toBe(runtimeSecret)
      expect(svc.resolve().allowLocalCookieFallback).toBe(false)

      const cleared = svc.update({ indexProvider: 'none', clearIndexApiKey: true })
      expect(cleared.hasIndexApiKey).toBe(false)
      expect(svc.resolve().indexApiKey).toBeNull()

      expect(() =>
        svc.update({ indexProvider: 'searxng', searxngBaseUrl: 'ftp://invalid-host' })
      ).toThrow(/http/i)

      const app = buildApp(makeTestEnv(dir), { db, secretBox })
      try {
        const resGet = await app.inject({ method: 'GET', url: '/api/v1/x-search-config' })
        expect(resGet.statusCode).toBe(200)
        expect(resGet.json()).toMatchObject({
          mode: 'zero_login',
          indexProvider: 'none',
          allowLocalCookieFallback: false
        })

        const resPut = await app.inject({
          method: 'PUT',
          url: '/api/v1/x-search-config',
          headers: { origin: ORIGIN },
          payload: { indexProvider: 'tavily', indexApiKey: runtimeSecret, allowLocalCookieFallback: false }
        })
        expect(resPut.statusCode).toBe(200)
        expect(resPut.json()).toMatchObject({
          mode: 'zero_login',
          indexProvider: 'tavily',
          hasIndexApiKey: true
        })
      } finally {
        await app.close()
      }
    } finally {
      db.close()
    }
  })

  it('parses Serper, Brave, Tavily, and SearXNG responses and dispatches requests cleanly', async () => {
    expect(
      parseSerperPayload({
        organic: [
          {
            title: 'Tweet 1',
            link: 'https://x.com/GeminiApp/status/1111111111',
            snippet: 'Student offer',
            date: '2 days ago'
          }
        ]
      })[0]
    ).toMatchObject({
      url: 'https://x.com/GeminiApp/status/1111111111',
      sourceName: 'Serper'
    })

    expect(
      parseBravePayload({
        web: {
          results: [
            {
              title: 'Tweet 2',
              url: 'https://x.com/user2/status/2222222222',
              description: 'Guide',
              page_age: '2026-12-04T10:00:00Z'
            }
          ]
        }
      })[0]
    ).toMatchObject({
      url: 'https://x.com/user2/status/2222222222',
      sourceName: 'Brave',
      publishedAt: '2026-12-04T10:00:00.000Z'
    })

    expect(
      parseTavilyPayload({
        results: [
          {
            title: 'Tweet 3',
            url: 'https://x.com/user3/status/3333333333',
            content: 'Summary',
            published_date: '2026-12-05T01:00:00Z'
          }
        ]
      })[0]
    ).toMatchObject({
      url: 'https://x.com/user3/status/3333333333',
      sourceName: 'Tavily'
    })

    expect(
      parseSearxngPayload({
        results: [
          {
            title: 'Tweet 4',
            url: 'https://x.com/user4/status/4444444444',
            content: 'Notes',
            publishedDate: '2026-12-05T02:00:00Z'
          }
        ]
      })[0]
    ).toMatchObject({
      url: 'https://x.com/user4/status/4444444444',
      sourceName: 'SearXNG'
    })

    const mockKey = ['mock', 'idx', 'tok', '1234'].join('_')
    const calls: Array<{ url: string; method?: string }> = []
    const hits = await searchFreeIndex({
      provider: 'serper',
      query: 'site:x.com/status Gemini student',
      apiKey: mockKey,
      timeRange: '7d',
      fetchFn: async (url, init) => {
        calls.push({ url, ...(init?.method ? { method: init.method } : {}) })
        return {
          ok: true,
          status: 200,
          json: async () => ({
            organic: [
              {
                title: 'Gemini Student Offer',
                link: 'https://x.com/GeminiApp/status/9999999999',
                snippet: '1 year free',
                date: '2026-12-04T00:00:00Z'
              }
            ]
          })
        }
      }
    })
    expect(calls[0]).toEqual({ url: 'https://google.serper.dev/search', method: 'POST' })
    expect(hits).toHaveLength(1)
  })

  it('captures tracked bloggers purely via FxEmbed without paid APIs and records per-handle errors', async () => {
    const nowIso = new Date().toISOString()
    const bloggers: XBloggerView[] = [
      {
        id: 'b-1',
        handle: 'OpenAI',
        displayName: 'OpenAI',
        xUserId: null,
        bio: null,
        followersCount: null,
        avatarUrl: null,
        groupName: '官方动态',
        sourceAccountId: null,
        enabled: true,
        pinned: true,
        lastFetchedAt: null,
        lastStatus: null,
        lastError: null,
        createdAt: nowIso,
        updatedAt: nowIso
      },
      {
        id: 'b-2',
        handle: 'BrokenUser',
        displayName: 'BrokenUser',
        xUserId: null,
        bio: null,
        followersCount: null,
        avatarUrl: null,
        groupName: 'AI',
        sourceAccountId: null,
        enabled: true,
        pinned: false,
        lastFetchedAt: null,
        lastStatus: null,
        lastError: null,
        createdAt: nowIso,
        updatedAt: nowIso
      },
      {
        id: 'b-3',
        handle: 'DisabledUser',
        displayName: 'DisabledUser',
        xUserId: null,
        bio: null,
        followersCount: null,
        avatarUrl: null,
        groupName: 'AI',
        sourceAccountId: null,
        enabled: false,
        pinned: false,
        lastFetchedAt: null,
        lastStatus: null,
        lastError: null,
        createdAt: nowIso,
        updatedAt: nowIso
      }
    ]

    const fetchMock = vi.fn(async (handle: string) => {
      if (handle === 'OpenAI') {
        return [
          {
            tweetId: '7001',
            bloggerHandle: 'OpenAI',
            bloggerName: 'OpenAI',
            postType: 'original' as const,
            title: 'New free tier announcement',
            summary: 'New free tier announcement details',
            url: 'https://x.com/OpenAI/status/7001',
            publishedAt: nowIso,
            metrics: { likes: 200 },
            quotedText: null,
            lang: 'en'
          }
        ]
      }
      throw new Error('FxEmbed 接口返回 HTTP 404')
    })

    const result = await captureTrackedBloggersPublic({
      bloggers,
      timeRange: '7d',
      fetchProfileTweets: fetchMock
    })

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(result.tweets).toHaveLength(1)
    expect(result.countsByHandle.get('openai')).toBe(1)
    expect(result.errorsByHandle.get('brokenuser')).toContain('HTTP 404')
    expect(result.usedAccounts).toEqual(['FxEmbed(免登录)'])
  })

  it('caps single-author dominance, triggers site:x.com fallback when <2 authors, and preserves 24h web supplements', async () => {
    const dir = makeTempDir()
    const db = openDatabase(':memory:')
    runMigrations(db)
    const secretBox = new SecretBox(dir)
    const creds = new PlatformCredentialService(db, secretBox)
    const xSearchApi = new XSearchApiConfigService(new SettingsRepository(db), secretBox)
    const nowMs = Date.now()
    const now = new Date(nowMs).toISOString()

    const insertPost = db.prepare(
      `INSERT INTO x_blogger_posts (
         id, tweet_id, mode, source_account_id, blogger_handle, blogger_name,
         post_type, title, summary, zh_brief, url, url_hash,
         published_at, fetched_at, metrics_json, quoted_text, lang
       ) VALUES (?, ?, 'tracked', NULL, ?, ?, 'original', ?, ?, NULL, ?, ?, ?, ?, ?, NULL, 'zh')`
    )
    for (let i = 1; i <= 4; i += 1) {
      insertPost.run(
        `bp-single-${i}`,
        `990${i}`,
        'singleauthor',
        'Single Author',
        `Gemini student free method #${i}`,
        `Google AI Pro student verification guide part ${i}`,
        `https://x.com/singleauthor/status/990${i}`,
        `hash990${i}`,
        now,
        now,
        `{"likes":${40 + i},"retweets":5}`
      )
    }
    insertPost.run(
      'bp-offtopic-google',
      '9910',
      'GoogleDeepMind',
      'Google DeepMind',
      'Heading to #NeurIPS2026?',
      'We will see you there with our teams at #NeurIPS2026.',
      'https://x.com/GoogleDeepMind/status/9910',
      'hash9910',
      now,
      now,
      '{"likes":382,"retweets":40}'
    )
    const thirtyHoursAgo = new Date(nowMs - 30 * 3_600_000).toISOString()
    insertPost.run(
      'bp-30h-recent',
      '9911',
      'thirtyhourcreator',
      '30h Creator',
      'Gemini student free verification notes',
      'Google AI Pro student plan region limit walkthrough',
      'https://x.com/thirtyhourcreator/status/9911',
      'hash9911',
      thirtyHoursAgo,
      now,
      '{"likes":95,"retweets":12}'
    )

    try {
      const plan = buildRulePlan('Gemini student free Google', 'all')
      const channelRes = await runXSearchChannel({
        plan,
        keywords: ['Gemini', 'student', 'free', 'Google'],
        xSort: 'top',
        timeRange: '24h',
        dataDir: dir,
        credentials: creds,
        db,
        xSearchApi
      })

      expect(channelRes.xStatus).toBe('ok')
      expect(channelRes.items.some((i) => i.author === 'GoogleDeepMind')).toBe(false)
      expect(channelRes.items.filter((i) => i.author === 'singleauthor')).toHaveLength(3)
      expect(channelRes.items.some((i) => i.author === 'thirtyhourcreator')).toBe(true)
      expect(channelRes.items.every((i) => i.sourceName === 'X · 关注博主库')).toBe(true)

      const fanout = buildXFanoutQueries(
        buildRulePlan('Gemini student plan free Google AI Pro 学生免费 地区限制', 'overseas'),
        ['Gemini', 'student', 'plan', 'free', 'Google', 'AI', 'Pro', '学生免费', '地区限制']
      )
      expect(fanout.length).toBeGreaterThanOrEqual(3)
      expect(
        fanout.every(
          (q) =>
            q.startsWith('site:x.com/status ') &&
            !q.includes('-filter:') &&
            !q.includes('"') &&
            !/\bOR\b/.test(q)
        )
      ).toBe(true)
      expect(fanout.some((q) => /学生|地区/.test(q))).toBe(true)

      xSearchApi.update({
        indexProvider: 'serper',
        indexApiKey: ['mock', 'serper', 'tok', '12345'].join('_')
      })

      const freeIndexSearchFn = vi.fn(async () => [
        {
          title: 'Google AI Pro student post via index',
          url: 'https://twitter.com/indexcreator/status/1956388218217300085',
          snippet: 'Gemini student free plan region details',
          sourceName: 'Serper',
          publishedAt: null
        }
      ])

      const queriesCalled: string[] = []
      const llmWebSearchFn = vi.fn(async (query: string) => {
        queriesCalled.push(query)
        if (queriesCalled.length === 1) {
          return [
            {
              title: 'Gemini Student Plan Post on X',
              url: 'https://x.com/studenthelper/status/2090165248196252003',
              snippet: 'Gemini student free plan region details',
              sourceName: 'x.com',
              publishedAt: null
            }
          ]
        }
        return [
          {
            title: 'Another X creator sharing Gemini student free guide',
            url: 'https://x.com/aitips/status/2123690529749873066',
            snippet: 'Google AI Pro free student verification region unlock notes',
            sourceName: 'x.com',
            publishedAt: new Date(nowMs - 5 * 86_400_000).toISOString()
          }
        ]
      })

      const hydratedAt = new Date(nowMs - 2 * 3_600_000).toISOString()
      const hydrateTweetFn = vi.fn(async (url: string) => ({
        url,
        author: url.includes('indexcreator') ? 'indexcreator' : 'studenthelper',
        title: 'Hydrated full Gemini student post',
        summary: 'Hydrated full text with SheerID verification steps and official details',
        publishedAt: hydratedAt,
        metrics: { likes: 321, retweets: 45, comments: 12 }
      }))

      const withIndexRes = await runXChannelAccountFree({
        plan,
        keywords: ['gemini', 'student', 'free'],
        timeRange: '30d',
        db,
        xSearchApi,
        resolvedModelConfig: {
          provider: 'deepseek',
          baseUrl: 'http://127.0.0.1:3425/v1',
          model: 'workbuddy/deepseek-v4.1-flash',
          apiKey: 'local'
        },
        freeIndexSearchFn,
        llmWebSearchFn,
        hydrateTweetFn
      })

      expect(freeIndexSearchFn).toHaveBeenCalled()
      expect(queriesCalled).toHaveLength(0)
      const indexItems = withIndexRes.items.filter((i) => i.sourceName === 'X · 免费索引')
      expect(indexItems).toHaveLength(1)
      expect(indexItems[0]?.url).toBe('https://x.com/indexcreator/status/1956388218217300085')
      expect(indexItems[0]?.publishedAt).toBe(hydratedAt)
      expect(indexItems[0]?.metrics.likes).toBe(321)
      expect(hydrateTweetFn).toHaveBeenCalled()

      xSearchApi.update({ indexProvider: 'none', clearIndexApiKey: true })
      const fallbackRes = await runXChannelAccountFree({
        plan,
        keywords: ['gemini', 'student', 'free'],
        timeRange: '30d',
        db,
        xSearchApi,
        resolvedModelConfig: {
          provider: 'deepseek',
          baseUrl: 'http://127.0.0.1:3425/v1',
          model: 'workbuddy/deepseek-v4.1-flash',
          apiKey: 'local'
        },
        llmWebSearchFn,
        hydrateTweetFn
      })

      expect(queriesCalled).toHaveLength(2)
      expect(queriesCalled.every((q) => q.startsWith('site:x.com/status '))).toBe(true)
      const localCount = fallbackRes.items.filter((i) => i.author === 'singleauthor').length
      const webItems = fallbackRes.items.filter((i) => i.sourceName === 'X · 网页补搜')
      expect(localCount).toBe(3)
      expect(webItems).toHaveLength(2)

      expect(
        hasExplicitCommercialCue({
          title: '0刀试用谷歌gemini pro 12/18个月教程',
          summary: '下载模拟器执行脚本开通免费试用教程',
          zhBrief: null
        })
      ).toBe(false)
      expect(
        hasExplicitCommercialCue({
          title: 'Gemini Pro 会员有偿代充，小店直接下单',
          summary: '加微信私信报价发卡',
          zhBrief: null
        })
      ).toBe(true)

      const oneLocalAndOlderHydrated: KeywordSearchItem[] = [
        fallbackRes.items[0]!,
        { ...webItems[1]!, publishedAt: new Date(nowMs - 120 * 86_400_000).toISOString() }
      ]
      const diversity = filterXItemsWithDiversityFallback(oneLocalAndOlderHydrated, '24h', nowMs)
      expect(diversity.relaxed).toBe(true)
      expect(diversity.kept).toHaveLength(2)
    } finally {
      db.close()
    }
  })

  it('lists and imports curated zero-login presets via API endpoints', async () => {
    const dir = makeTempDir()
    const db = openDatabase(':memory:')
    const app = buildApp(makeTestEnv(dir), { db, secretBox: new SecretBox(dir) })

    try {
      const presetsBefore = await app.inject({ method: 'GET', url: '/api/v1/x/bloggers/presets' })
      expect(presetsBefore.statusCode).toBe(200)
      const beforeList = presetsBefore.json().items as Array<{
        handle: string
        alreadyTracked: boolean
      }>
      expect(beforeList.length).toBeGreaterThanOrEqual(CURATED_X_BLOGGERS.length)
      expect(beforeList.find((p) => p.handle === 'zhuxufng154415')?.alreadyTracked).toBe(true)
      expect(beforeList.find((p) => p.handle === 'dotey')?.alreadyTracked).toBe(false)

      const importOne = await app.inject({
        method: 'POST',
        url: '/api/v1/x/bloggers/presets/import',
        headers: { origin: ORIGIN },
        payload: { handles: ['dotey'] }
      })
      expect(importOne.statusCode).toBe(200)
      expect(importOne.json().added).toHaveLength(1)
      expect(importOne.json().added[0].handle).toBe('dotey')

      const importAll = await app.inject({
        method: 'POST',
        url: '/api/v1/x/bloggers/presets/import',
        headers: { origin: ORIGIN },
        payload: {}
      })
      expect(importAll.statusCode).toBe(200)
      expect(importAll.json().added.length).toBe(CURATED_X_BLOGGERS.length - 2)

      const presetsAfter = await app.inject({ method: 'GET', url: '/api/v1/x/bloggers/presets' })
      const afterList = presetsAfter.json().items as Array<{ alreadyTracked: boolean }>
      expect(afterList.every((p) => p.alreadyTracked)).toBe(true)
    } finally {
      await app.close()
      db.close()
    }
  })

  it('detects suspended X accounts accurately and excludes them from scheduling', async () => {
    expect(isSuspendedUrl('https://x.com/account/suspended')).toBe(true)
    expect(isSuspendedUrl('https://x.com/i/flow/account_access')).toBe(true)
    expect(isSuspendedUrl('https://x.com/home')).toBe(false)

    expect(detectFxEmbedUserSuspended({ code: 404, message: 'User is suspended' })).toContain('冻结')
    expect(detectFxEmbedUserSuspended({ code: 200, message: 'OK' })).toBeNull()
    expect(detectFxEmbedUserSuspended({ hasUser: false })).toBeNull()

    const suspProbe = await probeFxEmbedHandleSuspended('frozenhandle', {
      fetchFn: vi.fn(
        async () =>
          new Response(JSON.stringify({ code: 404, message: 'User is suspended' }), { status: 404 })
      )
    })
    expect(suspProbe).toContain('冻结')

    const activeProbe = await probeFxEmbedHandleSuspended('OpenAI', {
      fetchFn: vi.fn(
        async () => new Response(JSON.stringify({ code: 200, message: 'OK' }), { status: 200 })
      )
    })
    expect(activeProbe).toBeNull()

    expect(
      detectSuspendedApiPayload({ errors: [{ code: 64, message: 'Your account is suspended' }] })
    ).toContain('冻结')
    expect(
      detectSuspendedApiPayload({ errors: [{ name: 'DenySuspendedUsers', message: 'Denied' }] })
    ).toContain('冻结')
    expect(
      detectSuspendedApiPayload({
        data: { viewer: { user_results: { result: { __typename: 'UserUnavailable', reason: 'Suspended' } } } }
      })
    ).toContain('冻结')
    expect(
      detectSuspendedApiPayload({
        data: { user: { result: { legacy: { suspended: true } } } }
      })
    ).toContain('冻结')
    expect(
      detectSuspendedApiPayload({
        errors: [{ code: 37, name: 'ProductDisabled', message: 'Search disabled' }]
      })
    ).toBeNull()

    const dir = makeTempDir()
    const db = openDatabase(':memory:')
    runMigrations(db)
    const secretBox = new SecretBox(dir)
    const legacyCreds = new PlatformCredentialService(db, secretBox)
    const accounts = new XAccountService(db, secretBox, legacyCreds, dir)
    const scheduler = new XAccountScheduler(accounts)

    try {
      const worker = accounts.create({
        label: 'Test Worker',
        role: 'worker',
        cookie: buildMockCookie('susp1')
      })
      expect(scheduler.listEligibleForPublicScrape().map((a) => a.id)).toContain(worker.id)

      accounts.recordSuspended(worker.id, '账号已被 X 冻结（API 错误码 64）')

      const updated = accounts.get(worker.id)
      expect(updated?.healthStatus).toBe('suspended')
      expect(updated?.lastError).toContain('冻结')

      const overview = accounts.getOverview()
      expect(overview.summary.suspended).toBe(1)
      expect(overview.summary.ready).toBe(0)

      expect(scheduler.listEligibleForPublicScrape()).toEqual([])
      const diagnosis = scheduler.diagnoseUnavailable()
      expect(diagnosis.status).toBe('failed')
      expect(diagnosis.message).toContain('冻结')
    } finally {
      db.close()
    }
  })

  it('searches quoted_text & global_hot_items(x), enforces core entity anchors, falls back on gateway error, and decays old hot scores (Phase 99)', async () => {
    const db = openDatabase(':memory:')
    runMigrations(db)
    try {
      const nowIso = new Date().toISOString()
      db.prepare(
        `INSERT INTO x_blogger_posts (
           id, tweet_id, mode, blogger_handle, post_type, title, summary, quoted_text, url, url_hash,
           published_at, fetched_at, metrics_json
         ) VALUES
           ('p-grok', '1001', 'tracked', 'zhuxufng154415', 'original', 'xAI 新出了 Grok for Builders', '白送 Ultra 订阅', NULL, 'https://x.com/zhuxufng154415/status/1001', 'h1001', ?, ?, '{}'),
           ('p-noise', '1002', 'tracked', 'vercel', 'original', 'For top builders on Ultra plans', 'Apply now for free', NULL, 'https://x.com/vercel/status/1002', 'h1002', ?, ?, '{}'),
           ('p-quote', '1003', 'tracked', 'dotey', 'quote', 'Gemini 又重置了', 'Gemini 又重置了', '@_mohansolo: Antigravity is growing quickly', 'https://x.com/dotey/status/1003', 'h1003', ?, ?, '{}')`
      ).run(nowIso, nowIso, nowIso, nowIso, nowIso, nowIso)

      db.prepare(
        `INSERT INTO global_hot_items (
           id, source_id, platform, source_name, category, title, title_key, summary, zh_brief,
           url, url_hash, content_hash, author, published_at, fetched_at, metrics_json,
           score, score_breakdown_json, matched_tags_json, triage_status, triage_method, also_reported_by_json
         ) VALUES (
           'gh-x-1', 'x-ai', 'x', 'X AI 大模型高赞', 'ai',
           'OpenAI and Anthropic findings did not crack RSA-2048', 'rsa-2048',
           'FT reports OpenAI and Anthropic cryptography findings', '未破解 RSA-2048',
           'https://x.com/WatcherGuru/status/2001', 'h2001', 'c2001', 'WatcherGuru',
           ?, ?, '{"likes":500}', 77, '{}', '[]', 'kept', 'rule_only', '[]'
         )`
      ).run(nowIso, nowIso)

      // 1) Grok 检索只命中含 Grok 的推文，不被 builders/Ultra 泛词噪音污染
      const grokPlan = buildRulePlan('Grok for Builders Ultra 免费 申请 攻略', 'all')
      const grokRes = await runXChannelAccountFree({
        plan: grokPlan,
        keywords: grokPlan.keywords,
        timeRange: '7d',
        db,
        htmlFallbackSearchFn: async () => []
      })
      expect(grokRes.items.map((i) => i.url)).toEqual(['https://x.com/zhuxufng154415/status/1001'])

      // 2) Antigravity 检索命中 x_blogger_posts.quoted_text
      const agPlan = buildRulePlan('Antigravity 403 扫码 验证 解决', 'all')
      const agRes = await runXChannelAccountFree({
        plan: agPlan,
        keywords: agPlan.keywords,
        timeRange: '7d',
        db,
        htmlFallbackSearchFn: async () => []
      })
      expect(agRes.items.map((i) => i.url)).toContain('https://x.com/dotey/status/1003')

      // 3) RSA 检索命中 global_hot_items(platform='x') 且网关 fetch failed 时自动降级到 htmlFallbackSearchFn
      const rsaPlan = buildRulePlan('OpenAI Anthropic cryptography RSA 声明', 'all')
      const rsaRes = await runXChannelAccountFree({
        plan: rsaPlan,
        keywords: rsaPlan.keywords,
        timeRange: '7d',
        db,
        resolvedModelConfig: {
          provider: 'openai-compatible',
          baseUrl: 'http://127.0.0.1:3425/v1',
          apiKey: 'mock',
          model: 'workbuddy/deepseek-v4.1-flash'
        },
        llmWebSearchFn: async () => {
          throw new Error('fetch failed')
        },
        htmlFallbackSearchFn: async () => [
          {
            title: 'OpenAI Anthropic RSA cryptography thread',
            url: 'https://x.com/crypto_dev/status/3001',
            snippet: 'Analysis of OpenAI Anthropic RSA statement',
            sourceName: 'Bing',
            publishedAt: nowIso
          }
        ]
      })
      expect(rsaRes.items.map((i) => i.url)).toContain('https://x.com/WatcherGuru/status/2001')
      expect(rsaRes.items.map((i) => i.url)).toContain('https://x.com/crypto_dev/status/3001')
      expect(rsaRes.warnings).toEqual([])

      // 4) global_hot 时间衰减：3 个月前高分帖分数大幅低于今天新帖
      const nowMs = Date.parse('2026-12-06T03:00:00.000Z')
      const recentScore = decayGlobalHotScore(
        { score: 62, publishedAt: '2026-12-05T10:00:00.000Z', fetchedAt: '2026-12-05T10:00:00.000Z' },
        nowMs
      )
      const oldScore = decayGlobalHotScore(
        { score: 76, publishedAt: '2026-09-09T00:00:00.000Z', fetchedAt: '2026-12-05T10:00:00.000Z' },
        nowMs
      )
      expect(recentScore).toBeGreaterThan(oldScore)
      expect(oldScore).toBe(31)

      // 5) inferExactDateFromTextOrUrl 精确到日提取（绝不对仅含年月的模糊文本造假）
      expect(inferExactDateFromTextOrUrl('2026年11月21日 · Windows 安装')).toBe('2026-11-21')
      expect(inferExactDateFromTextOrUrl('Updated 2026.12.05 guide')).toBe('2026-12-05')
      expect(inferExactDateFromTextOrUrl('Published Dec 4, 2026 on blog')).toBe('2026-12-04')
      expect(inferExactDateFromTextOrUrl('no date in body', 'https://example.com/2026/12/02/post')).toBe(
        '2026-12-02'
      )
      expect(inferExactDateFromTextOrUrl('2026年12月 有效，无具体日')).toBeNull()
    } finally {
      db.close()
    }
  })
})
