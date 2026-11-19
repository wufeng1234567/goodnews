import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DiagnosisCard, DiagnosisEntityProfile } from '@goodnews/contracts'
import type { DiagnosisRepository } from '../src/infra/db/repositories/diagnosis-repository.js'
import type * as DiagnosisPoints from '../src/services/diagnosis/points.js'
import type * as DiagnosisSearchProviders from '../src/services/diagnosis/search-providers/index.js'
import type * as DiagnosisSearch from '../src/services/diagnosis/search.js'
import type { LlmClient } from '../src/services/llm/client.js'
import type { ModelConfigService } from '../src/services/model-config/service.js'
import { DIAGNOSIS_STAGES, runDiagnosisPipeline } from '../src/services/diagnosis/pipeline/run.js'
import {
  buildZhQuery,
  filterQueriesByEntities,
  parsePlannedQueries,
  planQueries
} from '../src/services/diagnosis/pipeline/plan.js'
import { buildDomainQueries } from '../src/services/diagnosis/pipeline/search.js'
import { domainsForTopic } from '../src/services/diagnosis/domains.js'
import { detectTopic } from '../src/services/diagnosis/profile.js'
import { buildHeadline, buildTags } from '../src/services/diagnosis/pipeline/assemble.js'
import { assembleStage } from '../src/services/diagnosis/pipeline/assemble.js'
import type { DiagnosisContext, StageDeps } from '../src/services/diagnosis/pipeline/types.js'
import {
  REVIEWERS,
  isReviewEnabled,
  parseReviewFindings
} from '../src/services/diagnosis/pipeline/review.js'

const state = vi.hoisted(() => ({
  failSearch: false,
  failExcerpt: false,
  failPoints: false
}))

function chainResult(query: string) {
  const official = query.includes('gov.cn')
  const slug = query.replace(/\s+/g, '-').slice(0, 24)

  return {
    provider: 'html-engines' as const,
    cached: false,
    hits: [
      official
        ? {
            title: '官方通报原文',
            url: 'https://www.gov.cn/notice/1',
            snippet: '官方通报说明',
            sourceName: '中国政府网',
            publishedAt: '2026-11-01'
          }
        : {
            title: `来源 ${slug}`,
            url: `https://example.com/${encodeURIComponent(slug)}`,
            snippet: '背景说明',
            sourceName: '示例媒体',
            publishedAt: '2026-11-02'
          }
    ]
  }
}

vi.mock('../src/services/diagnosis/search-providers/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof DiagnosisSearchProviders>()
  return {
    ...actual,
    searchWithChain: vi.fn(async (options: { query: string }) => {
      if (state.failSearch) throw new Error('检索服务不可用')
      return chainResult(options.query)
    })
  }
})

vi.mock('../src/services/diagnosis/search.js', async (importOriginal) => {
  const actual = await importOriginal<typeof DiagnosisSearch>()
  return {
    ...actual,
    fetchExcerpt: vi.fn(async (url: string) => {
      if (state.failExcerpt) throw new Error('正文抓取失败')
      return { publishedAt: '2026-11-02', excerpt: `正文摘录:${url}` }
    })
  }
})

vi.mock('../src/services/diagnosis/points.js', async (importOriginal) => {
  const actual = await importOriginal<typeof DiagnosisPoints>()
  return {
    ...actual,
    buildPoints: vi.fn(async (...args: Parameters<typeof actual.buildPoints>) => {
      if (state.failPoints) throw new Error('观点生成失败')
      return actual.buildPoints(...args)
    })
  }
})

const profile: DiagnosisEntityProfile = {
  language: 'zh',
  region: 'domestic',
  questionType: 'verification',
  timeHint: null,
  speechType: null,
  occasion: null,
  englishQuery: null
}

const SAMPLE_TEXT = '国家统计局今天发布数据，2025 年中国新能源汽车产量达到 1600 万辆。'

function createDeps() {
  const saved: DiagnosisCard[] = []
  const stages: string[] = []
  const llm = {
    hasApiKey: () => false,
    complete: async () => '',
    modelName: () => 'deepseek-flash'
  } as unknown as LlmClient
  const modelConfig = {
    resolve: () => ({
      provider: 'openai-compatible' as const,
      baseUrl: '',
      model: 'deepseek-flash',
      apiKey: null
    })
  } as unknown as ModelConfigService
  const repo = {
    save: (card: DiagnosisCard) => {
      saved.push(card)
    }
  } as unknown as DiagnosisRepository

  return {
    deps: {
      repo,
      llm,
      modelConfig,
      onStage: (trace: { stage: string }) => stages.push(trace.stage)
    },
    saved,
    stages
  }
}

beforeEach(() => {
  state.failSearch = false
  state.failExcerpt = false
  state.failPoints = false
})

describe('diagnosis pipeline', () => {
  it('runs the seven stages in a fixed order', () => {
    expect(DIAGNOSIS_STAGES.map((stage) => stage.name)).toEqual([
      'normalize',
      'plan',
      'search',
      'fetch',
      'align',
      'review',
      'assemble'
    ])
  })

  it('assembles a card and persists it without network access', async () => {
    const { deps, saved, stages } = createDeps()

    const card = await runDiagnosisPipeline(deps, { text: SAMPLE_TEXT })

    expect(saved).toHaveLength(1)
    expect(saved[0]).toBe(card)
    expect('trace' in card).toBe(false)
    expect(stages).toEqual([
      'normalize',
      'plan',
      'search',
      'fetch',
      'align',
      'review',
      'assemble'
    ])
    expect(card.detectors.map((detector) => detector.key)).toEqual([
      'input_parse',
      'source_retrieval',
      'image_reverse',
      'context_sampling'
    ])
    expect(card.detectors[0]?.status).toBe('degraded')
    expect(card.domains).toHaveLength(4)
    expect(card.points.length).toBeGreaterThan(0)
    expect(card.needsHumanReview).toBe(true)
    expect(card.createdAt).toBe(new Date(card.createdAt).toISOString())
  })

  it('keeps parse failure recoverable with rule-based extraction', async () => {
    const { deps } = createDeps()

    const card = await runDiagnosisPipeline(deps, { text: '某机构宣布下调利率至 3.5%。' })

    expect(card.entities.length).toBeGreaterThan(0)
    expect(card.claims.length).toBeGreaterThan(0)
    expect(card.inputText).toBe('某机构宣布下调利率至 3.5%。')
  })

  it('reports retrieval summary and keeps evidence aligned with points', async () => {
    const { deps } = createDeps()

    const card = await runDiagnosisPipeline(deps, { text: SAMPLE_TEXT })
    const retrieval = card.detectors.find((detector) => detector.key === 'source_retrieval')

    expect(retrieval?.status).toBe('ok')
    expect(retrieval?.message).toBe('已搜索 4 类来源，4 类找到结果')
    expect(card.searchLinks).toBe(card.nextSteps)
    expect(card.domains[0]).toMatchObject({ key: 'bing_zh', resultCount: 1 })
    const claimIds = new Set(card.claims.map((claim) => claim.id))
    expect(
      card.evidence.every((item) => item.claimId === null || claimIds.has(item.claimId))
    ).toBe(true)
    expect(card.evidence[0]?.title).toBe(card.points[0]?.summary)
    expect(card.evidence[0]).toBeDefined()
  })

  it('still returns a card when every domain search fails', async () => {
    const { deps, saved } = createDeps()
    state.failSearch = true

    const card = await runDiagnosisPipeline(deps, { text: SAMPLE_TEXT })

    expect(card.detectors[1]).toMatchObject({
      key: 'source_retrieval',
      status: 'degraded',
      message: '已搜索 4 类来源，0 类找到结果'
    })
    expect(card.domains.every((domain) => domain.status === 'failed')).toBe(true)
    expect(card.points).toHaveLength(0)
    expect(card.headline).toBe('这次没有找到可追溯的来源，需要你补充线索')
    expect(saved).toHaveLength(1)
  })

  it('keeps the original snippet when excerpt fetching fails', async () => {
    const { deps } = createDeps()
    state.failExcerpt = true

    const card = await runDiagnosisPipeline(deps, { text: SAMPLE_TEXT })

    expect(card.points.length).toBeGreaterThan(0)
    expect(card.points[0]?.excerpt).toContain('背景说明')
  })

  it('propagates alignment errors without persisting a card', async () => {
    const { deps, saved } = createDeps()
    state.failPoints = true

    await expect(runDiagnosisPipeline(deps, { text: SAMPLE_TEXT })).rejects.toThrow('观点生成失败')
    expect(saved).toHaveLength(0)
  })
})

describe('search planning', () => {
  it('detects health topic and skips government and wire domains', () => {
    expect(detectTopic('每天喝三杯咖啡能延寿十年。')).toBe('health')

    const domains = domainsForTopic('health').map((domain) => domain.key)
    expect(domains).toContain('academic')
    expect(domains).toContain('health_official')
    expect(domains).not.toContain('gov_cn')
    expect(domains).not.toContain('reuters')
  })

  it('detects finance and tech topics', () => {
    expect(detectTopic('央行宣布下调存款利率 50 个基点')).toBe('finance')
    expect(detectTopic('2025 年中国新能源汽车产量达到 1600 万辆')).toBe('tech')
  })

  it('detects the education topic and uses official education domains', () => {
    expect(detectTopic('蓝桥杯是否在教育部的白皮书里面 教育部是否给报销')).toBe('education')

    const domains = domainsForTopic('education').map((domain) => domain.key)
    expect(domains).toContain('edu_official')
    expect(domains).not.toContain('reuters')
    expect(domains).not.toContain('ap')
  })

  it('drops queries that never mention the entity', () => {
    const queries = filterQueriesByEntities(
      [
        { text: '蓝 字 含义', language: 'zh', channel: 'general' },
        { text: '蓝色 象征', language: 'zh', channel: 'general' },
        { text: '蓝桥杯 教育部 白名单', language: 'zh', channel: 'official' },
        { text: 'Lanqiao Cup official', language: 'en', channel: 'official' }
      ],
      [{ name: '蓝桥杯', type: 'organization' }]
    )

    expect(queries.map((item) => item.text)).toEqual([
      '蓝桥杯 教育部 白名单',
      'Lanqiao Cup official'
    ])
  })

  it('parses and bounds claimIndex', () => {
    const planned = parsePlannedQueries(
      JSON.stringify({
        queries: [
          { text: 'a', language: 'zh', channel: 'official', claimIndex: 0 },
          { text: 'b', language: 'zh', channel: 'official', claimIndex: '1' },
          { text: 'c', language: 'zh', channel: 'official', claimIndex: -1 },
          { text: 'd', language: 'zh', channel: 'official', claimIndex: 1.5 },
          { text: 'e', language: 'zh', channel: 'official', claimIndex: 1000000000 }
        ]
      })
    )

    expect(planned.map((item) => item.claimIndex)).toEqual([
      0,
      1,
      undefined,
      undefined,
      undefined
    ])
  })

  it('carries claimIndex into the domain query', () => {
    const queries = buildDomainQueries(
      [{ text: '蓝桥杯 白名单', language: 'zh', channel: 'official', claimIndex: 0 }],
      profile,
      '蓝桥杯',
      domainsForTopic('education')
    )

    expect(queries.get('edu_official')).toMatchObject({ claimIndex: 0 })
  })

  it('maps planned queries to the topic domains', () => {
    const queries = buildDomainQueries(
      [
        { text: '国家统计局 通报', language: 'zh', channel: 'official' },
        { text: 'china nevs output', language: 'en', channel: 'wire' },
        { text: 'nevs fact check', language: 'en', channel: 'factcheck' }
      ],
      profile,
      '国家统计局',
      domainsForTopic('policy')
    )

    expect(queries.size).toBe(6)
    expect(queries.get('gov_cn')?.text).toContain('国家统计局 通报')
    expect(queries.get('gov_cn')?.text).toContain('site:gov.cn')
    expect(queries.get('reuters')?.text).toBe('china nevs output site:reuters.com')
    expect(queries.get('ap')?.text).toBe('china nevs output site:apnews.com')
    expect(queries.get('fact_check')?.text).toContain('nevs fact check')
    expect(queries.get('bing_zh')?.text).toBe('国家统计局')
  })

  it('returns an empty plan for invalid JSON', () => {
    expect(parsePlannedQueries('not json at all')).toEqual([])
    expect(parsePlannedQueries('{"queries":"nope"}')).toEqual([])
    expect(parsePlannedQueries('{"queries":[{"text":""}]}')).toEqual([])
  })

  it('normalizes unknown channels and languages', () => {
    const planned = parsePlannedQueries(
      JSON.stringify({
        queries: [{ text: '新能源汽车 产量', language: 'fr', channel: 'weird' }]
      })
    )

    expect(planned).toEqual([
      { text: '新能源汽车 产量', language: 'zh', channel: 'general' }
    ])
  })

  it('falls back to empty queries when the model returns invalid output', async () => {
    const llm = {
      hasApiKey: () => true,
      complete: async () => 'sorry, I cannot do that'
    } as unknown as LlmClient

    const queries = await planQueries(llm, '测试消息', new AbortController().signal)

    expect(queries).toEqual([])
  })
})

describe('pipeline stage helpers', () => {
  it('builds a Chinese query from entities and question type', () => {
    const query = buildZhQuery(
      {
        entities: [
          { name: '国家统计局', type: 'organization' },
          { name: '2025 年', type: 'time' }
        ],
        claims: [{ text: '产量达到 1600 万辆' }]
      },
      profile
    )

    expect(query).toContain('国家统计局')
    expect(query).not.toContain('2025 年')
    expect(query).toContain('官方 通报 辟谣')
  })

  it('falls back to the first claim when no entity is usable', () => {
    const query = buildZhQuery(
      { entities: [{ name: '今天', type: 'time' }], claims: [{ text: '有消息称价格会下调' }] },
      { ...profile, questionType: 'other' }
    )

    expect(query).toBe('有消息称价格会下调')
  })

  it('tags an empty result as unverified', () => {
    expect(buildTags('近日有消息流传', [], profile, [], new Date('2026-11-17'))).toContain(
      'unverified'
    )
  })

  it('tags statement analysis without a YouTube hit', () => {
    const tags = buildTags(
      '某人在近日表示',
      [{ sourceIdentity: 'media', publishedAt: '2026-11-01' }],
      { ...profile, questionType: 'statement' },
      [
        {
          key: 'youtube',
          label: 'YouTube',
          status: 'skipped',
          hits: [],
          durationMs: 0,
          message: null
        }
      ],
      new Date('2026-11-17')
    )

    expect(tags).toContain('speech_attribution')
  })

  it('explains the headline for each outcome', () => {
    expect(buildHeadline([], [])).toBe('这次没有找到可追溯的来源，需要你补充线索')
    expect(buildHeadline([{ sourceIdentity: 'primary' }], [{ label: '说法一' }])).toContain(
      '彼此不一致'
    )
    expect(
      buildHeadline([{ sourceIdentity: 'primary' }, { sourceIdentity: 'media' }], [])
    ).toContain('1 条来自官方或原始文件')
    expect(buildHeadline([{ sourceIdentity: 'media' }], [])).toContain('没有官方原文')
  })
})
function createKeyedDeps() {
  const saved: DiagnosisCard[] = []
  const completeImpl = async (messages: Array<{ role: string; content: string }>) => {
      const system = messages[0]?.content ?? ''

      if (system.includes('Extract entities')) {
        return JSON.stringify({
          entities: [{ name: '国家统计局', type: 'organization' }],
          claims: ['2025 年新能源汽车产量达到 1600 万辆']
        })
      }
      if (system.includes('web search queries')) {
        return JSON.stringify({
          queries: [{ text: '国家统计局 新能源汽车', language: 'zh', channel: 'official' }]
        })
      }
      if (system.includes('For each retrieved source')) {
        return JSON.stringify([{ summary: '官方来源摘要', relation: 'context' }])
      }
      if (system.includes('red-team critic')) throw new Error('redteam unavailable')

      return JSON.stringify({
        findings: [
          {
            severity: 'warning',
            target: 'global',
            code: 'single_source',
            message: '关键结论只有一个来源',
            suggestion: '补充官方来源'
          }
        ]
      })
  }

  const llm = {
    hasApiKey: () => true,
    complete: completeImpl,
    completeWithTools: async (messages: Array<{ role: string; content: string }>) => ({
      text: await completeImpl(messages),
      toolCalls: []
    })
  } as unknown as LlmClient

  const modelConfig = {
    resolve: () => ({
      provider: 'deepseek' as const,
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-flash',
      apiKey: 'sk-12345678901234567890'
    })
  } as unknown as ModelConfigService

  const repo = {
    save: (card: DiagnosisCard) => {
      saved.push(card)
    }
  } as unknown as DiagnosisRepository

  return { deps: { repo, llm, modelConfig }, saved }
}

describe('expert review', () => {
  it('registers exactly three reviewers', () => {
    expect(REVIEWERS.map((reviewer) => reviewer.id)).toEqual([
      'evidence',
      'attribution',
      'redteam'
    ])
  })

  it('parses findings and drops invalid entries', () => {
    const findings = parseReviewFindings(
      JSON.stringify({
        findings: [
          { severity: 'blocker', target: 'p1', code: 'overclaim', message: '结论超出证据' },
          { severity: 'nonsense', target: '', code: '', message: '保底处理' },
          { message: '' },
          'not-an-object'
        ]
      })
    )

    expect(findings).toHaveLength(2)
    expect(findings[0]).toMatchObject({ severity: 'blocker', target: 'p1', suggestion: null })
    expect(findings[1]).toMatchObject({ severity: 'info', target: 'global', code: 'unspecified' })
  })

  it('runs all reviewers and marks the failing one as degraded', async () => {
    const { deps } = createKeyedDeps()

    const card = await runDiagnosisPipeline(deps, { text: SAMPLE_TEXT })
    const reviews = card.reviews ?? []

    expect(reviews).toHaveLength(3)
    expect(reviews.find((review) => review.reviewerId === 'redteam')?.degraded).toBe(true)
    expect(reviews.filter((review) => !review.degraded)).toHaveLength(2)
    expect(reviews.find((review) => review.reviewerId === 'evidence')?.findings[0]).toMatchObject({
      code: 'single_source'
    })
  })

  it('skips the whole stage when DIAGNOSIS_REVIEW=off', async () => {
    process.env.DIAGNOSIS_REVIEW = 'off'
    try {
      expect(isReviewEnabled()).toBe(false)

      const { deps, saved } = createKeyedDeps()
      const card = await runDiagnosisPipeline(deps, { text: SAMPLE_TEXT })

      expect(card.reviews).toEqual([])
      expect(card.points.length).toBeGreaterThan(0)
      expect(saved).toHaveLength(1)
    } finally {
      delete process.env.DIAGNOSIS_REVIEW
    }
  })

  it('annotates matching points with blocker findings', async () => {
    const ctx = {
      raw: { text: '测试消息' },
      text: '测试消息',
      imageUrls: [],
      now: new Date('2026-11-17T00:00:00Z'),
      createdAt: '2026-11-17T00:00:00.000Z',
      detectors: [],
      trace: [],
      parsed: { entities: [], claims: [] },
      profile,
      runs: [],
      domains: [],
      uncoveredDomains: [],
      points: [
        {
          id: 'p1',
          summary: '某机构宣布降息 50 个基点',
          sourceIdentity: 'media',
          sourceName: '示例媒体',
          url: 'https://example.com/a',
          publishedAt: '2026-11-01',
          relation: 'supports',
          stance: null,
          excerpt: '多家银行发布调整通告'
        },
        {
          id: 'p2',
          summary: '另一条无关观点',
          sourceIdentity: 'primary',
          sourceName: '官方文件',
          url: 'https://example.com/b',
          publishedAt: '2026-11-02',
          relation: 'context',
          stance: null,
          excerpt: '官方原文'
        }
      ],
      contradictions: [],
      evidence: [],
      reviews: [
        {
          reviewerId: 'evidence',
          version: 'v1',
          degraded: false,
          durationMs: 10,
          findings: [
            {
              severity: 'blocker',
              target: 'p1',
              code: 'summary_exceeds_excerpt',
              message: '摘要称降息 50 个基点，摘录未提及该数字',
              suggestion: null
            },
            {
              severity: 'warning',
              target: 'p1',
              code: 'stale_source',
              message: '时间偏旧',
              suggestion: null
            }
          ]
        }
      ]
    } as unknown as DiagnosisContext

    await assembleStage.run(ctx, {} as StageDeps)

    expect(ctx.card?.points[0]?.reviewBlockers).toEqual(['摘要称降息 50 个基点，摘录未提及该数字'])
    expect(ctx.card?.points[1]?.reviewBlockers).toBeUndefined()
  })
})
describe('progress reporting', () => {
  it('streams stage and sub-task progress while analysing', async () => {
    const { deps } = createKeyedDeps()
    const messages: string[] = []

    await runDiagnosisPipeline(
      deps,
      { text: SAMPLE_TEXT },
      { onProgress: (message) => messages.push(message) }
    )

    expect(messages).toContain('正在整理你发来的内容')
    expect(messages).toContain('正在拆解问题并准备搜索')
    expect(messages).toContain('正在同时搜索 4 类科技来源（0/4）')
    expect(messages).toContain('正在整理要点')
    expect(messages).toContain('正在整理 4 条来源的要点')
    expect(messages).toContain('正在整理结论')
    expect(messages.some((message) => message.includes('已返回'))).toBe(true)
    expect(messages.some((message) => message.includes('正在读取原文（'))).toBe(true)
    expect(messages.some((message) => message.startsWith('正在复核'))).toBe(true)
  })

  it('emits each review as soon as it finishes', async () => {
    const { deps } = createKeyedDeps()
    const reviewerIds: string[] = []

    await runDiagnosisPipeline(
      deps,
      { text: SAMPLE_TEXT },
      { onReview: (review) => reviewerIds.push(review.reviewerId) }
    )

    expect(reviewerIds.sort()).toEqual(['attribution', 'evidence', 'redteam'])
  })

  it('lets reviewers call search_evidence before reporting', async () => {
    const { deps } = createKeyedDeps()
    const llm = deps.llm as unknown as {
      completeWithTools: (messages: Array<{ role: string }>) => Promise<{
        text: string
        toolCalls: Array<{ id: string; name: string; arguments: string }>
      }>
    }

    llm.completeWithTools = async (messages) => {
      if (!messages.some((message) => message.role === 'tool')) {
        return {
          text: '',
          toolCalls: [{ id: 'c1', name: 'search_evidence', arguments: '{"query":"咖啡 延寿"}' }]
        }
      }
      return {
        text: JSON.stringify({
          findings: [
            {
              severity: 'info',
              target: 'global',
              code: 'checked_after_search',
              message: '补充检索后仍未找到一手来源',
              suggestion: null
            }
          ]
        }),
        toolCalls: []
      }
    }

    const card = await runDiagnosisPipeline(deps, { text: SAMPLE_TEXT })

    expect(card.reviews).toHaveLength(3)
    expect(card.reviews?.every((review) => review.findings.length > 0)).toBe(true)
    expect(card.reviews?.every((review) => !review.degraded)).toBe(true)
  })
})