import { describe, expect, it } from 'vitest'
import type { DiagnosisCard } from '@goodnews/contracts'
import { parseInput } from '../src/services/diagnosis/parser.js'
import { findReusedClaims } from '../src/services/diagnosis/pipeline/plan.js'
import { buildHeadline } from '../src/services/diagnosis/pipeline/assemble.js'
import { openDatabase } from '../src/infra/db/connection.js'
import { runMigrations } from '../src/infra/db/migrate.js'
import { DiagnosisRepository } from '../src/infra/db/repositories/diagnosis-repository.js'
import type { LlmClient } from '../src/services/llm/client.js'

function parseWith(payload: unknown) {
  const llm = {
    complete: async () => JSON.stringify(payload)
  } as unknown as LlmClient

  return parseInput(llm, '蓝桥杯还会报销吗', new AbortController().signal)
}

describe('claim verifiability', () => {
  it('keeps the label and scope returned by the model', async () => {
    const result = await parseWith({
      entities: [{ name: '蓝桥杯', type: 'organization' }],
      claims: [
        { text: '蓝桥杯被列入白名单', verifiability: 'public_fact' },
        { text: '学校不再报销报名费', verifiability: 'internal_policy', scope: '学校' }
      ]
    })

    expect(result.parsed.claims[1]?.verifiability).toBe('internal_policy')
    expect(result.parsed.claims[1]?.scope).toBe('学校')
  })

  it('still accepts the legacy string claim format', async () => {
    const result = await parseWith({ entities: [], claims: ['这是一条旧格式陈述'] })

    expect(result.parsed.claims[0]?.text).toBe('这是一条旧格式陈述')
    expect(result.parsed.claims[0]?.verifiability).toBeUndefined()
  })

  it('drops unknown verifiability labels instead of trusting them', async () => {
    const result = await parseWith({
      entities: [],
      claims: [{ text: '某个说法', verifiability: 'made_up_label' }]
    })

    expect(result.parsed.claims[0]?.verifiability).toBeUndefined()
  })
})

describe('findReusedClaims', () => {
  it('matches the same claim across turns', () => {
    const mapping = findReusedClaims(
      [{ text: '蓝桥杯被教育部列入白名单' }],
      [{ id: 'old-1', text: '蓝桥杯被教育部列入白名单（2022—2025学年）' }]
    )

    expect(mapping.get(0)).toBe('old-1')
  })

  it('ignores short or unrelated claims', () => {
    const mapping = findReusedClaims(
      [{ text: '学校还会报销吗' }, { text: '完全不同的事情发生了' }],
      [{ id: 'old-2', text: '某个历史结论' }]
    )

    expect(mapping.size).toBe(0)
  })

  it('does not reuse the same previous claim twice', () => {
    const mapping = findReusedClaims(
      [{ text: '蓝桥杯被教育部列入白名单' }, { text: '蓝桥杯被教育部列入白名单吗' }],
      [{ id: 'old-1', text: '蓝桥杯被教育部列入白名单' }]
    )

    expect(mapping.size).toBe(1)
    expect(mapping.get(0)).toBe('old-1')
  })
})

describe('buildHeadline', () => {
  it('explains internal policies when nothing was retrieved', () => {
    expect(buildHeadline([], [], 2)).toContain('组织内部规定')
  })

  it('reports reused evidence when points are empty', () => {
    expect(buildHeadline([], [], 0, 0, 3)).toContain('复用上一轮 3 条证据')
  })

  it('reports reviewer supplements when points are empty', () => {
    expect(buildHeadline([], [], 0, 2)).toContain('审查员补充 2 条来源')
  })
})

describe('diagnosis snapshot', () => {
  it('loads the latest card for the same session', () => {
    const db = openDatabase(':memory:')
    runMigrations(db)
    const repo = new DiagnosisRepository(db)
    const first = { id: 'card-1', inputText: '第一轮', createdAt: '2026-11-19T00:00:00Z' }
    const second = { id: 'card-2', inputText: '第二轮', createdAt: '2026-11-19T01:00:00Z' }

    try {
      repo.saveSnapshot('session-1', first as unknown as DiagnosisCard)
      repo.saveSnapshot('session-1', second as unknown as DiagnosisCard)

      expect(repo.loadLatestSnapshot('session-1')?.id).toBe('card-2')
      expect(repo.loadLatestSnapshot('session-2')).toBeNull()
    } finally {
      db.close()
    }
  })
})