import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { buildApp } from '../src/app.js'
import type { Env } from '../src/config/env.js'
import { openDatabase, type Db } from '../src/infra/db/connection.js'
import { SettingsRepository } from '../src/infra/db/repositories/settings-repository.js'
import { PlatformCredentialService } from '../src/services/credentials/platform-credentials.js'
import { SecretBox } from '../src/services/credentials/crypto.js'
import { GlobalHotService } from '../src/services/hot/global-service.js'
import { IngestService } from '../src/services/ingest/service.js'
import { MonitorService } from '../src/services/monitor/service.js'

let db: Db
let app: FastifyInstance
let dataDir: string

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'goodnews-monitor-'))
  db = openDatabase(':memory:')
  const env: Env = {
    NODE_ENV: 'test',
    PORT: 3000,
    LOG_LEVEL: 'silent',
    DATA_DIR: dataDir,
    LLM_PROVIDER: 'openai-compatible',
    OPENAI_BASE_URL: '',
    OPENAI_API_KEY: '',
    OPENAI_MODEL: 'deepseek-flash'
  }
  app = buildApp(env, { db, secretBox: new SecretBox(dataDir) })
})

afterEach(async () => {
  await app.close()
  db.close()
  rmSync(dataDir, { recursive: true, force: true })
})

function seedSampleHotItems(targetDb: Db) {
  const now = new Date().toISOString()
  targetDb
    .prepare(
      `INSERT INTO global_hot_items
         (id, source_id, platform, source_name, category, title, title_key, summary, zh_brief,
          url, url_hash, content_hash, author, published_at, fetched_at, metrics_json,
          score, score_breakdown_json, matched_tags_json, triage_status, triage_method,
          drop_reason, also_reported_by_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      'gh-1',
      'src-hn-ai',
      'hackernews',
      'Hacker News AI',
      'ai',
      'Gemini 2.5 Flash Free Tier Guide',
      'gemini-2-5-flash-free-tier',
      'Details on quota and rate limits',
      'Gemini 2.5 Flash 免费额度攻略',
      'https://news.ycombinator.com/item?id=1001',
      'hash-gh-1',
      'chash-gh-1',
      'tester',
      now,
      now,
      '{}',
      78,
      '{}',
      '["Gemini"]',
      'kept',
      'rule_only',
      null,
      '[]'
    )

  targetDb
    .prepare(
      `INSERT INTO documents
         (id, source_id, platform, title, content, author, published_at, url, url_hash,
          fetched_at, last_status, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?)`
    )
    .run(
      'doc-1',
      'src-weibo-hot',
      'weibo',
      'Claude Code 工程实践分享',
      'Claude Code 并行工作区与上下文压缩细节',
      null,
      now,
      'https://s.weibo.com/weibo?q=Claude',
      'hash-doc-1',
      now,
      now
    )
}

describe('MonitorService and /api/v1/monitor', () => {
  it('exposes default status and persists updated config via API', async () => {
    const statusRes = await app.inject({ method: 'GET', url: '/api/v1/monitor/status' })
    expect(statusRes.statusCode).toBe(200)
    expect(statusRes.json()).toEqual({
      config: {
        enabled: false,
        intervalMinutes: 120,
        includeGlobal: true,
        includeDomestic: true,
        keywords: []
      },
      running: false,
      lastRunAt: null,
      nextRunAt: null,
      latestBrief: null
    })

    const updateRes = await app.inject({
      method: 'PUT',
      url: '/api/v1/monitor/config',
      headers: { origin: 'http://127.0.0.1:3000' },
      payload: {
        enabled: true,
        intervalMinutes: 60,
        keywords: ['Claude', 'Gemini', 'Claude']
      }
    })
    expect(updateRes.statusCode).toBe(200)
    const body = updateRes.json()
    expect(body.config).toEqual({
      enabled: true,
      intervalMinutes: 60,
      includeGlobal: true,
      includeDomestic: true,
      keywords: ['Claude', 'Gemini']
    })
    expect(body.nextRunAt).toBeNull()
  })

  it('generates incremental briefs, deduplicates seen URLs, and lists newest-first', async () => {
    seedSampleHotItems(db)

    const secretBox = new SecretBox(dataDir)
    const credentials = new PlatformCredentialService(db, secretBox)
    const monitor = new MonitorService({
      db,
      settings: new SettingsRepository(db),
      globalHot: new GlobalHotService(db, credentials, dataDir),
      ingest: new IngestService(db),
      autoStart: false
    })

    const first = await monitor.runNow('manual', { skipFetch: true })
    expect(first.newCount).toBe(2)
    expect(first.highlights).toHaveLength(2)
    expect(first.highlights.every((item) => item.isNew)).toBe(true)
    expect(first.summary).toContain('新增 2 条')

    const second = await monitor.runNow('manual', { skipFetch: true })
    expect(second.newCount).toBe(0)
    expect(second.highlights).toHaveLength(2)
    expect(second.highlights.every((item) => !item.isNew)).toBe(true)
    expect(second.summary).toContain('暂无新增')

    const briefsRes = await app.inject({ method: 'GET', url: '/api/v1/monitor/briefs?limit=5' })
    expect(briefsRes.statusCode).toBe(200)
    const briefs = briefsRes.json().items
    expect(briefs).toHaveLength(2)
    expect(briefs[0].id).toBe(second.id)
    expect(briefs[1].id).toBe(first.id)
  })
})
