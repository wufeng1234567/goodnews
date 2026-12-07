import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { htmlFragmentToText, isSafePublicHttpUrl } from '../src/agent/local-web-tools.js'
import { buildApp } from '../src/app.js'
import type { Env } from '../src/config/env.js'
import { openDatabase } from '../src/infra/db/connection.js'
import { runMigrations } from '../src/infra/db/migrate.js'
import { SecretBox } from '../src/services/credentials/crypto.js'
import { GLOBAL_SEED_SOURCES, parseArcticShiftPosts } from '../src/services/hot/global-feeds.js'
import {
  extractGoogleNewsDecodeParams,
  isGoogleNewsArticleUrl,
  parseGoogleNewsBatchExecuteResponse
} from '../src/services/intel/google-news-url.js'
import {
  buildSafeFts5MatchQuery,
  IntelMemoryStore
} from '../src/services/intel/memory-store.js'
import {
  detectImageFormatFromBytes,
  IntelMediaCache,
  isValidCacheFileName
} from '../src/services/intel/media-cache.js'
import {
  extractImagesFromMarkup,
  extractOutboundWebLinks
} from '../src/services/intel/media-extract.js'
import {
  attachLinkedSources,
  detectSourceRoute,
  parseArcticShiftThreadPayload,
  parseHnAlgoliaItemPayload,
  parseV2exTopicDetailPayload,
  selectFollowableLinks
} from '../src/services/intel/source-reader.js'
import {
  extractCompactReadmeExcerpt,
  mergeHeadAndTailComments,
  parseGitHubIssueHtmlFallback,
  parseGitHubTrendingHtml
} from '../src/services/intel/source-reader-github.js'
import { parseFxEmbedTweetDetail } from '../src/services/x-public/fxembed.js'
import {
  parseTelegramChannelHtml,
  parseV2exTopicsPayload
} from '../src/services/search/community-sources.js'
import {
  buildGithubScopedQueries,
  parseGithubIssuesSearchPayload
} from '../src/services/search/dev-channels.js'

const tempDirs: string[] = []
const ORIGIN = 'http://127.0.0.1:18620'

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'goodnews-source-reader-'))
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

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('Phase 104: high-signal community parsers & universal source reader', () => {
  it('parses V2EX topics JSON with exact ISO timestamps and node labels', () => {
    const entries = parseV2exTopicsPayload([
      {
        id: 1122334,
        title: 'Claude Code 免费额度实测记录',
        url: 'https://www.v2ex.com/t/1122334',
        content: '实测通过开源代理配合 Kiro 额度，延迟很低。',
        replies: 42,
        created: 1796515200,
        member: { username: 'dev_alice' },
        node: { title: '程序员' }
      }
    ])

    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({
      platform: 'v2ex',
      sourceName: 'V2EX · 程序员',
      author: 'dev_alice',
      replies: 42,
      url: 'https://www.v2ex.com/t/1122334',
      publishedAt: new Date(1796515200 * 1000).toISOString()
    })
  })

  it('parses Telegram t.me/s/ static channel HTML with exact timestamps and view counts', () => {
    const html = `
      <div class="tgme_widget_message_wrap">
        <div class="tgme_widget_message" data-post="ai_deals/108">
          <div class="tgme_widget_message_text">OpenAI Codex 免费试用通道实测更新：支持 GPT-5 限量调用。</div>
          <span class="tgme_widget_message_views">12.4K</span>
          <a class="tgme_widget_message_date" href="https://t.me/ai_deals/108">
            <time datetime="2026-12-06T07:30:00+00:00">07:30</time>
          </a>
        </div>
      </div>
    `
    const entries = parseTelegramChannelHtml(html, '@ai_deals')
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({
      platform: 'telegram',
      sourceName: 'Telegram · @ai_deals',
      author: 'ai_deals',
      url: 'https://t.me/ai_deals/108',
      views: 12400,
      publishedAt: '2026-12-06T07:30:00.000Z'
    })
    expect(entries[0]?.content).toContain('GPT-5')
  })

  it('detects source routes across X, HN, GitHub repo/issue, V2EX, Telegram, and generic web', () => {
    expect(detectSourceRoute('https://x.com/dotey/status/1234567890')).toEqual({
      kind: 'x',
      handle: 'dotey',
      tweetId: '1234567890'
    })
    expect(detectSourceRoute('https://news.ycombinator.com/item?id=42000000')).toEqual({
      kind: 'hackernews',
      itemId: '42000000'
    })
    expect(detectSourceRoute('https://github.com/Alishahryar1/free-claude-code')).toEqual({
      kind: 'github_repo',
      owner: 'Alishahryar1',
      repo: 'free-claude-code'
    })
    expect(detectSourceRoute('https://github.com/openai/codex/issues/42')).toEqual({
      kind: 'github_issue',
      owner: 'openai',
      repo: 'codex',
      issueNumber: '42'
    })
    expect(detectSourceRoute('https://github.com/google/antigravity/pull/13')).toEqual({
      kind: 'github_pr',
      owner: 'google',
      repo: 'antigravity',
      prNumber: '13'
    })
    expect(detectSourceRoute('https://github.com/topics/claude')).toEqual({
      kind: 'webpage',
      host: 'github.com'
    })
    expect(detectSourceRoute('https://www.v2ex.com/t/1122334')).toEqual({
      kind: 'v2ex',
      topicId: '1122334'
    })
    expect(detectSourceRoute('https://t.me/s/telegram/280')).toEqual({
      kind: 'telegram',
      channel: 'telegram',
      postId: '280'
    })
    expect(detectSourceRoute('https://t.me/mychannel/99')).toEqual({
      kind: 'telegram',
      channel: 'mychannel',
      postId: '99'
    })
    expect(
      detectSourceRoute('https://www.reddit.com/r/ClaudeAI/comments/1pqr89/claude_code_429_fix/')
    ).toEqual({
      kind: 'reddit',
      subreddit: 'ClaudeAI',
      postId: '1pqr89'
    })
    expect(detectSourceRoute('https://redd.it/1pqr89')).toEqual({
      kind: 'reddit',
      subreddit: null,
      postId: '1pqr89'
    })
    expect(detectSourceRoute('https://docs.anthropic.com/en/docs/welcome')).toEqual({
      kind: 'webpage',
      host: 'docs.anthropic.com'
    })
  })

  it('parses Arctic Shift Reddit feed & thread+comments payloads without 403', () => {
    const redditSeed = GLOBAL_SEED_SOURCES.find((s) => s.id === 'src-reddit-claude')!
    const feedItems = parseArcticShiftPosts(
      {
        data: [
          {
            id: '1pqr89',
            title: 'Claude Code 429 rate limit workaround',
            selftext: 'Switch API tier or wait for 5h window reset.',
            author: 'dev_helper',
            subreddit: 'ClaudeAI',
            permalink: '/r/ClaudeAI/comments/1pqr89/claude_code_429_rate_limit_workaround/',
            created_utc: 1796540000,
            score: 128,
            num_comments: 34,
            over_18: false
          },
          {
            id: 'deleted1',
            title: '[deleted]',
            selftext: '[removed]',
            author: '[deleted]',
            subreddit: 'ClaudeAI',
            created_utc: 1796540000
          }
        ]
      },
      redditSeed
    )
    expect(feedItems).toHaveLength(1)
    expect(feedItems[0]).toMatchObject({
      platform: 'reddit',
      sourceName: 'Reddit r/ClaudeAI',
      author: 'u/dev_helper',
      metrics: { points: 128, comments: 34 }
    })

    const thread = parseArcticShiftThreadPayload(
      {
        data: [
          {
            id: '1pqr89',
            title: 'Claude Code 429 rate limit workaround',
            selftext: 'Detailed walkthrough of quota headers.',
            author: 'dev_helper',
            subreddit: 'ClaudeAI',
            permalink: '/r/ClaudeAI/comments/1pqr89/claude_code_429_rate_limit_workaround/',
            created_utc: 1796540000,
            score: 128,
            num_comments: 3
          }
        ]
      },
      {
        data: [
          {
            author: 'AutoModerator',
            body: 'Welcome to r/ClaudeAI! Please read the rules.',
            created_utc: 1796540010,
            score: 1
          },
          {
            author: 'low_vote',
            body: 'Same issue here on Max plan.',
            created_utc: 1796540100,
            score: 4
          },
          {
            author: 'top_solver',
            body: 'Check ~/.claude.json oauth token refresh; re-login clears stuck 429 loop.',
            created_utc: 1796540200,
            score: 45,
            permalink: '/r/ClaudeAI/comments/1pqr89/claude_code_429_rate_limit_workaround/c1/'
          }
        ]
      },
      '1pqr89',
      'ClaudeAI'
    )
    expect(thread?.ok).toBe(true)
    expect(thread?.kind).toBe('reddit')
    expect(thread?.source).toBe('Reddit · r/ClaudeAI')
    expect(thread?.comments).toHaveLength(2)
    expect(thread?.comments[0]?.author).toBe('u/top_solver')
    expect(thread?.comments[0]?.score).toBe(45)
  })

  it('parses HN Algolia item and V2EX topic+replies payloads cleanly', () => {
    const hn = parseHnAlgoliaItemPayload(
      {
        title: 'Show HN: Local MCP Reader',
        author: 'builder',
        created_at: '2026-12-05T15:00:00.000Z',
        points: 188,
        url: 'https://example.org/mcp-reader',
        children: [
          {
            author: 'reviewer',
            text: '<p>Tested this today, works well without login.</p>',
            created_at: '2026-12-05T16:00:00.000Z'
          }
        ]
      },
      '42000000'
    )
    expect(hn.ok).toBe(true)
    expect(hn.metrics.points).toBe(188)
    expect(hn.comments).toHaveLength(1)
    expect(hn.comments[0]?.text).toContain('works well without login')
    expect(hn.links[0]?.url).toBe('https://example.org/mcp-reader')

    const v2 = parseV2exTopicDetailPayload(
      [
        {
          id: 1001,
          title: '实测 API 额度',
          content: '第一手实测体验',
          created: 1796515200,
          replies: 2,
          member: { username: 'op_user' },
          node: { title: '分享发现' }
        }
      ],
      [
        {
          content: '感谢分享，亲测可用',
          created: 1796518800,
          member: { username: 'reply_user' }
        }
      ],
      '1001'
    )
    expect(v2.ok).toBe(true)
    expect(v2.source).toBe('V2EX · 分享发现')
    expect(v2.comments).toHaveLength(1)
    expect(v2.comments[0]?.author).toBe('reply_user')
  })

  it('seeds V2EX and NodeSeek global sources and blocks SSRF on /api/v1/intel/read-source', async () => {
    expect(GLOBAL_SEED_SOURCES.some((s) => s.id === 'src-v2ex-hot')).toBe(true)
    expect(GLOBAL_SEED_SOURCES.some((s) => s.id === 'src-nodeseek-rss')).toBe(true)

    const dir = makeTempDir()
    const db = openDatabase(':memory:')
    const secretBox = new SecretBox(dir)
    const app = buildApp(makeTestEnv(dir), { db, secretBox })
    try {
      const ssrfRes = await app.inject({
        method: 'POST',
        url: '/api/v1/intel/read-source',
        headers: { origin: ORIGIN },
        payload: { url: 'http://127.0.0.1:18610/api/v1/health' }
      })
      expect(ssrfRes.statusCode).toBe(400)

      const batchSsrfRes = await app.inject({
        method: 'POST',
        url: '/api/v1/intel/read-sources',
        headers: { origin: ORIGIN },
        payload: {
          urls: ['https://example.com/public-doc', 'http://127.0.0.1:18610/api/v1/health']
        }
      })
      expect(batchSsrfRes.statusCode).toBe(400)

      const batchEmptyRes = await app.inject({
        method: 'POST',
        url: '/api/v1/intel/read-sources',
        headers: { origin: ORIGIN },
        payload: { urls: [] }
      })
      expect(batchEmptyRes.statusCode).toBe(400)

      const batchTooManyRes = await app.inject({
        method: 'POST',
        url: '/api/v1/intel/read-sources',
        headers: { origin: ORIGIN },
        payload: {
          urls: [
            'https://example.com/1',
            'https://example.com/2',
            'https://example.com/3',
            'https://example.com/4',
            'https://example.com/5',
            'https://example.com/6',
            'https://example.com/7'
          ]
        }
      })
      expect(batchTooManyRes.statusCode).toBe(400)
    } finally {
      await app.close()
      db.close()
    }
  })

  it('parses GitHub Issues and PRs search payload with repo labels, numbers, and updated_at', () => {
    const items = parseGithubIssuesSearchPayload({
      items: [
        {
          number: 88,
          title: 'Login 403 redirect loop after region change',
          html_url: 'https://github.com/google/antigravity/issues/88',
          repository_url: 'https://api.github.com/repos/google/antigravity',
          body: 'Confirmed workaround on floor 25: avoid +86 SMS endpoint /devicephoneverification/error.',
          comments: 29,
          updated_at: '2026-12-06T10:15:00Z',
          created_at: '2026-12-05T08:00:00Z',
          user: { login: 'issue_reporter' }
        },
        {
          number: 13,
          title: 'fix(auth): handle device phone verification fallback',
          html_url: 'https://github.com/google/antigravity/pull/13',
          pull_request: { url: 'https://api.github.com/repos/google/antigravity/pulls/13' },
          body: 'Fixes #88.',
          comments: 7,
          updated_at: '2026-12-06T10:45:00Z',
          user: { login: 'pr_author' }
        }
      ]
    })

    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({
      channel: 'github',
      sourceName: 'GitHub · google/antigravity Issue',
      title: '[#88] Login 403 redirect loop after region change',
      url: 'https://github.com/google/antigravity/issues/88',
      author: 'issue_reporter',
      publishedAt: '2026-12-06T10:15:00.000Z',
      metrics: { comments: 29 }
    })
    expect(items[1]).toMatchObject({
      channel: 'github',
      sourceName: 'GitHub · google/antigravity PR',
      title: '[#13] fix(auth): handle device phone verification fallback',
      url: 'https://github.com/google/antigravity/pull/13',
      author: 'pr_author',
      publishedAt: '2026-12-06T10:45:00.000Z',
      metrics: { comments: 7 }
    })
  })

  it('expands HN comments up to 15 and V2EX replies up to 25', () => {
    const hnChildren = Array.from({ length: 20 }, (_, i) => ({
      author: `hn_user_${i}`,
      text: `<p>Detailed Hacker News comment floor #${i + 1} with enough length.</p>`,
      created_at: '2026-12-06T09:00:00.000Z'
    }))
    const hn = parseHnAlgoliaItemPayload(
      {
        title: 'Deep discussion thread',
        author: 'op',
        created_at: '2026-12-06T08:00:00.000Z',
        children: hnChildren
      },
      '999'
    )
    expect(hn.comments).toHaveLength(15)

    const v2Replies = Array.from({ length: 30 }, (_, i) => ({
      content: `第 ${i + 1} 楼实测反馈可用`,
      created: 1796518800 + i,
      member: { username: `v2_user_${i}` }
    }))
    const v2 = parseV2exTopicDetailPayload(
      [{ id: 2002, title: '长帖实测', content: '主楼正文', created: 1796515200 }],
      v2Replies,
      '2002'
    )
    expect(v2.comments).toHaveLength(25)
  })

  it('archives read results into FTS5 IntelMemoryStore and handles special-char queries via /api/v1/intel/memory', async () => {
    expect(buildSafeFts5MatchQuery('+86 403 /devicephoneverification/error')).toBe(
      '"86" OR "403" OR "devicephoneverification" OR "error"'
    )
    expect(buildSafeFts5MatchQuery('::: /// +++')).toBeNull()

    const dir = makeTempDir()
    const db = openDatabase(':memory:')
    runMigrations(db)
    const secretBox = new SecretBox(dir)
    const app = buildApp(makeTestEnv(dir), { db, secretBox })

    try {
      const store = new IntelMemoryStore(db)
      const first = store.upsertFromReadResult({
        ok: true,
        kind: 'github',
        platform: 'GitHub',
        source: 'GitHub · google/antigravity #88',
        url: 'https://github.com/google/antigravity/issues/88',
        author: 'alice',
        title: '[open] Antigravity 改区美国后 403 扫码循环报错',
        publishedAt: '2026-12-06T09:30:00.000Z',
        metrics: { comments: 25 },
        content: 'When binding +86 number it redirects to /devicephoneverification/error with HTTP 403.',
        comments: [
          {
            author: 'floor25_solver',
            text: 'Use Google Voice or skip +86 SMS bind after region switch; confirmed working.',
            publishedAt: '2026-12-06T10:12:00.000Z'
          }
        ],
        links: []
      })
      expect(first?.hitCount).toBe(1)

      // 再次归档同一链接但缺少正文/时间时，应递增 hitCount 并保留已有非空 content / publishedAt
      const second = store.upsertDoc({
        url: 'https://github.com/google/antigravity/issues/88?utm_source=share',
        platform: 'GitHub',
        source: 'GitHub · google/antigravity #88',
        title: '[open] Antigravity 改区美国后 403 扫码循环报错',
        content: '',
        publishedAt: null
      })
      expect(second?.hitCount).toBe(2)
      expect(second?.publishedAt).toBe('2026-12-06T09:30:00.000Z')
      expect(second?.contentSnippet).toContain('devicephoneverification')
      expect(store.count()).toBe(1)

      const specialHits = store.search('+86 403 /devicephoneverification/error')
      expect(specialHits).toHaveLength(1)
      expect(specialHits[0]?.url).toBe('https://github.com/google/antigravity/issues/88')
      expect(specialHits[0]?.contentSnippet).toContain('devicephoneverification')

      const cjkHits = store.search('改区美国 扫码循环')
      expect(cjkHits).toHaveLength(1)

      const memRes = await app.inject({
        method: 'GET',
        url: `/api/v1/intel/memory?q=${encodeURIComponent('+86 403 /devicephoneverification/error')}&platform=github&limit=5`
      })
      expect(memRes.statusCode).toBe(200)
      expect(memRes.json().items).toHaveLength(1)
      expect(memRes.json().items[0]).toMatchObject({
        platform: 'github',
        hitCount: 2
      })

      const emptyPlatformRes = await app.inject({
        method: 'GET',
        url: `/api/v1/intel/memory?q=${encodeURIComponent('403')}&platform=v2ex`
      })
      expect(emptyPlatformRes.statusCode).toBe(200)
      expect(emptyPlatformRes.json().items).toHaveLength(0)

      const diagRes = await app.inject({
        method: 'GET',
        url: '/api/v1/intel/diagnostics'
      })
      expect(diagRes.statusCode).toBe(200)
      expect(diagRes.json().counts.intelMemory).toBe(1)
    } finally {
      await app.close()
      db.close()
    }
  })

  it('extracts clean GitHub README excerpts and scopes owner/repo search queries to repo:owner/repo', () => {
    const rawMd = [
      '<div align="center">',
      '<img src="./logo.png" width="60" />',
      '# AGY Studio',
      '[![Release](https://img.shields.io/badge/v2.4.1-blue)](https://github.com/LiWithDream/agy-studio/releases)',
      'Git worktree isolation for **Antigravity Desktop** — macOS & Windows.',
      '</div>',
      '---',
      '## Install',
      'Run `npx agy-studio` to get started.'
    ].join('\n')

    const excerpt = extractCompactReadmeExcerpt(rawMd, 400)
    expect(excerpt).toContain('# AGY Studio')
    expect(excerpt).toContain('Git worktree isolation')
    expect(excerpt).toContain('Run `npx agy-studio`')
    expect(excerpt).not.toContain('img.shields.io')
    expect(excerpt).not.toContain('<div')

    const exact = buildGithubScopedQueries('LiWithDream/agy-studio', 'all', 10)
    expect(exact).toMatchObject({
      repoQuery: 'repo:LiWithDream/agy-studio',
      issueQuery: 'repo:LiWithDream/agy-studio',
      isExactRepo: true,
      ownerRepo: 'LiWithDream/agy-studio',
      hasExtraKeywords: false
    })

    const exactWithExtra = buildGithubScopedQueries('LiWithDream/agy-studio Windows', 'all', 10)
    expect(exactWithExtra.repoQuery).toBe('repo:LiWithDream/agy-studio Windows')
    expect(exactWithExtra.issueQuery).toBe('repo:LiWithDream/agy-studio Windows')
    expect(exactWithExtra.isExactRepo).toBe(true)

    const normal = buildGithubScopedQueries('google-qr-sms-helper', 'all', 10)
    expect(normal.isExactRepo).toBe(false)
    expect(normal.repoQuery).toBe('google-qr-sms-helper in:name,description,topics stars:>10')
  })

  it('extracts expanded links, photos, and ranked structured comments (up to 30) from FxEmbed X payloads', () => {
    const tweetPayload = {
      tweet: {
        id: '2129546633742536848',
        url: 'https://x.com/demo_author/status/2129546633742536848',
        created_at: 'Sun Dec 06 12:00:57 +0000 2026',
        likes: 194,
        reposts: 28,
        replies: 59,
        views: 19950,
        author: { screen_name: 'demo_author', name: 'Demo Author' },
        text: '测试教程\n脚本地址：https://drive.google.com/file/d/abc123/view?usp=sharing',
        raw_text: {
          text: '测试教程\n脚本地址：https://t.co/S1Aii1iAMF https://t.co/V1iYDWMVaK',
          facets: [
            {
              type: 'url',
              original: 'https://t.co/S1Aii1iAMF',
              replacement: 'https://drive.google.com/file/d/abc123/view?usp=sharing',
              display: 'drive.google.com/file/d/abc123…'
            },
            {
              type: 'media',
              original: 'https://t.co/V1iYDWMVaK',
              replacement: 'https://x.com/demo_author/status/2129546633742536848/photo/1'
            }
          ]
        },
        media: {
          photos: [
            { url: 'https://pbs.twimg.com/media/IMG1.png?name=orig' },
            { url: 'https://pbs.twimg.com/media/IMG2.jpg?name=orig' }
          ]
        }
      }
    }

    const noiseReplies = Array.from({ length: 30 }, (_, idx) => ({
      id: `noise_${idx + 1}`,
      author: { screen_name: `noise_user_${idx + 1}` },
      created_at: 'Sun Dec 06 12:10:00 +0000 2026',
      likes: 0,
      text: '@demo_author 6666'
    }))

    const conversationPayload = {
      thread: [
        {
          id: '2129546633742536848',
          author: { screen_name: 'demo_author' },
          text: 'duplicate primary'
        }
      ],
      replies: [
        ...noiseReplies,
        {
          id: 'reply_err_img',
          author: { screen_name: 'tester_img' },
          created_at: 'Sun Dec 06 12:27:49 +0000 2026',
          likes: 0,
          text: '@demo_author Solution please',
          media: {
            photos: [{ url: 'https://pbs.twimg.com/media/ERR_SHOT.jpg?name=orig' }]
          }
        },
        {
          id: 'reply_burned',
          author: { screen_name: 'tester_fail' },
          created_at: 'Sun Dec 06 12:57:34 +0000 2026',
          likes: 2,
          text: '@demo_author 钱扣了199，退款邮件193.54，只是免费版pro，不能用neon'
        },
        {
          id: 'reply_author_doc',
          author: { screen_name: 'demo_author' },
          created_at: 'Sun Dec 06 12:39:19 +0000 2026',
          likes: 3,
          text: 'https://support.google.com/googleplay/answer/6319938?p=refund_time 这个链接可以看退款到账时间',
          raw_text: {
            text: 'https://t.co/rmp6di7txa 这个链接可以看退款到账时间',
            facets: [
              {
                type: 'url',
                original: 'https://t.co/rmp6di7txa',
                replacement: 'https://support.google.com/googleplay/answer/6319938?p=refund_time',
                display: 'support.google.com/googleplay/answer/6319938'
              }
            ]
          }
        }
      ]
    }

    const detail = parseFxEmbedTweetDetail(
      tweetPayload,
      conversationPayload,
      'https://x.com/demo_author/status/2129546633742536848'
    )
    expect(detail).not.toBeNull()
    expect(detail?.content).toContain('https://drive.google.com/file/d/abc123/view?usp=sharing')
    expect(detail?.content).not.toContain('t.co/V1iYDWMVaK')
    expect(detail?.images).toEqual([
      'https://pbs.twimg.com/media/IMG1.png?name=orig',
      'https://pbs.twimg.com/media/IMG2.jpg?name=orig'
    ])
    expect(detail?.links.map((l) => l.url)).toEqual([
      'https://drive.google.com/file/d/abc123/view?usp=sharing',
      'https://support.google.com/googleplay/answer/6319938?p=refund_time'
    ])
    expect(detail?.metrics).toMatchObject({ likes: 194, retweets: 28, comments: 59, views: 19950 })
    // 30 条纯 6666 水评自动折叠计数，仅保留高信号作者追评、带图报错与翻车实测
    expect(detail?.collapsedLowSignalCount).toBe(30)
    expect(detail?.comments).toHaveLength(3)
    expect(detail?.comments[0]).toMatchObject({
      author: 'demo_author',
      tag: 'author_reply'
    })
    const topFiveAuthors = detail?.comments.slice(0, 5).map((c) => c.author) ?? []
    expect(topFiveAuthors).toContain('tester_img')
    expect(topFiveAuthors).toContain('tester_fail')
    const imgReply = detail?.comments.find((c) => c.author === 'tester_img')
    expect(imgReply?.images).toEqual(['https://pbs.twimg.com/media/ERR_SHOT.jpg?name=orig'])
  })

  it('filters followable links against SSRF/media/self and runs strictly 1-hop attachLinkedSources', async () => {
    const selected = selectFollowableLinks(
      'https://x.com/demo_author/status/100',
      [
        { text: 'loopback', url: 'http://127.0.0.1:18610/api/v1/health' },
        { text: 'self', url: 'https://x.com/demo_author/status/100?s=20' },
        { text: 'zip', url: 'https://example.com/archive.zip' },
        { text: 'photo', url: 'https://pbs.twimg.com/media/foo.png' },
        { text: 'blog', url: 'https://blog.example.com/guide' },
        { text: 'drive', url: 'https://drive.google.com/file/d/abc/view?usp=sharing' },
        { text: 'docs', url: 'https://support.google.com/googleplay/answer/6319938' },
        { text: 'repo', url: 'https://github.com/LiWithDream/agy-studio' }
      ],
      3
    )

    expect(selected).toEqual([
      'https://github.com/LiWithDream/agy-studio',
      'https://support.google.com/googleplay/answer/6319938',
      'https://drive.google.com/file/d/abc/view?usp=sharing'
    ])

    const seenFollowFlags: boolean[] = []
    const enriched = await attachLinkedSources(
      {
        ok: true,
        kind: 'x',
        platform: 'X',
        source: 'X · @demo_author',
        url: 'https://x.com/demo_author/status/100',
        author: 'demo_author',
        title: 'Demo',
        publishedAt: '2026-12-06T12:00:00.000Z',
        metrics: {},
        content: 'Body',
        comments: [],
        links: [
          { text: 'docs', url: 'https://support.google.com/googleplay/answer/6319938' },
          { text: 'broken', url: 'https://broken.example.com/fail' }
        ]
      },
      {
        maxFollowLinks: 2,
        reader: async (url, opts) => {
          seenFollowFlags.push(Boolean(opts.followLinks))
          if (url.includes('broken.example.com')) {
            throw new Error('HTTP 502')
          }
          return {
            ok: true,
            kind: 'webpage',
            platform: 'Web',
            source: 'support.google.com',
            url,
            author: null,
            title: 'How long refunds take',
            publishedAt: null,
            metrics: {},
            content: 'Credit or debit card: 3-5 business days.',
            comments: [],
            links: []
          }
        }
      }
    )

    expect(seenFollowFlags).toEqual([false, false])
    expect(enriched.linkedSources).toHaveLength(2)
    expect(enriched.linkedSources?.[0]).toMatchObject({
      ok: true,
      source: 'support.google.com',
      title: 'How long refunds take'
    })
    expect(enriched.linkedSources?.[1]).toMatchObject({
      ok: false,
      error: 'HTTP 502'
    })
  })

  it('caches safe images with magic-byte validation, blocks SSRF redirects/SVG/oversize, and serves hardened headers', async () => {
    const pngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52
    ])
    const jpgBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01])
    const svgBytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')

    expect(detectImageFormatFromBytes(pngBytes)).toEqual({ mime: 'image/png', ext: 'png' })
    expect(detectImageFormatFromBytes(jpgBytes)).toEqual({ mime: 'image/jpeg', ext: 'jpg' })
    expect(detectImageFormatFromBytes(svgBytes)).toBeNull()
    expect(isValidCacheFileName('a'.repeat(32) + '.png')).toBe(true)
    expect(isValidCacheFileName('../secret.png')).toBe(false)
    expect(isValidCacheFileName('a'.repeat(32) + '.svg')).toBe(false)

    const dir = makeTempDir()
    let fetchCalls = 0
    const cache = new IntelMediaCache(dir, {
      maxBytes: 1024,
      fetchImpl: async (url) => {
        fetchCalls += 1
        if (url === 'https://img.example.com/ok.png') {
          return {
            ok: true,
            status: 200,
            headers: new Headers({ 'content-type': 'application/octet-stream' }),
            arrayBuffer: async () => pngBytes.buffer.slice(pngBytes.byteOffset, pngBytes.byteOffset + pngBytes.byteLength)
          }
        }
        if (url === 'https://img.example.com/redirect-ssrf.png') {
          return {
            ok: false,
            status: 302,
            headers: new Headers({ location: 'http://127.0.0.1:18610/api/v1/health' }),
            arrayBuffer: async () => new ArrayBuffer(0)
          }
        }
        if (url === 'https://img.example.com/xss.svg') {
          return {
            ok: true,
            status: 200,
            headers: new Headers({ 'content-type': 'image/svg+xml' }),
            arrayBuffer: async () => svgBytes.buffer.slice(svgBytes.byteOffset, svgBytes.byteOffset + svgBytes.byteLength)
          }
        }
        if (url === 'https://img.example.com/huge.png') {
          return {
            ok: true,
            status: 200,
            headers: new Headers({ 'content-type': 'image/png', 'content-length': '999999' }),
            arrayBuffer: async () => pngBytes.buffer.slice(pngBytes.byteOffset, pngBytes.byteOffset + pngBytes.byteLength)
          }
        }
        return {
          ok: false,
          status: 404,
          headers: new Headers(),
          arrayBuffer: async () => new ArrayBuffer(0)
        }
      }
    })

    const first = await cache.cacheImage('https://img.example.com/ok.png')
    expect(first.ok).toBe(true)
    expect(first.cached).toBe(false)
    expect(first.mime).toBe('image/png')
    expect(first.mediaUrl).toMatch(/^\/api\/v1\/intel\/media\/[0-9a-f]{32}\.png$/)
    expect(fetchCalls).toBe(1)

    // 再次请求同链接应直接命中本地缓存，不再发起网络请求
    const second = await cache.cacheImage('https://img.example.com/ok.png')
    expect(second.ok).toBe(true)
    expect(second.cached).toBe(true)
    expect(second.fileName).toBe(first.fileName)
    expect(fetchCalls).toBe(1)

    const ssrfRedirect = await cache.cacheImage('https://img.example.com/redirect-ssrf.png')
    expect(ssrfRedirect.ok).toBe(false)
    expect(ssrfRedirect.error).toContain('公网')

    const svgReject = await cache.cacheImage('https://img.example.com/xss.svg')
    expect(svgReject.ok).toBe(false)

    const hugeReject = await cache.cacheImage('https://img.example.com/huge.png')
    expect(hugeReject.ok).toBe(false)
    expect(hugeReject.error).toContain('上限')

    const db = openDatabase(':memory:')
    const secretBox = new SecretBox(dir)
    const app = buildApp(makeTestEnv(dir), { db, secretBox, mediaCache: cache })
    try {
      const batchRes = await app.inject({
        method: 'POST',
        url: '/api/v1/intel/cache-images',
        headers: { origin: ORIGIN },
        payload: { urls: ['https://img.example.com/ok.png', 'http://127.0.0.1:18610/secret.png'] }
      })
      expect(batchRes.statusCode).toBe(200)
      const batchBody = batchRes.json()
      expect(batchBody.items[0].ok).toBe(true)
      expect(batchBody.items[0].cachePath).toBeUndefined()
      expect(batchBody.items[1].ok).toBe(false)

      const staticRes = await app.inject({
        method: 'GET',
        url: first.mediaUrl!
      })
      expect(staticRes.statusCode).toBe(200)
      expect(staticRes.headers['content-type']).toBe('image/png')
      expect(staticRes.headers['x-content-type-options']).toBe('nosniff')
      expect(staticRes.headers['content-security-policy']).toContain('sandbox')
      expect(staticRes.headers['cross-origin-resource-policy']).toBe('same-site')
      expect(staticRes.rawPayload.equals(pngBytes)).toBe(true)

      const crossSiteStatic = await app.inject({
        method: 'GET',
        url: first.mediaUrl!,
        headers: { 'sec-fetch-site': 'cross-site' }
      })
      expect(crossSiteStatic.statusCode).toBe(403)

      const badNameRes = await app.inject({
        method: 'GET',
        url: '/api/v1/intel/media/not-a-valid-hash.png'
      })
      expect(badNameRes.statusCode).toBe(400)

      const proxyOk = await app.inject({
        method: 'GET',
        url: `/api/v1/intel/media-proxy?url=${encodeURIComponent('https://img.example.com/ok.png')}`
      })
      expect(proxyOk.statusCode).toBe(200)
      expect(proxyOk.headers['content-type']).toBe('image/png')
      expect(proxyOk.headers['cross-origin-resource-policy']).toBe('same-site')

      const crossSiteProxy = await app.inject({
        method: 'GET',
        url: `/api/v1/intel/media-proxy?url=${encodeURIComponent('https://img.example.com/ok.png')}`,
        headers: { 'sec-fetch-site': 'cross-site' }
      })
      expect(crossSiteProxy.statusCode).toBe(403)

      const proxySsrf = await app.inject({
        method: 'GET',
        url: `/api/v1/intel/media-proxy?url=${encodeURIComponent('http://127.0.0.1:18610/api/v1/health')}`
      })
      expect(proxySsrf.statusCode).toBe(400)

      // 验证加固后的 SSRF 规则拦截尾随点、单标签主机与扩展 IPv6 保留段
      expect(isSafePublicHttpUrl('http://localhost./secret')).toBe(false)
      expect(isSafePublicHttpUrl('http://metadata.google.internal./computeMetadata')).toBe(false)
      expect(isSafePublicHttpUrl('http://intranet/admin')).toBe(false)
      expect(isSafePublicHttpUrl('http://[::ffff:0:7f00:1]/')).toBe(false)
      expect(isSafePublicHttpUrl('http://[64:ff9b::7f00:1]/')).toBe(false)
      expect(isSafePublicHttpUrl('http://[ff02::1]/')).toBe(false)
      expect(isSafePublicHttpUrl('https://pbs.twimg.com/media/demo.png')).toBe(true)
    } finally {
      await app.close()
      db.close()
    }
  })

  it('extracts screenshots across GitHub markup, Telegram cards, Reddit galleries, and V2EX posts/replies', () => {
    const ghMarkup = [
      '![badge](https://img.shields.io/badge/build-passing-green)',
      '![error](https://github.com/user-attachments/assets/11111111-2222-3333-4444-555555555555)',
      '<img width="16" src="https://example.com/tiny-icon.png" />',
      '<img width="0" src="https://example.com/pixel-zero.png" />',
      '<img width="20%" src="https://example.com/percent-chart.png" />',
      '<img width="800" src="https://user-images.githubusercontent.com/123/err-shot.png" />',
      'Docs: https://docs.example.com/troubleshooting'
    ].join('\n')
    expect(extractImagesFromMarkup(ghMarkup)).toEqual([
      'https://github.com/user-attachments/assets/11111111-2222-3333-4444-555555555555',
      'https://example.com/percent-chart.png',
      'https://user-images.githubusercontent.com/123/err-shot.png'
    ])
    expect(extractOutboundWebLinks(ghMarkup).map((l) => l.url)).toEqual([
      'https://docs.example.com/troubleshooting'
    ])

    const tgHtml = `
      <div class="tgme_widget_message_wrap">
        <div class="tgme_widget_message" data-post="tech_chan/501">
          <div class="tgme_widget_message_bubble">
            <a class="tgme_widget_message_photo_wrap" style="background-image:url('https://cdn4.telesco.pe/file/demo-shot-1.jpg')"></a>
            <div class="tgme_widget_message_text">附实测截图与说明 <a href="https://github.com/example/tool">GitHub 仓库</a></div>
            <span class="tgme_widget_message_views">3.2K</span>
            <a class="tgme_widget_message_date" href="https://t.me/tech_chan/501">
              <time datetime="2026-12-06T12:00:00+00:00">12:00</time>
            </a>
          </div>
        </div>
      </div>
    `
    const tgItems = parseTelegramChannelHtml(tgHtml, 'tech_chan')
    expect(tgItems).toHaveLength(1)
    expect(tgItems[0]?.images).toEqual(['https://cdn4.telesco.pe/file/demo-shot-1.jpg'])
    expect(tgItems[0]?.links?.map((l) => l.url)).toEqual(['https://github.com/example/tool'])

    const redditGallery = parseArcticShiftThreadPayload(
      {
        data: [
          {
            id: 'gal123',
            title: 'Multi-screenshot bug report',
            selftext: 'See both screenshots attached.',
            url: 'https://www.reddit.com/gallery/gal123',
            author: 'op_tester',
            subreddit: 'ClaudeAI',
            permalink: '/r/ClaudeAI/comments/gal123/multi_screenshot/',
            created_utc: 1796540000,
            score: 52,
            num_comments: 2,
            gallery_data: {
              items: [{ media_id: 'm2' }, { media_id: 'm1' }]
            },
            media_metadata: {
              m1: {
                status: 'valid',
                s: { u: 'https://preview.redd.it/first.png?width=1080&amp;s=aaa' }
              },
              m2: {
                status: 'valid',
                s: { u: 'https://preview.redd.it/second.jpg?width=1080&amp;s=bbb' }
              },
              bad: {
                status: 'failed',
                s: { u: 'https://preview.redd.it/broken.jpg' }
              }
            }
          }
        ]
      },
      {
        data: [
          {
            author: 'repro_user',
            body: 'Same error here: https://i.imgur.com/repro1.png',
            created_utc: 1796540200,
            score: 12
          }
        ]
      },
      'gal123',
      'ClaudeAI'
    )
    expect(redditGallery?.images).toEqual([
      'https://preview.redd.it/second.jpg?width=1080&s=bbb',
      'https://preview.redd.it/first.png?width=1080&s=aaa'
    ])
    expect(redditGallery?.comments[0]?.images).toEqual(['https://i.imgur.com/repro1.png'])

    const v2 = parseV2exTopicDetailPayload(
      [
        {
          id: 9988,
          title: 'V2EX 带图实测',
          content: '参考链接 https://docs.example.org/v2guide',
          content_rendered:
            '<p>截图如下 <img src="https://i.v2ex.co/demo-main.png" /></p><a href="https://docs.example.org/v2guide">文档</a>',
          created: 1796515200,
          replies: 1,
          member: { username: 'op_v2' },
          node: { title: '分享发现' }
        }
      ],
      [
        {
          content: '',
          content_rendered: '<img src="https://i.imgur.com/v2reply.jpg" />',
          created: 1796518800,
          member: { username: 'img_replier' }
        }
      ],
      '9988'
    )
    expect(v2.images).toEqual(['https://i.v2ex.co/demo-main.png'])
    expect(v2.links.map((l) => l.url)).toEqual(['https://docs.example.org/v2guide'])
    expect(v2.comments[0]).toMatchObject({
      author: 'img_replier',
      text: '[附图]',
      images: ['https://i.imgur.com/v2reply.jpg']
    })
  })

  it('ranks substantive X author follow-ups above filler author replies like "关闭翻译"', () => {
    const tweetPayload = {
      tweet: {
        id: '900000000001',
        url: 'https://x.com/op_creator/status/900000000001',
        created_at: 'Sun Dec 06 12:00:00 +0000 2026',
        author: { screen_name: 'op_creator', name: 'OP Creator' },
        text: '主推文测试正文内容'
      }
    }
    const conversationPayload = {
      thread: [],
      replies: [
        {
          id: '900000000010',
          author: { screen_name: 'op_creator' },
          created_at: 'Sun Dec 06 12:01:00 +0000 2026',
          likes: 0,
          text: '@user1 关闭翻译'
        },
        {
          id: '900000000011',
          author: { screen_name: 'op_creator' },
          created_at: 'Sun Dec 06 12:02:00 +0000 2026',
          likes: 0,
          text: '@user2 关闭翻译啊'
        },
        {
          id: '900000000012',
          author: { screen_name: 'real_tester' },
          created_at: 'Sun Dec 06 12:15:00 +0000 2026',
          likes: 4,
          text: '@op_creator 实测实扣 199 只退 193.54，附报错截图',
          media: { photos: [{ url: 'https://pbs.twimg.com/media/PROOF.jpg?name=orig' }] }
        },
        {
          id: '900000000013',
          author: { screen_name: 'op_creator' },
          created_at: 'Sun Dec 06 12:30:00 +0000 2026',
          likes: 3,
          text: '@user3 退款到账周期参考官方文档 https://support.google.com/googleplay/answer/6319938'
        },
        {
          id: '900000000014',
          author: { screen_name: 'op_creator' },
          created_at: 'Sun Dec 06 12:40:00 +0000 2026',
          likes: 1,
          text: '@real_tester 哦哦，我还没注意呢，好像确实扣了差价'
        }
      ]
    }

    const detail = parseFxEmbedTweetDetail(
      tweetPayload,
      conversationPayload,
      'https://x.com/op_creator/status/900000000001'
    )
    expect(detail).not.toBeNull()
    const texts = detail?.comments.map((c) => c.text) ?? []
    expect(texts[0]).toContain('support.google.com/googleplay/answer/6319938')
    expect(texts[1]).toContain('好像确实扣了差价')
    expect(texts[2]).toContain('实测实扣 199')
    // “关闭翻译”等纯水回复应被折叠，不占用高信号评论位
    expect(detail?.collapsedLowSignalCount).toBe(2)
    expect(texts).not.toContain('@user1 关闭翻译')

    // 纯图推文不应被 conversationPayload.thread[0] 的无关父推覆盖
    const imageOnly = parseFxEmbedTweetDetail(
      {
        tweet: {
          id: '900000000099',
          url: 'https://x.com/img_only/status/900000000099',
          author: { screen_name: 'img_only' },
          text: '',
          media: { photos: [{ url: 'https://pbs.twimg.com/media/ONLY_IMG.png?name=orig' }] }
        }
      },
      {
        thread: [
          {
            id: '900000000000',
            author: { screen_name: 'someone_else' },
            text: 'Unrelated parent thread text'
          }
        ],
        replies: []
      },
      'https://x.com/img_only/status/900000000099'
    )
    expect(imageOnly?.author).toBe('img_only')
    expect(imageOnly?.images).toEqual(['https://pbs.twimg.com/media/ONLY_IMG.png?name=orig'])
    expect(imageOnly?.content).not.toContain('Unrelated parent thread text')
  })

  it('truncates CJK punctuation/text after URLs, strips Tailwind DOM cleanly, and parses Google News decode payloads', () => {
    // 1. 中文推文紧贴链接后的中文标点与汉字不应拼入外链导致 404
    const detail = parseFxEmbedTweetDetail(
      {
        tweet: {
          id: '2129383283284967473',
          url: 'https://x.com/zhuxufng154415/status/2129383283284967473',
          author: { screen_name: 'zhuxufng154415' },
          text: 'xAI 新出了 Grok for Builders 入口 https://grok.com/builders，填表加作品链接申请',
          raw_text: {
            facets: [
              {
                type: 'url',
                replacement: 'https://grok.com/builders',
                display: 'grok.com/builders'
              }
            ]
          }
        }
      },
      null,
      'https://x.com/zhuxufng154415/status/2129383283284967473'
    )
    expect(detail?.links).toHaveLength(1)
    expect(detail?.links[0]?.url).toBe('https://grok.com/builders')

    const extractedLinks = extractOutboundWebLinks(
      '文档见 https://example.org/docs/pricing。具体看这里（https://example.org/faq）！'
    )
    expect(extractedLinks.map((l) => l.url)).toEqual([
      'https://example.org/docs/pricing',
      'https://example.org/faq'
    ])

    // 2. Tailwind arbitrary selector 含 `>` 的属性不应泄露碎标签进正文
    const parsedHtml = htmlFragmentToText(
      '<div class="[&>svg]:size-full flex"><svg><path d="M0 0"/></svg><span>Grok Bot</span></div><p class="mt-2 [&_a>span]:underline">Latest Grok models</p><script>window.__x=1</script>'
    )
    expect(parsedHtml).toContain('Grok Bot')
    expect(parsedHtml).toContain('Latest Grok models')
    expect(parsedHtml).not.toContain('svg]:size-full')
    expect(parsedHtml).not.toContain('window.__x')

    // 3. Google News 加密链接识别、参数提取与 batchexecute 解析（含内网 SSRF 拦截）
    expect(
      isGoogleNewsArticleUrl(
        'https://news.google.com/rss/articles/CBMiTkFVX3lxTE5oLWx0SXdWbXZ4LWtaUWhFdWlPTllSTldvSWxMTlVzZUhScFFrQ0xJMzVHa280NlhpTnRwNnhZTDVMeFZQSHFQaHNzQ0Rldw'
      )
    ).toBe(true)
    expect(isGoogleNewsArticleUrl('https://example.org/articles/123')).toBe(false)

    const params = extractGoogleNewsDecodeParams(
      '<c-wiz data-n-a-id="CBMiTEST1234567890" data-n-a-ts="1796609757" data-n-a-sg="AdwtSigToken"></c-wiz>'
    )
    expect(params).toEqual({
      id: 'CBMiTEST1234567890',
      ts: 1796609757,
      sg: 'AdwtSigToken'
    })

    const decodedOk = parseGoogleNewsBatchExecuteResponse(
      ')]}\'\n\n[["wrb.fr","Fbv4je","[\\"garturlres\\",\\"https://felloai.com/grok-pricing/\\",1]",null,null,null,"generic"]]'
    )
    expect(decodedOk).toBe('https://felloai.com/grok-pricing/')

    const decodedSsrf = parseGoogleNewsBatchExecuteResponse(
      ')]}\'\n\n[["wrb.fr","Fbv4je","[\\"garturlres\\",\\"http://127.0.0.1:18610/api/v1/health\\",1]",null,null,null,"generic"]]'
    )
    expect(decodedSsrf).toBeNull()
  })

  it('splices head+tail comments on >30-comment GitHub issues and parses clean HTML fallback without nav chrome', () => {
    // 1. 高楼层 Issue (>30 评论)：保留首 15 楼 + 末 15 楼，不丢失末尾维护者结论
    const mkComment = (n: number) => ({
      author: `user_${n}`,
      text: `Comment #${n}`,
      publishedAt: '2026-12-06T00:00:00.000Z',
      url: `https://github.com/zhishile/codex-auth-helper/issues/6#issuecomment-${n}`
    })
    const head30 = Array.from({ length: 30 }, (_, i) => mkComment(i + 1))
    const tail21 = Array.from({ length: 21 }, (_, i) => mkComment(i + 31))
    const merged = mergeHeadAndTailComments(head30, tail21, 30)
    expect(merged).toHaveLength(30)
    expect(merged[0]?.text).toBe('Comment #1')
    expect(merged[14]?.text).toBe('Comment #15')
    expect(merged[15]?.text).toBe('Comment #37')
    expect(merged[29]?.text).toBe('Comment #51')

    // 2. GitHub React embeddedData HTML 降级解析（结构化作者、评论与 fallbackReason）
    const embeddedPayload = JSON.stringify({
      payload: {
        preloadedQueries: [
          {
            result: {
              data: {
                repository: {
                  issue: {
                    number: 3337,
                    state: 'OPEN',
                    title: 'WorkBuddy 100001 prompt is too long does not failover',
                    body: 'Detailed reproduction log on Magpie routing.',
                    author: { login: 'reporter1' },
                    updatedAt: '2026-12-06T12:00:00Z',
                    comments: {
                      nodes: [
                        {
                          author: { login: 'maintainer_gg' },
                          body: 'Root cause: fail=other is not retried across accounts.',
                          createdAt: '2026-12-06T13:00:00Z',
                          url: 'https://github.com/yetone/magpie/issues/3337#issuecomment-1'
                        }
                      ]
                    }
                  }
                }
              }
            }
          }
        ]
      }
    })
    const embeddedHtml = `<html><body><header>Repository navigation Issues 5k+</header><script type="application/json" data-target="react-app.embeddedData">${embeddedPayload}</script></body></html>`
    const parsedEmbedded = parseGitHubIssueHtmlFallback(embeddedHtml, {
      owner: 'yetone',
      repo: 'magpie',
      issueNumber: '3337',
      url: 'https://github.com/yetone/magpie/issues/3337',
      fallbackReason: 'api_403_ratelimit'
    })
    expect(parsedEmbedded).toMatchObject({
      ok: true,
      kind: 'github',
      author: 'reporter1',
      fetchStrategy: 'github_html_fallback',
      fallbackReason: 'api_403_ratelimit'
    })
    expect(parsedEmbedded?.content).not.toContain('Repository navigation')
    expect(parsedEmbedded?.comments[0]?.text).toContain('fail=other')

    // 3. 经典 GitHub HTML 降级：剔除导航栏/侧边栏并保留 >3500 字符正文（不再 3500 硬截断）
    const longBody = 'A'.repeat(4200) + ' MAINTAINER_FINAL_CONCLUSION'
    const classicHtml = `<html><body>
      <header>yetone / magpie Repository navigation Code Issues 5k+ Copy link</header>
      <aside class="Layout-sidebar">Assignees Labels Metadata</aside>
      <h1 class="js-issue-title">Long issue fallback test</h1>
      <div class="timeline-comment"><a class="author">op_dev</a><relative-time datetime="2026-12-06T10:00:00Z"></relative-time><div class="comment-body">${longBody}</div></div>
    </body></html>`
    const parsedClassic = parseGitHubIssueHtmlFallback(classicHtml, {
      owner: 'yetone',
      repo: 'magpie',
      issueNumber: '3337',
      url: 'https://github.com/yetone/magpie/issues/3337',
      fallbackReason: 'api_timeout_12s'
    })
    expect(parsedClassic?.ok).toBe(true)
    expect(parsedClassic?.author).toBe('op_dev')
    expect(parsedClassic?.content).toContain('MAINTAINER_FINAL_CONCLUSION')
    expect(parsedClassic?.content).not.toContain('Repository navigation')
    expect(parsedClassic?.content).not.toContain('Assignees Labels')
    expect(parsedClassic?.fetchStrategy).toBe('github_html_fallback')
    expect(parsedClassic?.fallbackReason).toBe('api_timeout_12s')
  })

  it('parses full github.com/trending HTML list, routes trending URLs, and seeds src-github-trending', () => {
    expect(GLOBAL_SEED_SOURCES.some((s) => s.id === 'src-github-trending')).toBe(true)

    expect(detectSourceRoute('https://github.com/trending')).toEqual({
      kind: 'github_trending',
      since: 'daily'
    })
    expect(detectSourceRoute('https://github.com/trending/python?since=weekly')).toEqual({
      kind: 'github_trending',
      language: 'python',
      since: 'weekly'
    })
    expect(detectSourceRoute('https://github.com/trending/developers')).toEqual({
      kind: 'webpage',
      host: 'github.com'
    })

    const sampleHtml = `
      <main>
        <article class="Box-row">
          <h2 class="h3 lh-condensed"><a href="/Niko1221/Strata">Niko1221 / Strata</a></h2>
          <p class="col-9 color-fg-muted">Big AI models on any consumer hardware</p>
          <div class="f6">
            <span itemprop="programmingLanguage">C++</span>
            <a href="/Niko1221/Strata/stargazers">55,033</a>
            <a href="/Niko1221/Strata/forks">6,352</a>
            <span class="float-sm-right">1,170 stars today</span>
          </div>
        </article>
        <article class="Box-row">
          <h2 class="h3 lh-condensed"><a href="/andrewyng/openworker">andrewyng / openworker</a></h2>
          <div class="f6">
            <span itemprop="programmingLanguage">Python</span>
            <a href="/andrewyng/openworker/stargazers">21,660</a>
            <a href="/andrewyng/openworker/forks">3,189</a>
            <span class="float-sm-right">427 stars today</span>
          </div>
        </article>
      </main>`

    const repos = parseGitHubTrendingHtml(sampleHtml, 'daily')
    expect(repos).toHaveLength(2)
    expect(repos[0]).toMatchObject({
      rank: 1,
      fullName: 'Niko1221/Strata',
      owner: 'Niko1221',
      repo: 'Strata',
      language: 'C++',
      stars: 55033,
      forks: 6352,
      periodStars: 1170,
      periodLabel: 'today'
    })
    expect(repos[1]).toMatchObject({
      rank: 2,
      fullName: 'andrewyng/openworker',
      description: '',
      language: 'Python',
      stars: 21660,
      periodStars: 427
    })
  })
})
