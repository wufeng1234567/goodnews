import { describe, expect, it } from 'vitest'
import type { ContentInput, EvaluationResult } from '@goodnews/contracts'
import { evaluate } from '../src/services/evaluation/engine.js'

const NOW = new Date('2026-11-16T00:00:00.000Z')

function content(overrides: Partial<ContentInput> = {}): ContentInput {
  return {
    type: 'text',
    text: '示例内容',
    citations: [],
    sourceUrls: [],
    hasOriginalMaterial: false,
    thirdPartySources: [],
    background: false,
    multipleSides: false,
    explicitlySingleSide: false,
    opponentResponse: false,
    boundary: false,
    isSocial: false,
    comments: [],
    forgedPublisher: false,
    unresolvedSourceLink: false,
    noContradiction: true,
    ...overrides
  }
}

function dim(result: EvaluationResult, key: string) {
  const found = result.dimensions.find((dimension) => dimension.key === key)
  if (!found) throw new Error(`missing dimension ${key}`)
  return found
}

describe('guardrails R1–R11', () => {
  it('R1/R6: no claims yields no_claims and no overall when evidence missing', () => {
    const result = evaluate({ content: content({ text: '无来源材料' }), claims: [] }, { now: NOW })
    expect(result.factStatus).toBe('insufficient')
    expect(result.reason).toBe('no_claims')
    expect(result.overall).toBeNull()
  })

  it('R3: uncovered claims cap completeness at 50', () => {
    const result = evaluate(
      {
        content: content({
          author: '作者',
          publishedAt: '2026-10-01T00:00:00.000Z',
          hasOriginalMaterial: true,
          background: true,
          multipleSides: true,
          opponentResponse: true,
          boundary: true
        }),
        claims: [
          { text: '有证据', status: 'supported', evidenceIds: ['e1'] },
          { text: '没证据', status: 'unverifiable', evidenceIds: [] }
        ]
      },
      { now: NOW }
    )

    expect(dim(result, 'completeness').score).toBe(50)
    expect(result.limitations).toContain('uncovered_claims')
  })

  it('R4: missing graph is disclosed but does not change scores', () => {
    const result = evaluate(
      {
        content: content({
          author: '作者',
          publishedAt: '2026-10-01T00:00:00.000Z',
          hasOriginalMaterial: true
        }),
        claims: [{ text: '说法', status: 'partially_supported', evidenceIds: ['e1'] }]
      },
      { now: NOW }
    )

    expect(result.limitations).toContain('graph_unavailable')
    // R4 不扣分：原始材料 + 无矛盾 = 2 项 = 50
    expect(dim(result, 'evidence_support').score).toBe(50)
  })

  it('R8: non-social content has not_applicable propagation', () => {
    const result = evaluate({ content: content({ text: '普通文章' }), claims: [] }, { now: NOW })
    const propagation = dim(result, 'propagation_quality')
    expect(propagation.status).toBe('not_applicable')
    expect(propagation.score).toBeNull()
    expect(propagation.label).toBeUndefined()
  })

  it('R9: unresolved source link caps source transparency at 50', () => {
    const result = evaluate(
      {
        content: content({
          author: '作者',
          publishedAt: '2026-10-01T00:00:00.000Z',
          sourceUrls: ['https://news.google.com/rss/articles/x'],
          citations: ['据某报道'],
          unresolvedSourceLink: true
        }),
        claims: []
      },
      { now: NOW }
    )

    expect(dim(result, 'source_transparency').score).toBe(50)
    expect(result.warnings).toContain('unresolved_source_link')
  })

  it('R11: forged publisher keeps null when there is no material', () => {
    const result = evaluate(
      { content: content({ text: '', forgedPublisher: true }), claims: [] },
      { now: NOW }
    )
    expect(dim(result, 'source_transparency').score).toBeNull()
  })

  it('overall requires evidence and usable weight >= 0.60', () => {
    const result = evaluate(
      {
        content: content({
          author: '作者',
          publishedAt: '2026-10-01T00:00:00.000Z',
          thirdPartySources: [{ url: 'https://a.com/1', domain: 'a.com', independent: true }]
        }),
        claims: [{ text: '说法', status: 'partially_supported', evidenceIds: ['e1'] }]
      },
      { now: NOW }
    )
    expect(result.usableWeight).toBeGreaterThanOrEqual(0.6)
    expect(result.overall).not.toBeNull()
  })
})
