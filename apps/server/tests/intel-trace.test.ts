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
import {
  buildReputationLookupFromDb,
  extractTrackableDomain,
  querySourceReputation
} from '../src/services/intel/reputation.js'
import { attachLinkedSources } from '../src/services/intel/source-reader-links.js'
import {
  classifyEvidenceStance,
  isOfficialHelpOrDocsUrl,
  traceSourceUrl
} from '../src/services/intel/trace-engine.js'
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

  it('exposes /api/v1/intel/trace-edges, /api/v1/intel/reputation, and diagnostics traceEdges count via Fastify app', async () => {
    const dir = makeTempDir()
    const db = openDatabase(':memory:')
    runMigrations(db)
    const traceStore = new IntelTraceStore(db)
    const app = buildApp(makeTestEnv(dir), { db })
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

    const emptyRepRes = await app.inject({
      method: 'GET',
      url: '/api/v1/intel/reputation?tier=caution&limit=10',
      headers: { host: '127.0.0.1:18619' }
    })
    expect(emptyRepRes.statusCode).toBe(200)
    expect(emptyRepRes.json()).toEqual({
      items: [],
      summary: { totalTracked: 0, cautionCount: 0, trustedCount: 0 }
    })

    // 写入证据边后通过 HTTP 接口验证 author / domain / tier 筛选
    traceStore.upsertEdges([
      {
        sessionId: 'http_s1',
        rootUrl: 'https://x.com/route_shill/status/1',
        parentUrl: 'https://x.com/route_shill/status/1',
        childUrl: 'https://x.com/victim/status/2',
        relation: 'comment_branch',
        stance: 'contradicts',
        author: 'route_shill',
        note: 'HTTP 路由测试翻车警告'
      },
      {
        sessionId: 'http_s2',
        rootUrl: 'https://spam-route.example/post-1',
        parentUrl: 'https://spam-route.example/post-1',
        childUrl: 'https://x.com/victim/status/3',
        relation: 'comment_branch',
        stance: 'contradicts',
        author: null,
        note: '垃圾站扣费风险'
      }
    ])

    const repByAuthor = await app.inject({
      method: 'GET',
      url: '/api/v1/intel/reputation?author=@route_shill&tier=caution&limit=5',
      headers: { host: '127.0.0.1:18619' }
    })
    expect(repByAuthor.statusCode).toBe(200)
    expect(repByAuthor.json().items).toHaveLength(1)
    expect(repByAuthor.json().items[0]).toMatchObject({
      key: 'author:route_shill',
      tier: 'caution',
      latestWarning: 'HTTP 路由测试翻车警告'
    })
    expect(repByAuthor.json().summary).toMatchObject({
      totalTracked: 2,
      cautionCount: 2,
      trustedCount: 0
    })

    const repByDomain = await app.inject({
      method: 'GET',
      url: '/api/v1/intel/reputation?domain=spam-route.example',
      headers: { host: '127.0.0.1:18619' }
    })
    expect(repByDomain.statusCode).toBe(200)
    expect(repByDomain.json().items.map((i: { key: string }) => i.key)).toEqual([
      'domain:spam-route.example'
    ])

    await app.close()
  })

  it('neutralizes official help/docs policy terms while preserving explicit debunks and normal contradictions', async () => {
    expect(isOfficialHelpOrDocsUrl('https://support.google.com/googleplay/answer/6319938')).toBe(true)
    expect(isOfficialHelpOrDocsUrl('https://support.apple.com/en-us/118223')).toBe(true)
    expect(isOfficialHelpOrDocsUrl('https://support.github.com/request')).toBe(true)
    expect(isOfficialHelpOrDocsUrl('https://support.microsoft.com/en-us/account')).toBe(true)
    expect(isOfficialHelpOrDocsUrl('https://help.openai.com/en/articles/12345')).toBe(true)
    expect(isOfficialHelpOrDocsUrl('https://docs.anthropic.com/en/docs/welcome')).toBe(true)
    expect(isOfficialHelpOrDocsUrl('https://developer.mozilla.org/en-US/docs/Web/API')).toBe(true)
    expect(isOfficialHelpOrDocsUrl('https://developers.cloudflare.com/workers/')).toBe(true)
    expect(isOfficialHelpOrDocsUrl('https://learn.microsoft.com/en-us/azure/')).toBe(true)
    expect(isOfficialHelpOrDocsUrl('https://doc.rust-lang.org/book/')).toBe(true)
    expect(isOfficialHelpOrDocsUrl('https://platform.openai.com/docs/overview')).toBe(true)
    expect(isOfficialHelpOrDocsUrl('https://roadmap.sh/rust')).toBe(true)

    expect(isOfficialHelpOrDocsUrl('https://x.com/victim/status/100')).toBe(false)
    expect(isOfficialHelpOrDocsUrl('https://github.com/demo/proof/issues/7')).toBe(false)
    expect(isOfficialHelpOrDocsUrl('https://scam-blog.example/refund')).toBe(false)
    expect(isOfficialHelpOrDocsUrl(null)).toBe(false)

    // 官方帮助页包含中性政策词（charged/refund/error/failed/suspended/banned/not working）应判为 context
    const helpRes = classifyEvidenceStance(
      'Learn about Google Play refunds: if you were charged for an order, payment failed, or your account was suspended or banned and not working, review this error policy.',
      'refund',
      'https://support.google.com/googleplay/answer/6319938'
    )
    expect(helpRes).toEqual({
      stance: 'context',
      reason: '官方帮助/文档说明（中立参考）'
    })

    // 官方文档明确声明废弃/辟谣/欺诈/停服时仍判为 contradicts
    expect(
      classifyEvidenceStance(
        'Notice: this legacy endpoint is deprecated and will stop responding.',
        null,
        'https://platform.openai.com/docs/deprecations'
      ).stance
    ).toBe('contradicts')
    expect(
      classifyEvidenceStance(
        '官方辟谣：此类低价代充属于 scam 骗局，切勿轻信。',
        null,
        'https://support.google.com/googleplay/answer/9999999'
      ).stance
    ).toBe('contradicts')
    expect(
      classifyEvidenceStance(
        '该接口已停止服务，请迁移至新版本。',
        null,
        'https://docs.anthropic.com/en/docs/legacy'
      ).stance
    ).toBe('contradicts')

    // 普通评论或非官方文档含 charged / 扣了 仍判为 contradicts
    expect(
      classifyEvidenceStance(
        'I got charged $199 right away and refund failed!',
        'refund',
        'https://x.com/victim1/status/123'
      ).stance
    ).toBe('contradicts')
    expect(classifyEvidenceStance('实测直接扣了 199 块，退不回来', '退款').stance).toBe('contradicts')

    // 端到端溯源：即使评论反驳并附带 support.google.com 外链，该官方帮助节点也应保持 context
    const trace = await traceSourceUrl(
      {
        url: 'https://x.com/promo_op/status/500',
        focusQuery: 'refund',
        maxDepth: 1,
        maxBranches: 4,
        expandCommentBranches: 0,
        includeParent: false,
        includeCommentLinks: true,
        includeAuthorHistory: false,
        saveEdges: false
      },
      {
        readSourceFn: async (url): Promise<ReadSourceResult> => {
          if (url === 'https://x.com/promo_op/status/500') {
            return {
              ok: true,
              kind: 'x',
              platform: 'X',
              source: 'X · @promo_op',
              url,
              author: 'promo_op',
              title: 'Play 订阅退款规则分享',
              publishedAt: '2026-12-06T12:00:00.000Z',
              metrics: { likes: 20 },
              content: '官方说明见下方链接',
              comments: [
                {
                  author: 'tester1',
                  text: '注意看规则，实测扣了手续费 https://support.google.com/googleplay/answer/6319938',
                  publishedAt: '2026-12-06T12:10:00.000Z',
                  score: 5,
                  links: [
                    {
                      text: 'Google Play Refund Policy',
                      url: 'https://support.google.com/googleplay/answer/6319938'
                    }
                  ]
                }
              ],
              links: [
                {
                  text: 'Docs Reference',
                  url: 'https://docs.anthropic.com/en/docs/billing'
                }
              ]
            }
          }
          if (url === 'https://support.google.com/googleplay/answer/6319938') {
            return {
              ok: true,
              kind: 'webpage',
              platform: 'Web',
              source: 'support.google.com',
              url,
              author: null,
              title: 'Learn about refunds on Google Play',
              publishedAt: null,
              metrics: {},
              content:
                'If you were charged for an item you did not mean to buy, request a refund. If a payment failed or shows an error, check your billing profile.',
              comments: [],
              links: []
            }
          }
          return {
            ok: true,
            kind: 'webpage',
            platform: 'Web',
            source: 'docs.anthropic.com',
            url,
            author: null,
            title: 'Billing & payment errors',
            publishedAt: null,
            metrics: {},
            content: 'Troubleshooting failed payments and suspended API keys.',
            comments: [],
            links: []
          }
        }
      }
    )

    expect(trace.ok).toBe(true)
    const helpNode = trace.nodes.find(
      (n) => n.url === 'https://support.google.com/googleplay/answer/6319938'
    )
    expect(helpNode).toBeDefined()
    expect(helpNode?.stance).toBe('context')
    expect(helpNode?.stanceReason).toBe('官方帮助/文档说明（中立参考）')
    expect(trace.summary.contradictIds).not.toContain(helpNode?.id)

    const docsNode = trace.nodes.find((n) => n.url === 'https://docs.anthropic.com/en/docs/billing')
    expect(docsNode).toBeDefined()
    expect(docsNode?.stance).toBe('context')
    expect(docsNode?.stanceReason).toBe('官方帮助/文档说明（中立参考）')
  })

  it('aggregates real-time source reputation ledger and builds O(1) lookup without tainting generic platforms', () => {
    // 1. 兼容未迁移（缺表）的测试库，优雅返回空结果
    const emptyDir = makeTempDir()
    const rawDb = openDatabase(join(emptyDir, 'empty.db'))
    expect(querySourceReputation(rawDb)).toEqual({
      items: [],
      summary: { totalTracked: 0, cautionCount: 0, trustedCount: 0 }
    })
    expect(buildReputationLookupFromDb(rawDb)({ author: 'anyone', url: 'https://example.org' })).toBeNull()
    rawDb.close()

    // 2. 写入多维度证据边并验证聚合、打分、分层、平台排除与筛选
    const dir = makeTempDir()
    const db = openDatabase(join(dir, 'reputation.db'))
    runMigrations(db)
    const traceStore = new IntelTraceStore(db)

    // 验证通用平台/官方帮助域名均被排除
    for (const excluded of [
      'https://x.com/shill_op/status/1',
      'https://twitter.com/shill_op/status/1',
      'https://t.co/abc',
      'https://old.reddit.com/r/LocalLLaMA/comments/1',
      'https://github.com/demo/repo',
      'https://gist.github.com/demo/123',
      'https://news.ycombinator.com/item?id=1',
      'https://v2ex.com/t/1',
      'https://t.me/channel/1',
      'https://linux.do/t/topic/1',
      'https://nodeseek.com/post-1',
      'https://youtube.com/watch?v=1',
      'https://youtu.be/1',
      'https://bilibili.com/video/BV1',
      'https://zhihu.com/question/1',
      'https://support.google.com/googleplay/answer/6319938'
    ]) {
      expect(extractTrackableDomain(excluded)).toBeNull()
    }
    expect(extractTrackableDomain('https://www.scam-deals.example/post-1')).toBe('scam-deals.example')

    const longWarning = `最新翻车警告：${'该教程实测扣款后拒退且存在封号风险，请勿尝试。'.repeat(10)}`
    expect(longWarning.length).toBeGreaterThan(160)

    // 先写入较早的反驳记录
    traceStore.upsertEdges([
      {
        sessionId: 'sess_old',
        rootUrl: 'https://x.com/Bad_Blogger/status/100',
        parentUrl: 'https://x.com/Bad_Blogger/status/100',
        childUrl: 'https://github.com/demo/proof/issues/1',
        relation: 'comment_link',
        stance: 'contradicts',
        author: '@Bad_Blogger',
        childTitle: '旧翻车记录',
        note: '旧翻车：扣费 99 未退款'
      },
      {
        sessionId: 'sess_good',
        rootUrl: 'https://x.com/TrustedDev/status/200',
        parentUrl: 'https://x.com/TrustedDev/status/200',
        childUrl: 'https://x.com/verifier1/status/201',
        relation: 'comment_branch',
        stance: 'supports',
        author: 'TrustedDev',
        note: '实测可用'
      },
      {
        sessionId: 'sess_good',
        rootUrl: 'https://x.com/TrustedDev/status/202',
        parentUrl: 'https://x.com/TrustedDev/status/202',
        childUrl: 'https://x.com/verifier2/status/203',
        relation: 'comment_branch',
        stance: 'supports',
        author: '@trusteddev',
        note: '成功复现'
      },
      {
        sessionId: 'sess_neutral',
        rootUrl: 'https://x.com/NeutralGuy/status/300',
        parentUrl: 'https://x.com/NeutralGuy/status/300',
        childUrl: 'https://support.google.com/googleplay/answer/6319938',
        relation: 'post_link',
        stance: 'context',
        author: 'NeutralGuy',
        note: '官方帮助/文档说明（中立参考）'
      },
      // 独立垃圾站域名（root_url 归因，去 www. 合并）
      {
        sessionId: 'sess_domain_bad',
        rootUrl: 'https://www.scam-deals.example/free-pro-1',
        parentUrl: 'https://www.scam-deals.example/free-pro-1',
        childUrl: 'https://x.com/victim_a/status/401',
        relation: 'comment_branch',
        stance: 'contradicts',
        author: null,
        childTitle: '实测扣费翻车',
        note: '站点诱导填写信用卡并扣费'
      },
      {
        sessionId: 'sess_domain_bad',
        rootUrl: 'https://scam-deals.example/free-pro-2',
        parentUrl: 'https://scam-deals.example/free-pro-2',
        childUrl: 'https://x.com/victim_b/status/402',
        relation: 'comment_branch',
        stance: 'contradicts',
        author: null,
        childTitle: '再次翻车',
        note: '二次复现扣费失败'
      },
      // 从 X 外链指向的独立域名（child_url 归因，单次 contradicts score = -22 <= -18 -> caution）
      {
        sessionId: 'sess_domain_child',
        rootUrl: 'https://x.com/random_shill/status/500',
        parentUrl: 'https://x.com/random_shill/status/500',
        childUrl: 'https://garbage-promo.example/vip',
        relation: 'post_link',
        stance: 'contradicts',
        author: null,
        childTitle: '高风险外链站',
        note: null
      },
      // 独立高质量教程站（2 次 supports -> trusted）
      {
        sessionId: 'sess_domain_good',
        rootUrl: 'https://indie-handbook.example/rust-guide',
        parentUrl: 'https://indie-handbook.example/rust-guide',
        childUrl: 'https://x.com/reader1/status/601',
        relation: 'comment_branch',
        stance: 'supports',
        author: null,
        note: '亲测有效，步骤清晰'
      },
      {
        sessionId: 'sess_domain_good',
        rootUrl: 'https://indie-handbook.example/rust-guide-2',
        parentUrl: 'https://indie-handbook.example/rust-guide-2',
        childUrl: 'https://x.com/reader2/status/602',
        relation: 'comment_branch',
        stance: 'supports',
        author: null,
        note: '已复现验证通过'
      }
    ])

    // 显式拉大时间戳，验证最新一条 contradicts 边成为 latestWarning 且截断至 <= 160 字符
    db.prepare(`UPDATE intel_trace_edges SET updated_at = '2026-12-01T00:00:00.000Z' WHERE session_id = 'sess_old'`).run()
    traceStore.upsertEdges([
      {
        sessionId: 'sess_new',
        rootUrl: 'https://x.com/bad_blogger/status/101',
        parentUrl: 'https://x.com/bad_blogger/status/101',
        childUrl: 'https://x.com/victim_c/status/102',
        relation: 'comment_branch',
        stance: 'contradicts',
        author: 'bad_blogger',
        childTitle: '最新翻车帖',
        note: longWarning
      }
    ])

    const all = querySourceReputation(db)
    // 绝不把 x.com / github.com / support.google.com 误归为域名条目
    const domainLabels = all.items.filter((i) => i.kind === 'domain').map((i) => i.label)
    expect(domainLabels).not.toContain('x.com')
    expect(domainLabels).not.toContain('github.com')
    expect(domainLabels).not.toContain('support.google.com')
    expect(domainLabels).toEqual(
      expect.arrayContaining(['scam-deals.example', 'garbage-promo.example', 'indie-handbook.example'])
    )

    // 默认排序应把 caution 排在 trusted 之前，trusted 排在 neutral 之前
    const firstTrustedIdx = all.items.findIndex((i) => i.tier === 'trusted')
    const lastCautionIdx = all.items.map((i) => i.tier).lastIndexOf('caution')
    const firstNeutralIdx = all.items.findIndex((i) => i.tier === 'neutral')
    expect(lastCautionIdx).toBeGreaterThanOrEqual(0)
    expect(firstTrustedIdx).toBeGreaterThan(lastCautionIdx)
    expect(firstNeutralIdx).toBeGreaterThan(firstTrustedIdx)

    // 多次翻车作者归为 caution，大小写/前导 @ 归并，保留原始展示名与截断后的 latestWarning
    const badAuthor = querySourceReputation(db, { author: '@BAD_BLOGGER' })
    expect(badAuthor.items).toHaveLength(1)
    expect(badAuthor.items[0]).toMatchObject({
      key: 'author:bad_blogger',
      kind: 'author',
      label: 'Bad_Blogger',
      tier: 'caution',
      contradictsCount: 2,
      supportsCount: 0,
      contextCount: 0,
      totalEdges: 2,
      score: -44
    })
    expect(badAuthor.items[0]?.latestWarning?.startsWith('最新翻车警告：')).toBe(true)
    expect((badAuthor.items[0]?.latestWarning?.length ?? 0)).toBeLessThanOrEqual(160)

    // 多次实证支持作者归为 trusted
    const goodAuthor = querySourceReputation(db, { author: 'trusteddev' })
    expect(goodAuthor.items).toHaveLength(1)
    expect(goodAuthor.items[0]).toMatchObject({
      key: 'author:trusteddev',
      kind: 'author',
      label: 'TrustedDev',
      tier: 'trusted',
      supportsCount: 2,
      contradictsCount: 0,
      score: 24,
      latestWarning: null
    })

    // 按 domain、url、tier、limit 过滤准确
    const byDomain = querySourceReputation(db, { domain: 'WWW.Scam-Deals.Example' })
    expect(byDomain.items).toHaveLength(1)
    expect(byDomain.items[0]).toMatchObject({
      key: 'domain:scam-deals.example',
      kind: 'domain',
      tier: 'caution',
      contradictsCount: 2,
      score: -44
    })

    const byXUrl = querySourceReputation(db, { url: 'https://x.com/bad_blogger/status/999999' })
    expect(byXUrl.items.map((i) => i.key)).toEqual(['author:bad_blogger'])

    const byIndieUrl = querySourceReputation(db, { url: 'https://indie-handbook.example/another-page' })
    expect(byIndieUrl.items.map((i) => i.key)).toEqual(['domain:indie-handbook.example'])
    expect(byIndieUrl.items[0]?.tier).toBe('trusted')

    const onlyCaution = querySourceReputation(db, { tier: 'caution' })
    expect(onlyCaution.items.length).toBe(3)
    expect(onlyCaution.items.every((i) => i.tier === 'caution')).toBe(true)
    expect(onlyCaution.summary.cautionCount).toBe(3)
    expect(onlyCaution.summary.trustedCount).toBe(2)

    const limited = querySourceReputation(db, { limit: 2 })
    expect(limited.items).toHaveLength(2)

    // child_title 回退为 latestWarning（当 note 为 null 时）
    const childOnlyDomain = querySourceReputation(db, { domain: 'garbage-promo.example' })
    expect(childOnlyDomain.items[0]?.tier).toBe('caution')
    expect(childOnlyDomain.items[0]?.latestWarning).toBe('高风险外链站')

    // O(1) lookup 闭包：优先匹配作者，其次由 URL 推断作者或匹配非平台域名，绝不误伤通用平台
    const lookup = buildReputationLookupFromDb(db)
    expect(
      lookup({ author: '@bad_blogger', url: 'https://indie-handbook.example/rust-guide' })?.key
    ).toBe('author:bad_blogger')
    expect(
      lookup({ author: null, url: 'https://x.com/TrustedDev/status/888' })?.key
    ).toBe('author:trusteddev')
    expect(
      lookup({ author: 'unknown_writer', url: 'https://www.scam-deals.example/deal-3' })?.key
    ).toBe('domain:scam-deals.example')
    expect(
      lookup({ author: 'unknown_user', url: 'https://x.com/unknown_user/status/777' })
    ).toBeNull()
    expect(
      lookup({ author: null, url: 'https://github.com/unknown-org/repo' })
    ).toBeNull()

    db.close()
  })
})
