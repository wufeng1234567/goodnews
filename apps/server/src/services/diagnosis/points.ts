import { randomUUID } from 'node:crypto'
import type {
  DiagnosisContradiction,
  DiagnosisEntity,
  DiagnosisEntityProfile,
  DiagnosisEvidenceRelation,
  DiagnosisPoint,
  DiagnosisSearchLink,
  DiagnosisSourceIdentity
} from '@goodnews/contracts'
import { DIAGNOSIS_QUESTION_LABELS } from '@goodnews/contracts'
import type { LlmClient } from '../llm/client.js'
import type { DomainHit, DomainRun } from './domains.js'

const IDENTITY_BY_DOMAIN: Record<string, DiagnosisSourceIdentity> = {
  gov_cn: 'primary',
  bing_zh: 'media',
  reuters: 'wire',
  ap: 'wire',
  bbc: 'media',
  youtube: 'personal',
  fact_check: 'fact_check'
}

const DOMAIN_RANK: Record<string, number> = {
  gov_cn: 0,
  fact_check: 1,
  reuters: 2,
  ap: 2,
  bbc: 3,
  bing_zh: 4,
  youtube: 5
}

const SUMMARY_PROMPT = `你是信息核查助手。请阅读用户问题和检索到的来源，为每条来源生成一句“谁说了什么”，并判断它与用户问题的关系。
只输出 JSON 数组，顺序与输入一致，不要解释、不要 Markdown：
[{"summary":"...","relation":"supports|refutes|context|unknown"}]
要求：
- summary 不超过 40 字，必须基于标题/摘要，不得编造来源没有的内容。
- relation 只能是 supports（支持用户问的说法）、refutes（反驳）、context（补充语境）、unknown。
- 如果来源只是背景介绍，用 context。`

const INTENT_HINTS: Record<string, string> = {
  statement: '原话 视频 文字稿',
  verification: '官方 通报 辟谣',
  timeline: '官方 日程',
  price: '官网 价格'
}

function identityOf(hit: DomainHit): DiagnosisSourceIdentity {
  if (hit.domain === 'gov_cn') {
    try {
      const host = new URL(hit.url).hostname
      if (host === 'gov.cn' || host.endsWith('.gov.cn')) return 'primary'
    } catch {
      // 无法解析时按媒体处理
    }
    return 'media'
  }
  return IDENTITY_BY_DOMAIN[hit.domain] ?? 'media'
}

function inferRelation(hit: DomainHit): DiagnosisEvidenceRelation {
  const text = `${hit.title} ${hit.snippet}`
  if (/否认|不支持|拒绝|辟谣|不实|错误|没有说过/.test(text)) return 'refutes'
  if (/确认|支持|宣布|证实|表示|声明/.test(text)) return 'supports'
  return 'context'
}

function parseSummaryArray(raw: string): Array<{ summary: string; relation: DiagnosisEvidenceRelation }> | null {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1]
  const candidate = fenced ?? raw
  const start = candidate.indexOf('[')
  const end = candidate.lastIndexOf(']')
  if (start < 0 || end <= start) return null

  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1)) as unknown
    if (!Array.isArray(parsed)) return null
    return parsed.map((entry) => {
      const record = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {}
      const relation = record.relation
      return {
        summary: typeof record.summary === 'string' ? record.summary.trim() : '',
        relation:
          relation === 'supports' || relation === 'refutes' || relation === 'context'
            ? relation
            : ('unknown' as DiagnosisEvidenceRelation)
      }
    })
  } catch {
    return null
  }
}

async function summarizeWithLlm(
  hits: DomainHit[],
  text: string,
  llm: LlmClient,
  signal: AbortSignal
): Promise<Array<{ summary: string; relation: DiagnosisEvidenceRelation }> | null> {
  if (!llm.hasApiKey() || hits.length === 0) return null

  const listing = hits
    .map(
      (hit, index) =>
        `${index + 1}. ${hit.sourceName}：${hit.title} — ${hit.snippet.slice(0, 120)}`
    )
    .join('\n')

  try {
    const raw = await llm.complete(
      [
        { role: 'system', content: SUMMARY_PROMPT },
        { role: 'user', content: `用户问题：${text}\n来源：\n${listing}` }
      ],
      signal
    )
    return parseSummaryArray(raw)
  } catch {
    return null
  }
}

export function buildContradictions(points: DiagnosisPoint[]): DiagnosisContradiction[] {
  const supports = points.filter((point) => point.relation === 'supports')
  const refutes = points.filter((point) => point.relation === 'refutes')
  if (supports.length === 0 || refutes.length === 0) return []

  for (const point of supports) point.stance = 'claim_a'
  for (const point of refutes) point.stance = 'claim_b'

  return [
    { label: '说法一（支持）', pointIds: supports.map((point) => point.id) },
    { label: '说法二（反驳）', pointIds: refutes.map((point) => point.id) }
  ]
}

export async function buildPoints(
  hits: DomainHit[],
  text: string,
  llm: LlmClient,
  signal: AbortSignal
): Promise<{ points: DiagnosisPoint[]; contradictions: DiagnosisContradiction[] }> {
  const ordered = [...hits]
    .sort((a, b) => (DOMAIN_RANK[a.domain] ?? 9) - (DOMAIN_RANK[b.domain] ?? 9))
    .slice(0, 8)

  if (ordered.length === 0) return { points: [], contradictions: [] }

  const summaries = await summarizeWithLlm(ordered, text, llm, signal)

  const points: DiagnosisPoint[] = ordered.map((hit, index) => {
    const generated = summaries?.[index]
    return {
      id: randomUUID(),
      summary: generated?.summary || `${hit.sourceName}：${hit.title.slice(0, 50)}`,
      sourceIdentity: identityOf(hit),
      sourceName: hit.sourceName,
      url: hit.url,
      publishedAt: hit.publishedAt,
      relation: generated?.relation ?? inferRelation(hit),
      stance: null,
      excerpt: hit.snippet.slice(0, 200)
    }
  })

  return { points, contradictions: buildContradictions(points) }
}

export function buildUnderstanding(
  entities: DiagnosisEntity[],
  profile: DiagnosisEntityProfile
): string {
  const subjects = entities
    .filter((entity) => entity.type !== 'time' && entity.type !== 'number')
    .map((entity) => entity.name)
    .slice(0, 4)
    .join('、')

  const question = DIAGNOSIS_QUESTION_LABELS[profile.questionType]
  const time = profile.timeHint
    ? `时间线索：${profile.timeHint}。`
    : '未指定时间，已按多个时期分别检索。'

  return `你在问「${question}」：${subjects || '未识别到明确对象'}。${time}`
}

export function buildNotFound(runs: DomainRun[], profile: DiagnosisEntityProfile): string[] {
  const notFound: string[] = []
  const byKey = new Map(runs.map((run) => [run.key, run]))

  const youtube = byKey.get('youtube')
  if (youtube && youtube.status !== 'ok') {
    notFound.push('未找到相关视频原话（已检索 YouTube）')
  }

  const factCheck = byKey.get('fact_check')
  if (factCheck && factCheck.status !== 'ok') {
    notFound.push('未找到事实核查机构的相关条目（PolitiFact / Snopes / FactCheck.org）')
  }

  const gov = byKey.get('gov_cn')
  if (gov && gov.status !== 'ok' && profile.region === 'domestic') {
    notFound.push('未找到中国政府网/人民网/新华网的直接来源')
  }

  if (runs.every((run) => run.status !== 'ok')) {
    notFound.push('所有检索域均未返回结果')
  }

  return notFound
}

function encode(value: string): string {
  return encodeURIComponent(value)
}

export function buildNextSteps(
  text: string,
  entities: DiagnosisEntity[],
  profile: DiagnosisEntityProfile
): DiagnosisSearchLink[] {
  const keyword =
    entities
      .filter((entity) => entity.type !== 'time')
      .map((entity) => entity.name)
      .slice(0, 4)
      .join(' ') || text.slice(0, 40)

  const links: DiagnosisSearchLink[] = []
  const intent = INTENT_HINTS[profile.questionType] ?? ''

  if (profile.questionType === 'statement') {
    links.push({
      label: 'YouTube 搜索原话/视频',
      url: `https://www.youtube.com/results?search_query=${encode(`${keyword} ${intent}`)}`
    })
    links.push({
      label: 'X（Twitter）搜索',
      url: `https://x.com/search?q=${encode(keyword)}`
    })
  }

  if (profile.questionType === 'verification') {
    links.push({
      label: 'Google Fact Check Explorer',
      url: `https://toolbox.google.com/factcheck/explorer/search/${encode(keyword)}`
    })
    links.push({
      label: 'Snopes 搜索',
      url: `https://www.snopes.com/?s=${encode(keyword)}`
    })
  }

  links.push({
    label: '中国政府网站内搜索',
    url: `https://sousuo.www.gov.cn/sousuo/search.shtml?code=17da70961a7&searchWord=${encode(keyword)}`
  })
  links.push({
    label: 'Reuters 搜索',
    url: `https://www.reuters.com/site-search/?query=${encode(keyword)}`
  })

  return links.slice(0, 4)
}