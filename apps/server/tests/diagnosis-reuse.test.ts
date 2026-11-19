import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as Points from '../src/services/diagnosis/points.js'
import type * as Providers from '../src/services/diagnosis/search-providers/index.js'
import type * as Search from '../src/services/diagnosis/search.js'
import { openDatabase } from '../src/infra/db/connection.js'
import { runMigrations } from '../src/infra/db/migrate.js'
import { DiagnosisRepository } from '../src/infra/db/repositories/diagnosis-repository.js'
import { runDiagnosisPipeline } from '../src/services/diagnosis/pipeline/run.js'
import { isSameQuestion, questionSimilarity } from '../src/services/diagnosis/pipeline/plan.js'
import type { LlmClient } from '../src/services/llm/client.js'
import type { ModelConfigService } from '../src/services/model-config/service.js'

const state = vi.hoisted(() => ({ searches: 0 }))

vi.mock('../src/services/diagnosis/search-providers/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof Providers>()
  return {
    ...actual,
    searchWithChain: vi.fn(async () => {
      state.searches += 1
      return {
        provider: 'html-engines' as const,
        cached: false,
        hits: [
          {
            title: '蓝桥杯被列入白名单',
            url: 'https://www.moe.gov.cn/a',
            snippet: '名单说明',
            sourceName: '教育部',
            sourceTier: 'official' as const,
            publishedAt: '2026-11-01'
          }
        ]
      }
    })
  }
})

vi.mock('../src/services/diagnosis/search.js', async (importOriginal) => {
  const actual = await importOriginal<typeof Search>()
  return {
    ...actual,
    fetchExcerpt: vi.fn(async () => ({ publishedAt: '2026-11-01', excerpt: '名单摘录' }))
  }
})

vi.mock('../src/services/diagnosis/points.js', async (importOriginal) => {
  const actual = await importOriginal<typeof Points>()
  return {
    ...actual,
    buildPoints: vi.fn(async (hits: unknown[]) => {
      if (!Array.isArray(hits) || hits.length === 0) {
        return { points: [], contradictions: [] }
      }

      return {
        points: [
          {
            id: 'p-1',
            summary: '蓝桥杯被列入白名单',
            sourceIdentity: 'official_response',
            sourceName: '教育部',
            url: 'https://www.moe.gov.cn/a',
            publishedAt: '2026-11-01',
            relation: 'supports',
            stance: null,
            excerpt: '名单摘录',
            claimIndex: 0
          }
        ],
        contradictions: []
      }
    })
  }
})

function createLlm(): LlmClient {
  return {
    hasApiKey: () => true,
    complete: async (messages: Array<{ content: unknown }>) => {
      const system = typeof messages[0]?.content === 'string' ? messages[0].content : ''

      if (system.includes('Extract entities')) {
        return JSON.stringify({
          entities: [{ name: '蓝桥杯', type: 'organization' }],
          claims: [{ text: '蓝桥杯被教育部列入白名单', verifiability: 'public_fact' }]
        })
      }
      if (system.includes('web search queries')) {
        return JSON.stringify({
          queries: [
            {
              text: '蓝桥杯 教育部 白名单',
              language: 'zh',
              channel: 'official',
              claimIndex: 0
            }
          ]
        })
      }
      return '{}'
    },
    completeWithTools: async () => ({ text: '{"findings":[]}', toolCalls: [] }),
    modelName: () => 'deepseek-flash'
  } as unknown as LlmClient
}

function createDeps() {
  const db = openDatabase(':memory:')
  runMigrations(db)
  return {
    db,
    deps: {
      repo: new DiagnosisRepository(db),
      llm: createLlm(),
      modelConfig: {
        resolve: () => ({
          provider: 'openai-compatible' as const,
          baseUrl: '',
          model: 'deepseek-flash',
          apiKey: null
        })
      } as unknown as ModelConfigService
    }
  }
}

describe('diagnosis evidence reuse', () => {
  beforeEach(() => {
    state.searches = 0
  })

  it('reuses previous evidence when the same claim is asked again', async () => {
    const { db, deps } = createDeps()
    const input = { text: '蓝桥杯被教育部列入白名单' }

    try {
      const first = await runDiagnosisPipeline(deps, input, { sessionId: 'session-reuse' })
      expect(state.searches).toBeGreaterThan(0)
      expect(first.evidence.some((item) => item.origin === 'previous')).toBe(false)

      const searchesAfterFirst = state.searches
      const second = await runDiagnosisPipeline(deps, input, { sessionId: 'session-reuse' })

      expect(state.searches).toBe(searchesAfterFirst)
      expect(second.evidence.some((item) => item.origin === 'previous')).toBe(true)
      expect(second.headline).toContain('复用上一轮')

      const retrieval = second.detectors.find((item) => item.key === 'source_retrieval')
      expect(retrieval?.status).toBe('skipped')
    } finally {
      db.close()
    }
  })

  it('treats a rephrased repeat as the same question', () => {
    const first = '帮我核查：2025 年中国新能源汽车产量是多少？请给出国家统计局的原始来源。'
    const second = '再核查一遍同一个问题：2025 年中国新能源汽车产量是多少？请给出国家统计局的原始来源。'
    const different = '那 2024 年的数据是多少？'

    expect(questionSimilarity(first, second)).toBeGreaterThan(0.45)
    expect(isSameQuestion(first, second)).toBe(true)
    expect(isSameQuestion(first, different)).toBe(false)
  })
})