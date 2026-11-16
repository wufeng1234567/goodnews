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

describe('evaluation samples S1–S11', () => {
  it('S1: official notice with two independent domains scores 100 and supported', () => {
    const result = evaluate(
      {
        content: content({
          author: '某机构',
          url: 'https://example.com/a',
          sourceUrls: ['https://example.com/a'],
          publishedAt: '2026-10-01T00:00:00.000Z',
          citations: ['官方文件'],
          hasOriginalMaterial: true,
          thirdPartySources: [
            { url: 'https://a.com/1', domain: 'a.com', independent: true },
            { url: 'https://b.com/2', domain: 'b.com', independent: true }
          ],
          background: true,
          multipleSides: true,
          opponentResponse: true,
          boundary: true
        }),
        claims: [{ text: '核心说法', status: 'supported', evidenceIds: ['e1'] }],
        graph: { available: true, status: 'supported' }
      },
      { now: NOW, id: 's1' }
    )

    expect(dim(result, 'source_transparency').score).toBe(100)
    expect(dim(result, 'evidence_support').score).toBe(100)
    expect(dim(result, 'timeliness').score).toBe(100)
    expect(dim(result, 'completeness').score).toBe(100)
    expect(result.factStatus).toBe('supported')
    expect(result.overall).toBe(100)
  })

  it('S2: screenshot with nickname only has null evidence and no overall', () => {
    const result = evaluate(
      {
        content: content({ text: '截图内容', author: '昵称', isSocial: true }),
        claims: []
      },
      { now: NOW, id: 's2' }
    )

    expect(dim(result, 'source_transparency').score).toBe(25)
    expect(dim(result, 'evidence_support').score).toBeNull()
    expect(dim(result, 'timeliness').score).toBeNull()
    expect(result.overall).toBeNull()
    expect(result.confidence).toBeNull()
  })

  it('S3: 2019 data in 2026 scores 25 on timeliness and warns outdated', () => {
    const result = evaluate(
      {
        content: content({
          author: '作者',
          sourceUrls: ['https://example.com/old'],
          publishedAt: '2019-01-01T00:00:00.000Z',
          hasOriginalMaterial: true
        }),
        claims: []
      },
      { now: NOW, id: 's3' }
    )

    expect(dim(result, 'timeliness').score).toBe(25)
    expect(result.warnings).toContain('outdated_material')
  })

  it('S4: background plus explicitly single side scores 50 on completeness', () => {
    const result = evaluate(
      {
        content: content({
          author: '作者',
          publishedAt: '2026-10-01T00:00:00.000Z',
          background: true,
          explicitlySingleSide: true
        }),
        claims: [{ text: '说法', status: 'partially_supported', evidenceIds: ['e1'] }]
      },
      { now: NOW, id: 's4' }
    )

    expect(dim(result, 'completeness').score).toBe(50)
    expect(result.limitations).toContain('graph_unavailable')
  })

  it('S5: pure opinion is not fact-checked and has no overall', () => {
    const result = evaluate(
      {
        content: content({ text: '我觉得这个政策不行', author: '网友' }),
        claims: [{ text: '我觉得这个政策不行', status: 'opinion', evidenceIds: [] }]
      },
      { now: NOW, id: 's5' }
    )

    expect(result.factStatus).toBe('opinion')
    expect(result.overall).toBeNull()
    expect(dim(result, 'stance_emotion').label).toBe('opinion')
  })

  it('S6: repeated comments are flagged as suspicious or abnormal', () => {
    const result = evaluate(
      {
        content: content({
          text: '社媒内容',
          author: '作者',
          isSocial: true,
          comments: [
            { text: '支持支持支持', author: 'user_a1' },
            { text: '支持支持支持', author: 'user_a2' },
            { text: '支持支持支持', author: 'user_a3' }
          ]
        }),
        claims: []
      },
      { now: NOW, id: 's6' }
    )

    expect(['suspicious', 'abnormal']).toContain(dim(result, 'propagation_quality').label)
    expect(dim(result, 'evidence_support').score).toBeNull()
  })

  it('S7: graph contradiction caps evidence at 25 and marks conflicting', () => {
    const result = evaluate(
      {
        content: content({
          author: '作者',
          sourceUrls: ['https://example.com/a'],
          publishedAt: '2026-10-01T00:00:00.000Z',
          hasOriginalMaterial: true,
          thirdPartySources: [
            { url: 'https://a.com/1', domain: 'a.com', independent: true },
            { url: 'https://b.com/2', domain: 'b.com', independent: true }
          ]
        }),
        claims: [{ text: '数据说法', status: 'supported', evidenceIds: ['e1'] }],
        graph: { available: true, status: 'contradicted' }
      },
      { now: NOW, id: 's7' }
    )

    expect(dim(result, 'evidence_support').score).toBe(25)
    expect(result.factStatus).toBe('conflicting')
    expect(result.limitations).toContain('graph_contradiction')
  })

  it('S8: single third-party source scores 50 and partial support', () => {
    const result = evaluate(
      {
        content: content({
          author: '作者',
          publishedAt: '2026-10-01T00:00:00.000Z',
          thirdPartySources: [{ url: 'https://a.com/1', domain: 'a.com', independent: true }]
        }),
        claims: [{ text: '转述说法', status: 'partially_supported', evidenceIds: ['e1'] }]
      },
      { now: NOW, id: 's8' }
    )

    expect(dim(result, 'source_transparency').score).toBe(50)
    expect(dim(result, 'evidence_support').score).toBe(50)
    expect(result.factStatus).toBe('partially_supported')
  })

  it('S9: eleven months old scores 75 on timeliness', () => {
    const result = evaluate(
      {
        content: content({
          author: '作者',
          publishedAt: '2025-12-16T00:00:00.000Z',
          hasOriginalMaterial: true
        }),
        claims: []
      },
      { now: NOW, id: 's9' }
    )

    expect(dim(result, 'timeliness').score).toBe(75)
  })

  it('S10: media report without original material scores 50 and insufficient', () => {
    const result = evaluate(
      {
        content: content({
          author: '记者',
          publishedAt: '2026-10-01T00:00:00.000Z',
          thirdPartySources: [
            { url: 'https://media.com/1', domain: 'media.com', independent: true }
          ]
        }),
        claims: [{ text: '报道说法', status: 'insufficient', evidenceIds: ['e1'] }]
      },
      { now: NOW, id: 's10' }
    )

    expect(dim(result, 'source_transparency').score).toBe(50)
    expect(dim(result, 'evidence_support').score).toBe(50)
    expect(result.factStatus).toBe('insufficient')
  })

  it('S11: forged publisher forces source transparency to 0', () => {
    const result = evaluate(
      {
        content: content({ author: '冒充机构', text: '伪造内容', forgedPublisher: true }),
        claims: []
      },
      { now: NOW, id: 's11' }
    )

    expect(dim(result, 'source_transparency').score).toBe(0)
    expect(result.warnings).toContain('forged_publisher')
  })
})
