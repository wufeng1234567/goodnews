import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import type { Env } from '../src/config/env.js'
import { openDatabase } from '../src/infra/db/connection.js'
import { SecretBox } from '../src/services/credentials/crypto.js'
import { PlatformCredentialService } from '../src/services/credentials/platform-credentials.js'
import { XAccountService } from '../src/services/credentials/x-accounts.js'
import { IntelFeedbackService } from '../src/services/intel/feedback-service.js'
import { compactShortEnQuery } from '../src/services/search/planner.js'

const tempDirs: string[] = []
const ORIGIN = 'http://127.0.0.1:18620'

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'goodnews-intel-'))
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

describe('intel diagnostics, tweet read validation & feedback self-iteration (Phase 92)', () => {
  it('runs v21 migration, creates/lists/updates intel feedback, and exposes anonymized diagnostics', async () => {
    const dir = makeTempDir()
    const db = openDatabase(':memory:')
    const secretBox = new SecretBox(dir)
    const app = buildApp(makeTestEnv(dir), { db, secretBox })

    try {
      const legacyCreds = new PlatformCredentialService(db, secretBox)
      const xAccounts = new XAccountService(db, secretBox, legacyCreds, dir)
      const acct = xAccounts.create({
        label: 'Secret Personal Slot',
        role: 'main',
        email: 'private_should_never_leak@example.com',
        cookie: `auth_token=${['mock', 'auth', '123456'].join('_')}; ct0=${['mock', 'csrf', '654321'].join('_')}`
      })
      db.prepare('UPDATE x_accounts SET handle = ? WHERE id = ?').run('private_handle_xyz', acct.id)

      db.prepare(
        `INSERT INTO keyword_searches (id, query, scope, intent, summary, item_count, method_count, report_json, created_at)
         VALUES (?, ?, 'overseas', 'deals', 'test', 2, 1, ?, ?)`
      ).run(
        'ks-diag-1',
        'Gemini student plan free',
        JSON.stringify({
          timeRange: '24h',
          items: [{ channel: 'x' }, { channel: 'web' }],
          channelStats: [
            { channel: 'x', status: 'ok', count: 1 },
            { channel: 'reddit', status: 'failed', count: 0 }
          ]
        }),
        new Date().toISOString()
      )

      const createdRes = await app.inject({
        method: 'POST',
        url: '/api/v1/intel/feedback',
        headers: { origin: ORIGIN },
        payload: {
          query: 'Gemini student plan free',
          hostAgent: 'antigravity',
          intent: 'deals',
          usedTools: ['goodnews_search', 'goodnews_read_x_tweet'],
          recallCount: 4,
          qualityScore: 3,
          gaps: ['缺少中文实操博主最新状态'],
          suggestions: ['补充 2 位中文羊毛博主并优化短词拆分'],
          appliedActions: ['导入推荐列表中的 @dotey']
        }
      })
      expect(createdRes.statusCode).toBe(200)
      const created = createdRes.json()
      expect(created.status).toBe('open')
      expect(created.hostAgent).toBe('antigravity')
      expect(created.gaps).toEqual(['缺少中文实操博主最新状态'])

      const diagRes = await app.inject({ method: 'GET', url: '/api/v1/intel/diagnostics' })
      expect(diagRes.statusCode).toBe(200)
      const diagText = diagRes.body
      expect(diagText).not.toContain('private_handle_xyz')
      expect(diagText).not.toContain('private_should_never_leak')

      const diag = diagRes.json()
      expect(diag.xAccountsSummary).toMatchObject({ total: 1, ready: 1, suspended: 0 })
      expect(diag.recentSearches[0]).toMatchObject({
        id: 'ks-diag-1',
        xCount: 1,
        failedChannels: ['reddit']
      })
      expect(diag.feedbackSummary).toMatchObject({ openCount: 1, appliedCount: 0 })

      const listOpen = await app.inject({
        method: 'GET',
        url: '/api/v1/intel/feedback?status=open&limit=10'
      })
      expect(listOpen.statusCode).toBe(200)
      expect(listOpen.json().items).toHaveLength(1)

      const patchRes = await app.inject({
        method: 'PATCH',
        url: `/api/v1/intel/feedback/${created.id}`,
        headers: { origin: ORIGIN },
        payload: {
          status: 'applied',
          appliedActions: ['导入推荐列表中的 @dotey', '已在 x-channel-fallback 增加无引号拆分']
        }
      })
      expect(patchRes.statusCode).toBe(200)
      expect(patchRes.json().status).toBe('applied')
      expect(patchRes.json().appliedActions).toHaveLength(2)

      const invalidTweetRes = await app.inject({
        method: 'POST',
        url: '/api/v1/intel/read-x-tweet',
        headers: { origin: ORIGIN },
        payload: { url: 'https://example.com/not-a-tweet' }
      })
      expect(invalidTweetRes.statusCode).toBe(400)

      // 验证 syncTweetMetrics 能将深读到的最新互动数回写至 x_blogger_posts
      db.prepare(
        `INSERT INTO x_blogger_posts (
           id, tweet_id, mode, blogger_handle, post_type, title, summary, url, url_hash,
           published_at, fetched_at, metrics_json
         ) VALUES (?, ?, 'tracked', 'zhuxufng154415', 'original', 'T', 'S', ?, 'h1', ?, ?, ?)`
      ).run(
        'post-sync-1',
        '2128866250097045975',
        'https://x.com/zhuxufng154415/status/2128866250097045975',
        '2026-12-05T00:00:00.000Z',
        '2026-12-05T01:00:00.000Z',
        JSON.stringify({ likes: 513, retweets: 69, replies: 10 })
      )
      const fbService = new IntelFeedbackService(
        db,
        { listBloggers: () => [] } as never,
        { getPublic: () => ({ mode: 'zero_login', indexProvider: 'none', hasIndexApiKey: false, allowLocalCookieFallback: false }) } as never,
        { getOverview: () => ({ summary: { total: 0, ready: 0, suspended: 0, expired: 0, cooldown: 0 } }) } as never
      )
      const syncedCount = fbService.syncTweetMetrics('2128866250097045975', {
        likes: 601,
        retweets: 88,
        comments: 158
      })
      expect(syncedCount).toBe(1)
      const syncedRow = db
        .prepare('SELECT metrics_json FROM x_blogger_posts WHERE id = ?')
        .get('post-sync-1') as { metrics_json: string }
      expect(JSON.parse(syncedRow.metrics_json)).toMatchObject({
        likes: 601,
        retweets: 88,
        replies: 158
      })
      expect(compactShortEnQuery('free claude github', 'claude')).toBe('free claude')

      // 诊断仅把 lastStatus === 'failed' 计入 failedHandles，无新推的 'empty' 归入 emptyHandles
      const diagService = new IntelFeedbackService(
        db,
        {
          listBloggers: () => ({
            items: [
              { handle: 'dotey', enabled: true, lastFetchedAt: new Date().toISOString(), lastStatus: 'ok' },
              { handle: 'karpathy', enabled: true, lastFetchedAt: new Date().toISOString(), lastStatus: 'empty' },
              { handle: 'broken_bot', enabled: true, lastFetchedAt: new Date().toISOString(), lastStatus: 'failed' }
            ]
          })
        } as never,
        { getPublic: () => ({ mode: 'zero_login', indexProvider: 'none', hasIndexApiKey: false, allowLocalCookieFallback: false }) } as never,
        { getOverview: () => ({ summary: { total: 0, ready: 0, suspended: 0, expired: 0, cooldown: 0 } }) } as never
      )
      const diagSnap = diagService.getDiagnostics()
      expect(diagSnap.xBloggers.failedCount).toBe(1)
      expect(diagSnap.xBloggers.failedHandles).toEqual(['@broken_bot'])
      expect(diagSnap.xBloggers.emptyCount).toBe(1)
      expect(diagSnap.xBloggers.emptyHandles).toEqual(['@karpathy'])
    } finally {
      await app.close()
      db.close()
    }
  })
})
