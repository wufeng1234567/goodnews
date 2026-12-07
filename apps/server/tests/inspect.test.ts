import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { buildApp } from '../src/app.js'
import type { Env } from '../src/config/env.js'
import { openDatabase, type Db } from '../src/infra/db/connection.js'
import { SecretBox } from '../src/services/credentials/crypto.js'
import {
  InspectService,
  extractGithubRepoFromUrl,
  extractInspectQuery,
  inferSentiment,
  isInspectNoteRelevant,
  type InspectHelpers
} from '../src/services/inspect/service.js'
import type { LlmClient } from '../src/services/llm/client.js'

let db: Db
let app: FastifyInstance
let dataDir: string

const sampleHelpers: InspectHelpers = {
  readPage: vi.fn(async (url: string) => ({
    title: 'Example AI Free Plan',
    url,
    publishedAt: null,
    content: 'Example AI offers free tier $20 monthly credits for developers. Credit card required for verification.',
    links: []
  })),
  searchReddit: vi.fn(async () => ({
    stat: {
      channel: 'reddit' as const,
      label: 'Reddit',
      status: 'ok' as const,
      count: 1,
      message: null
    },
    items: [
      {
        id: 'reddit-1',
        channel: 'reddit' as const,
        sourceName: 'Reddit · r/LocalLLaMA',
        region: 'overseas' as const,
        title: 'Example AI free tier works great but watch out for card bind',
        zhBrief: null,
        summary: 'Works great for testing, needs non-prepaid card',
        url: 'https://www.reddit.com/r/LocalLLaMA/comments/abc123/example/',
        author: 'tester',
        publishedAt: null,
        metrics: { points: 42 },
        isAdOrReseller: false,
        tags: []
      }
    ]
  })),
  searchZhCommunity: vi.fn(async () => [
    {
      title: 'Linux.do 实测 Example AI 封号风险提醒',
      url: 'https://linux.do/t/topic/99999',
      snippet: '国内代理节点直连容易触发风控，建议固定干净节点',
      sourceName: 'linux.do',
      sourceTier: 'other' as const
    }
  ]),
  searchHn: vi.fn(async () => ({
    stat: {
      channel: 'hn' as const,
      label: 'Hacker News',
      status: 'skipped' as const,
      count: 0,
      message: null
    },
    items: []
  }))
}

beforeEach(() => {
  vi.clearAllMocks()
  dataDir = mkdtempSync(join(tmpdir(), 'goodnews-inspect-'))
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
  app = buildApp(env, { db, secretBox: new SecretBox(dataDir), inspectHelpers: sampleHelpers })
})

afterEach(async () => {
  await app.close()
  db.close()
  rmSync(dataDir, { recursive: true, force: true })
})

describe('InspectService and /api/v1/inspect', () => {
  it('cleans search queries and classifies community sentiment heuristics', () => {
    expect(extractInspectQuery('@ai_insider: [免费羊毛] Show HN: Cursor Pro Student Deal https://x.com/a')).toBe(
      'Cursor Pro Student Deal'
    )
    expect(inferSentiment('Linux.do 实测：用虚拟卡很容易封号被封')).toBe('warning')
    expect(inferSentiment('亲测成功白嫖，非常良心')).toBe('positive')
    expect(inferSentiment('普通版本更新说明')).toBe('mixed')
  })

  it('synthesizes with LLM, deduplicates cached URLs, and supports forceRefresh', async () => {
    const fakeLlm = {
      hasApiKey: () => true,
      complete: vi.fn(async () =>
        JSON.stringify({
          verdict: 'real_perk',
          verdictReason: '官网明确每月赠送 $20 开发者免费额度',
          summary: '开发者每月可领 $20 试用额度，需实体卡验证且注意节点稳定。',
          quotaAndPrice: '每月 $20 免费额度（需绑卡验证）',
          steps: ['访问官网控制台绑定非预付实体卡', '在 API Keys 页面生成密钥并设置消费上限'],
          pitfalls: ['高风险代理 IP 可能触发风控封号', '仅限未注册过的新账号'],
          communitySentiments: ['warning', 'positive']
        })
      )
    } as unknown as LlmClient

    const service = new InspectService(db, fakeLlm, undefined, sampleHelpers)
    const first = await service.inspect({
      url: 'https://example.com/free-tier?utm_source=x&fbclid=123',
      title: 'Example AI Free Tier',
      sourceName: 'Reddit'
    })

    expect(first.verdict).toBe('real_perk')
    expect(first.quotaAndPrice).toContain('$20')
    expect(first.webpageRead).toBe(true)
    expect(first.cached).toBeUndefined()
    expect(first.communityNotes).toHaveLength(2)
    expect(first.communityNotes[0]?.sentiment).toBe('warning')
    expect(first.communityNotes[1]?.sentiment).toBe('positive')
    expect(sampleHelpers.readPage).toHaveBeenCalledTimes(1)

    const second = await service.inspect({
      url: 'https://example.com/free-tier',
      title: 'Example AI Free Tier'
    })
    expect(second.id).toBe(first.id)
    expect(second.cached).toBe(true)
    expect(sampleHelpers.readPage).toHaveBeenCalledTimes(1)

    const refreshed = await service.inspect({
      url: 'https://example.com/free-tier',
      title: 'Example AI Free Tier',
      forceRefresh: true
    })
    expect(refreshed.id).toBe(first.id)
    expect(refreshed.cached).toBeUndefined()
    expect(sampleHelpers.readPage).toHaveBeenCalledTimes(2)
  })

  it('falls back to deterministic reseller detection when LLM is unavailable and page read fails', async () => {
    const failingHelpers: InspectHelpers = {
      readPage: vi.fn(async () => {
        throw new Error('HTTP 403')
      }),
      searchReddit: vi.fn(async () => ({
        stat: {
          channel: 'reddit' as const,
          label: 'Reddit',
          status: 'empty' as const,
          count: 0,
          message: null
        },
        items: []
      })),
      searchZhCommunity: vi.fn(async () => []),
      searchHn: vi.fn(async () => ({
        stat: {
          channel: 'hn' as const,
          label: 'Hacker News',
          status: 'empty' as const,
          count: 0,
          message: null
        },
        items: []
      }))
    }
    const service = new InspectService(db, undefined, undefined, failingHelpers)
    const res = await service.inspect({
      url: 'https://ad.example.com/buy',
      title: '小店上新 GPT Plus 人工发货免绑卡直接兑换'
    })

    expect(res.verdict).toBe('reseller_ad')
    expect(res.webpageRead).toBe(false)
    expect(res.steps.length).toBeGreaterThanOrEqual(2)
    expect(res.pitfalls.length).toBeGreaterThanOrEqual(1)
  })

  it('serves POST, GET, GET /by-url, SSE stream, and DELETE /api/v1/inspect routes', async () => {
    const postRes = await app.inject({
      method: 'POST',
      url: '/api/v1/inspect',
      headers: { origin: 'http://127.0.0.1:3000' },
      payload: {
        url: 'https://github.com/org/awesome-mcp?utm_source=hn',
        title: 'org/awesome-mcp 开源工具',
        sourceName: 'GitHub'
      }
    })
    expect(postRes.statusCode).toBe(200)
    const created = postRes.json()
    expect(created.verdict).toBe('useful_tool')
    expect(created.url).toBe('https://github.com/org/awesome-mcp')

    const byUrlRes = await app.inject({
      method: 'GET',
      url: `/api/v1/inspect/by-url?url=${encodeURIComponent('https://github.com/org/awesome-mcp')}`
    })
    expect(byUrlRes.statusCode).toBe(200)
    expect(byUrlRes.json().item.id).toBe(created.id)

    const listRes = await app.inject({ method: 'GET', url: '/api/v1/inspect?limit=10' })
    expect(listRes.statusCode).toBe(200)
    expect(listRes.json().items).toHaveLength(1)

    const streamRes = await app.inject({
      method: 'POST',
      url: '/api/v1/inspect/stream',
      headers: { origin: 'http://127.0.0.1:3000' },
      payload: {
        url: 'https://github.com/org/awesome-mcp',
        title: 'org/awesome-mcp 开源工具',
        forceRefresh: true
      }
    })
    expect(streamRes.statusCode).toBe(200)
    expect(streamRes.body).toContain('event: progress')
    expect(streamRes.body).toContain('event: done')

    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/inspect/${created.id}`,
      headers: { origin: 'http://127.0.0.1:3000' }
    })
    expect(delRes.statusCode).toBe(200)
    expect(delRes.json()).toEqual({ deleted: true })
  })

  it('extracts GitHub repo query and filters out unrelated community note noise', () => {
    const repo = extractGithubRepoFromUrl('https://github.com/Alishahryar1/free-claude-code')
    expect(repo).toEqual({ owner: 'Alishahryar1', repo: 'free-claude-code' })
    expect(
      extractInspectQuery(
        'Alishahryar1/free-claude-code 开源代理',
        null,
        'https://github.com/Alishahryar1/free-claude-code'
      )
    ).toBe('free-claude-code')

    expect(
      isInspectNoteRelevant(
        '第 2 章 WorkBuddy 的下载、安装、登录与更新 https://workbuddyd.com.cn/download.html',
        'free-claude-code',
        repo
      )
    ).toBe(false)
    expect(
      isInspectNoteRelevant(
        'Review of free-claude-code proxy with NVIDIA NIM free tier on Reddit',
        'free-claude-code',
        repo
      )
    ).toBe(true)
  })
})
