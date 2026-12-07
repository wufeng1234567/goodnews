import { describe, expect, it } from 'vitest'
import type { DiagnosisCard, DiagnosisPoint } from '../src/api/resources'
import { CONCLUSION_NOTE, buildDiagnosisConclusion } from '../src/views/diagnose/conclusion'

function point(overrides: Partial<DiagnosisPoint>): DiagnosisPoint {
  return {
    id: 'p-1',
    summary: '摘要',
    sourceIdentity: 'media',
    sourceName: '某媒体',
    url: 'https://example.com/p1',
    publishedAt: null,
    relation: 'context',
    stance: null,
    excerpt: '',
    ...overrides
  }
}

function card(overrides: Partial<DiagnosisCard>): DiagnosisCard {
  return {
    id: 'c-1',
    inputText: '输入',
    imageUrls: [],
    understanding: '理解',
    entityProfile: {
      language: 'zh',
      region: 'domestic',
      questionType: 'statement',
      timeHint: null,
      speechType: null,
      occasion: null,
      englishQuery: null
    },
    headline: '标题',
    tags: [],
    entities: [],
    claims: [],
    evidence: [],
    points: [],
    contradictions: [],
    notFound: [],
    domains: [],
    uncoveredDomains: [],
    nextSteps: [],
    searchLinks: [],
    detectors: [],
    needsHumanReview: true,
    createdAt: '2026-11-19T00:00:00.000Z',
    ...overrides
  }
}

describe('buildDiagnosisConclusion', () => {
  it('asks for human confirmation when only media materials exist', () => {
    const conclusion = buildDiagnosisConclusion(
      card({
        points: [
          point({ id: 'p-1', relation: 'supports', sourceName: '环球时报' }),
          point({ id: 'p-2', relation: 'context', sourceName: '求是网' })
        ],
        notFound: ['没有找到相关的视频原话'],
        uncoveredDomains: ['Reuters：没有找到相关页面', 'AP：没有找到相关页面']
      })
    )

    expect(conclusion.verdict).toContain('官方原文')
    expect(conclusion.confirmed[0]).toContain('共整理 2 条公开材料')
    expect(conclusion.unconfirmed).toContain('没有找到相关的视频原话')
    expect(conclusion.unconfirmed.join('')).toContain('2 类来源未覆盖：路透社、美联社。')
    expect(conclusion.unconfirmed.join('')).toContain('没有找到官方原文或一手文件')
  })

  it('calls out authoritative sources when they support the claim', () => {
    const conclusion = buildDiagnosisConclusion(
      card({
        points: [
          point({
            id: 'p-1',
            relation: 'supports',
            sourceIdentity: 'primary',
            sourceName: '中国政府网'
          }),
          point({ id: 'p-2', relation: 'context', sourceIdentity: 'wire', sourceName: '新华社' })
        ]
      })
    )

    expect(conclusion.verdict).toContain('中国政府网')
    expect(conclusion.confirmed.join('')).toContain('可核对的一手来源：中国政府网')
    expect(conclusion.confirmed.join('')).toContain('国际通讯社报道：新华社')
    expect(conclusion.unconfirmed.join('')).not.toContain('没有找到官方原文')
  })

  it('does not pick a side when sources contradict each other', () => {
    const conclusion = buildDiagnosisConclusion(
      card({
        points: [
          point({ id: 'p-1', relation: 'supports' }),
          point({ id: 'p-2', relation: 'refutes' })
        ],
        contradictions: [{ label: '说法一（支持）', pointIds: ['p-1'] }]
      })
    )

    expect(conclusion.verdict).toContain('并列')
    expect(conclusion.confirmed.join('')).toContain('1 组并列说法')
  })

  it('says no conclusion is possible when there are no materials', () => {
    const conclusion = buildDiagnosisConclusion(card({}))

    expect(conclusion.verdict).toContain('没有找到可用的公开材料')
    expect(conclusion.confirmed).toEqual([])
    expect(conclusion.fullText).toContain('【还不能确认】')
  })

  it('calls out background-only materials', () => {
    const conclusion = buildDiagnosisConclusion(
      card({
        points: [
          point({ id: 'p-1', relation: 'context' }),
          point({ id: 'p-2', relation: 'context' })
        ]
      })
    )

    expect(conclusion.verdict).toContain('2 条材料')
    expect(conclusion.verdict).toContain('背景信息')
  })

  it('includes blocker findings and the disclaimer in the copyable text', () => {
    const conclusion = buildDiagnosisConclusion(
      card({
        points: [point({ id: 'p-1', relation: 'supports' })],
        reviews: [
          {
            reviewerId: 'evidence',
            version: 'v1',
            degraded: false,
            durationMs: 10,
            findings: [
              {
                severity: 'blocker',
                target: 'p-1',
                code: 'no_body',
                message: '摘要没有正文支撑',
                suggestion: '抓取正文后重新概括'
              }
            ]
          }
        ],
        nextSteps: [{ label: '中国政府网站内搜索', url: 'https://example.com/search' }]
      })
    )

    expect(conclusion.unconfirmed.join('')).toContain('专家复核提出 1 条严重提示')
    expect(conclusion.next).toEqual([
      { label: '中国政府网站内搜索', url: 'https://example.com/search' }
    ])
    expect(conclusion.fullText).toContain('【建议下一步】')
    expect(conclusion.fullText).toContain(CONCLUSION_NOTE)
  })
})