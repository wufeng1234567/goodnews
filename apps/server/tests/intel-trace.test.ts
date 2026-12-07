import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { AuthorHistoryResult, ReadSourceResult } from '@goodnews/contracts'
import { buildApp } from '../src/app.js'
import type { Env } from '../src/config/env.js'
import { openDatabase } from '../src/infra/db/connection.js'
import { runMigrations } from '../src/infra/db/migrate.js'
import {
  filterAndRankAuthorHistoryItems,
  inferAuthorFromUrl
} from '../src/services/intel/author-history.js'
import { IntelMemoryStore } from '../src/services/intel/memory-store.js'
import { attachLinkedSources } from '../src/services/intel/source-reader-links.js'
import { classifyEvidenceStance, traceSourceUrl } from '../src/services/intel/trace-engine.js'
import { IntelTraceStore } from '../src/services/intel/trace-store.js'
import { parseFxEmbedTweetDetail } from '../src/services/x-public/fxembed-detail.js'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'goodnews-trace-test-'))
  tempDirs.push(dir)
  return dir
}

function makeTestEnv(dataDir: string): Env {
  return {
    NODE_ENV: 'test',
    PORT: 18619,
    LOG_LEVEL: 'silent',
    DATA_DIR: dataDir,
    LLM_PROVIDER: 'openai-compatible',
    OPENAI_BASE_URL: '',
    OPENAI_API_KEY: '',
    OPENAI_MODEL: 'deepseek-flash'
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('Intel nested tracing, author history, and persistent trace edges', () => {
  it('extracts parentUrl, quotedUrl, per-comment links, replyCount, and collapses water replies', async () => {
    const tweetPayload = {
      tweet: {
        id: '2129990001000000001',
        url: 'https://x.com/demo_blogger/status/2129990001000000001',
        created_at: 'Sun Dec 06 12:00:00 +0000 2026',
        replying_to: 'orig_author',
        replying_to_status: '2129990000000000001',
        author: { screen_name: 'demo_blogger', name: 'Demo Blogger' },
        text: '测试转发新教程',
        quote: {
          id: '2129990000000000002',
          url: 'https://x.com/quoted_dev/status/2129990000000000002',
          author: { screen_name: 'quoted_dev' },
          text: '原帖说明在这里'
        }
      }
    }
    const convPayload = {
      thread: [],
      replies: [
        {
          id: '2129990001000000010',
          author: { screen_name: 'debunker' },
          created_at: 'Sun Dec 06 12:15:00 +0000 2026',
          likes: 12,
          replies: 4,
          text: '@demo_blogger 实测翻车扣款 199 只退 193，看官方案例 https://github.com/example/debunk/issues/9',
          media: { photos: [{ url: 'https://pbs.twimg.com/media/DEBUNK1.png?name=orig' }] }
        },
        {
          id: '2129990001000000011',
          author: { screen_name: 'water1' },
          created_at: 'Sun Dec 06 12:16:00 +0000 2026',
          likes: 0,
          text: '@demo_blogger 6666'
        },
        {
          id: '2129990001000000012',
          author: { screen_name: 'water2' },
          created_at: 'Sun Dec 06 12:17:00 +0000 2026',
          likes: 0,
          text: '@demo_blogger mark'
        }
      ]
    }

    const detail = parseFxEmbedTweetDetail(
      tweetPayload,
      convPayload,
      'https://x.com/demo_blogger/status/2129990001000000001'
    )
    expect(detail).not.toBeNull()
    expect(detail?.parentUrl).toBe('https://x.com/orig_author/status/2129990000000000001')
    expect(detail?.quotedUrl).toBe('https://x.com/quoted_dev/status/2129990000000000002')
    expect(detail?.collapsedLowSignalCount).toBe(2)
    expect(detail?.comments).toHaveLength(1)
    expect(detail?.comments[0]).toMatchObject({
      author: 'debunker',
      replyCount: 4,
      images: ['https://pbs.twimg.com/media/DEBUNK1.png?name=orig']
    })
    expect(detail?.comments[0]?.links?.map((l) => l.url)).toEqual([
      'https://github.com/example/debunk/issues/9'
    ])
    expect(detail?.links.map((l) => l.url)).toContain('https://github.com/example/debunk/issues/9')

    // attachLinkedSources 应覆盖 quotedUrl、parentUrl 与评论区外链
    const visited: string[] = []
    const enriched = await attachLinkedSources(
      {
        ok: true,
        kind: 'x',
        platform: 'X',
        source: 'X · @demo_blogger',
        url: 'https://x.com/demo_blogger/status/2129990001000000001',
        author: 'demo_blogger',
        title: 'demo',
        publishedAt: '2026-12-06T12:00:00.000Z',
        metrics: {},
        content: 'test',
        parentUrl: detail?.parentUrl,
        quotedUrl: detail?.quotedUrl,
        comments: detail?.comments ?? [],
        links: []
      },
      {
        maxFollowLinks: 3,
        reader: async (url) => {
          visited.push(url)
          return {
            ok: true,
            kind: 'webpage',
            platform: 'Web',
            source: 'mock',
            url,
            author: null,
            title: `read:${url}`,
            publishedAt: '2026-12-06T12:20:00.000Z',
            metrics: {},
            content: 'ok',
            comments: [],
            links: []
          }
        }
      }
    )
    expect(visited).toContain('https://github.com/example/debunk/issues/9')
    expect(visited).toContain('https://x.com/quoted_dev/status/2129990000000000002')
    expect(enriched.linkedSources?.length).toBeGreaterThanOrEqual(2)
  })

  it('infers multi-platform authors and filters/ranks author history items', () => {
    expect(inferAuthorFromUrl('https://x.com/zhuxufng154415/status/2129546633742536848')).toEqual({
      platform: 'x',
      author: 'zhuxufng154415'
    })
    expect(inferAuthorFromUrl('https://github.com/yetone/magpie/issues/3337')).toEqual({
      platform: 'github',
      author: 'yetone'
    })
    expect(inferAuthorFromUrl('https://www.reddit.com/u/local_tester/submitted')).toEqual({
      platform: 'reddit',
      author: 'local_tester'
    })
    expect(inferAuthorFromUrl('https://www.v2ex.com/member/v2dev')).toEqual({
      platform: 'v2ex',
      author: 'v2dev'
    })
    expect(inferAuthorFromUrl('https://x.com/explore')).toBeNull()
    expect(inferAuthorFromUrl('https://github.com/trending')).toBeNull()

    const nowIso = new Date().toISOString()
    const filtered = filterAndRankAuthorHistoryItems(
      [
        {
          id: '1',
          platform: 'x',
          author: 'demo',
          postType: 'original',
          title: '今天分享 0 刀 Ultra 退款教程',
          summary: '先付 199 等退款',
          url: 'https://x.com/demo/status/1',
          publishedAt: nowIso,
          metrics: { likes: 50 }
        },
        {
          id: '2',
          platform: 'x',
          author: 'demo',
          postType: 'original',
          title: '今天吃了个汉堡',
          summary: '日常打卡',
          url: 'https://x.com/demo/status/2',
          publishedAt: nowIso,
          metrics: { likes: 200 }
        }
      ],
      { q: '退款 教程', timeRange: '30d', limit: 10 }
    )
    expect(filtered.totalMatched).toBe(1)
    expect(filtered.items[0]?.id).toBe('1')
    expect(filtered.items[0]?.matchedKeywords).toEqual(['退款', '教程'])
  })

  it('runs budgeted recursive traceSourceUrl, persists edges, and emits repeat-encounter warnings', async () => {
    const dir = makeTempDir()
    const db = openDatabase(join(dir, 'trace.db'))
    runMigrations(db)
    const traceStore = new IntelTraceStore(db)
    const memoryStore = new IntelMemoryStore(db)

    expect(classifyEvidenceStance('实测翻车扣了 199 只退 193', '退款').stance).toBe('contradicts')
    expect(classifyEvidenceStance('亲测有效已到账').stance).toBe('supports')
    expect(classifyEvidenceStance('转发围观一下').stance).toBe('context')

    const mockPages: Record<string, ReadSourceResult> = {
      'https://x.com/shill_op/status/100': {
        ok: true,
        kind: 'x',
        platform: 'X',
        source: 'X · @shill_op',
        url: 'https://x.com/shill_op/status/100',
        author: 'shill_op',
        title: '0 刀白嫖教程',
        publishedAt: '2026-12-06T12:00:00.000Z',
        metrics: { likes: 120, comments: 40 },
        content: '下载脚本先付 199 等退款',
        quotedUrl: 'https://x.com/orig_src/status/90',
        collapsedLowSignalCount: 15,
        comments: [
          {
            author: 'victim1',
            text: '实测翻车，钱扣了 199 只退 193，看报错详情 https://github.com/demo/proof/issues/7',
            publishedAt: '2026-12-06T12:20:00.000Z',
            score: 18,
            url: 'https://x.com/victim1/status/101',
            replyCount: 5,
            images: ['https://pbs.twimg.com/media/VICTIM1.jpg'],
            links: [{ text: 'proof#7', url: 'https://github.com/demo/proof/issues/7' }]
          }
        ],
        links: []
      },
      'https://x.com/orig_src/status/90': {
        ok: true,
        kind: 'x',
        platform: 'X',
        source: 'X · @orig_src',
        url: 'https://x.com/orig_src/status/90',
        author: 'orig_src',
        title: '原帖说明',
        publishedAt: '2026-12-05T10:00:00.000Z',
        metrics: { likes: 30 },
        content: '原始实验记录',
        comments: [],
        links: []
      },
      'https://x.com/victim1/status/101': {
        ok: true,
        kind: 'x',
        platform: 'X',
        source: 'X · @victim1',
        url: 'https://x.com/victim1/status/101',
        author: 'victim1',
        title: '翻车账单',
        publishedAt: '2026-12-06T12:20:00.000Z',
        metrics: { likes: 18 },
        content: '实测翻车，钱扣了 199 只退 193，而且封号风险极高',
        images: ['https://pbs.twimg.com/media/VICTIM1.jpg'],
        comments: [
          {
            author: 'victim2',
            text: '我也是，扣费后只退了 193，慎入',
            publishedAt: '2026-12-06T12:30:00.000Z',
            score: 6
          }
        ],
        links: [{ text: 'proof#7', url: 'https://github.com/demo/proof/issues/7' }]
      },
      'https://github.com/demo/proof/issues/7': {
        ok: true,
        kind: 'github',
        platform: 'GitHub',
        source: 'GitHub · demo/proof #7',
        url: 'https://github.com/demo/proof/issues/7',
        author: 'auditor',
        title: '汇率差与退款失败复现',
        publishedAt: '2026-12-06T12:25:00.000Z',
        metrics: { comments: 2 },
        content: '确认存在汇损与退款失败案例',
        comments: [],
        links: []
      }
    }

    const mockHistory = async (): Promise<AuthorHistoryResult> => ({
      ok: true,
      platform: 'x',
      author: 'shill_op',
      authorName: 'Shill OP',
      profileUrl: 'https://x.com/shill_op',
      totalScanned: 12,
      totalMatched: 1,
      timeRange: '90d',
      query: '退款',
      items: [
        {
          id: '88',
          platform: 'x',
          author: 'shill_op',
          postType: 'original',
          title: '上个月 0 刀 Pro 教程（已失效）',
          summary: '很多人反馈锁模型用不了，已失效',
          url: 'https://x.com/shill_op/status/88',
          publishedAt: '2026-11-28T08:00:00.000Z',
          metrics: { likes: 90 }
        }
      ]
    })

    const trace1 = await traceSourceUrl(
      {
        url: 'https://x.com/shill_op/status/100',
        focusQuery: '退款 翻车',
        maxDepth: 2,
        maxBranches: 4,
        expandCommentBranches: 1,
        includeParent: true,
        includeCommentLinks: true,
        includeAuthorHistory: true,
        saveEdges: true
      },
      {
        db,
        memoryStore,
        traceStore,
        readSourceFn: async (url) => {
          const hit = mockPages[url]
          if (!hit) {
            return {
              ok: false,
              kind: 'webpage',
              platform: 'Web',
              source: 'mock',
              url,
              author: null,
              title: null,
              publishedAt: null,
              metrics: {},
              content: null,
              comments: [],
              links: [],
              error: 'not found'
            }
          }
          return hit
        },
        fetchAuthorHistoryFn: mockHistory
      }
    )

    expect(trace1.ok).toBe(true)
    expect(trace1.summary.riskLevel).toBe('high')
    expect(trace1.summary.collapsedLowSignalComments).toBeGreaterThanOrEqual(15)
    expect(trace1.summary.contradictIds.length).toBeGreaterThanOrEqual(2)
    expect(trace1.nodes.some((n) => n.relation === 'quote')).toBe(true)
    expect(trace1.nodes.some((n) => n.relation === 'comment_branch')).toBe(true)
    expect(trace1.nodes.some((n) => n.relation === 'author_history')).toBe(true)
    expect(trace1.nodes.some((n) => n.url === 'https://github.com/demo/proof/issues/7')).toBe(true)
    expect(trace1.edges.length).toBeGreaterThanOrEqual(3)
    expect(traceStore.count()).toBeGreaterThanOrEqual(3)

    // 再次遇到同一博主的新帖时，priorWarnings 应立即弹出过往反驳/翻车记录
    const prior = traceStore.getPriorWarningsForUrlOrAuthor(
      'https://x.com/shill_op/status/999',
      'shill_op'
    )
    expect(prior.length).toBeGreaterThan(0)
    expect(prior[0]?.stance).toBe('contradicts')

    db.close()
  })

  it('exposes /api/v1/intel/trace-edges and diagnostics traceEdges count via Fastify app', async () => {
    const dir = makeTempDir()
    const app = buildApp(makeTestEnv(dir))
    await app.ready()

    const edgesRes = await app.inject({
      method: 'GET',
      url: '/api/v1/intel/trace-edges?author=demo_blogger&limit=10',
      headers: { host: '127.0.0.1:18619' }
    })
    expect(edgesRes.statusCode).toBe(200)
    expect(edgesRes.json()).toEqual({ items: [] })

    const diagRes = await app.inject({
      method: 'GET',
      url: '/api/v1/intel/diagnostics',
      headers: { host: '127.0.0.1:18619' }
    })
    expect(diagRes.statusCode).toBe(200)
    expect(typeof diagRes.json().counts.traceEdges).toBe('number')

    await app.close()
  })
})
