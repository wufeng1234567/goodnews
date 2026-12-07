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

import type { LlmClient } from '../llm/client.js'
import { getPrompt } from '../llm/prompts/index.js'
import type { DomainHit, DomainRun } from './domains.js'

const IDENTITY_BY_DOMAIN: Record<string, DiagnosisSourceIdentity> = {
  gov_cn: 'primary',
  health_official: 'primary',
  edu_official: 'primary',
  tech_official: 'primary',
  academic: 'primary',
  bing_zh: 'media',
  en_web: 'media',
  reuters: 'wire',
  ap: 'wire',
  bbc: 'media',
  youtube: 'personal',
  fact_check: 'fact_check'
}

const IDENTITY_RANK: Record<DiagnosisSourceIdentity, number> = {
  primary: 0,
  official_response: 1,
  fact_check: 2,
  wire: 3,
  media: 4,
  personal: 5
}

const PRIMARY_HOSTS = [
  'gov.cn',
  'gov',
  'who.int',
  'un.org',
  'europa.eu',
  'github.com',
  'huggingface.co',
  'arxiv.org',
  'openreview.net',
  'nature.com',
  'science.org',
  'thelancet.com',
  'nejm.org',
  'pubmed.ncbi.nlm.nih.gov',
  'openai.com',
  'anthropic.com',
  'deepmind.google',
  'blog.google',
  'ai.meta.com',
  'minimaxi.com',
  'minimax.io',
  'deepseek.com',
  'qwenlm.github.io',
  'mistral.ai',
  'x.ai',
  'nvidia.com',
  'apple.com',
  'microsoft.com'
]

const WIRE_HOSTS = [
  'reuters.com',
  'apnews.com',
  'afp.com',
  'bloomberg.com',
  'xinhuanet.com',
  'people.com.cn'
]

const FACT_CHECK_HOSTS = ['politifact.com', 'snopes.com', 'factcheck.org', 'fullfact.org']

const PERSONAL_HOSTS = [
  'github.io',
  'medium.com',
  'substack.com',
  'news.ycombinator.com',
  'reddit.com',
  'x.com',
  'twitter.com',
  'youtube.com',
  'zhihu.com',
  'csdn.net',
  'jianshu.com'
]

const INTENT_HINTS: Record<string, string> = {
  statement: '原话 视频 文字稿',
  verification: '官方 通报 辟谣',
  timeline: '官方 日程',
  price: '官网 价格'
}

function hostMatches(hostname: string, rule: string): boolean {
  return hostname === rule || hostname.endsWith(`.${rule}`)
}

export function identityOf(hit: Pick<DomainHit, 'domain' | 'url'>): DiagnosisSourceIdentity {
  try {
    const host = new URL(hit.url).hostname.toLowerCase().replace(/^www\./, '')
    if (PRIMARY_HOSTS.some((rule) => hostMatches(host, rule))) return 'primary'
    if (FACT_CHECK_HOSTS.some((rule) => hostMatches(host, rule))) return 'fact_check'
    if (WIRE_HOSTS.some((rule) => hostMatches(host, rule))) return 'wire'
    if (PERSONAL_HOSTS.some((rule) => hostMatches(host, rule))) return 'personal'
  } catch {
    // 无法解析 URL 时回退域映射
  }
  return IDENTITY_BY_DOMAIN[hit.domain] ?? 'media'
}

function inferRelation(hit: DomainHit): DiagnosisEvidenceRelation {
  const text = `${hit.title} ${hit.snippet}`
  if (/否认|不支持|拒绝|辟谣|不实|错误|没有说过/.test(text)) return 'refutes'
  if (/确认|支持|宣布|证实|表示|声明|发布|开源|released|announces/i.test(text)) return 'supports'
  return 'context'
}

function parseSummaryArray(
  raw: string
): Array<{ summary: string; relation: DiagnosisEvidenceRelation }> | null {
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
        `${index + 1}. ${hit.sourceName} - ${hit.title} -- ${hit.snippet.slice(0, 180)}`
    )
    .join('\n')

  try {
    const raw = await llm.complete(
      [
        { role: 'system', content: getPrompt('diagnosis.summary').body },
        { role: 'user', content: `User question: ${text}\nSources:\n${listing}` }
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
    .sort((a, b) => IDENTITY_RANK[identityOf(a)] - IDENTITY_RANK[identityOf(b)])
    .slice(0, 8)

  if (ordered.length === 0) return { points: [], contradictions: [] }

  const summaries = await summarizeWithLlm(ordered, text, llm, signal)

  const points: DiagnosisPoint[] = ordered.map((hit, index) => {
    const generated = summaries?.[index]
    return {
      id: randomUUID(),
      summary: generated?.summary || `${hit.sourceName}：${hit.title.slice(0, 60)}`,
      sourceIdentity: identityOf(hit),
      sourceName: hit.sourceName,
      url: hit.url,
      publishedAt: hit.publishedAt,
      relation: generated?.relation ?? inferRelation(hit),
      stance: null,
      excerpt: hit.snippet.slice(0, 220),
      ...(hit.claimIndex === undefined ? {} : { claimIndex: hit.claimIndex })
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

  const head = subjects ? `核查对象：${subjects}` : '核查对象：未提取到明确实体'
  return profile.timeHint ? `${head} · 时间：${profile.timeHint}` : head
}

export function buildNotFound(runs: DomainRun[], profile: DiagnosisEntityProfile): string[] {
  const notFound: string[] = []
  const byKey = new Map(runs.map((run) => [run.key, run]))

  const youtube = byKey.get('youtube')
  if (youtube && youtube.status !== 'ok') {
    notFound.push('没有找到相关的视频原话')
  }

  const factCheck = byKey.get('fact_check')
  if (factCheck && factCheck.status !== 'ok') {
    notFound.push('没有找到事实核查网站的相关条目')
  }

  const gov = byKey.get('gov_cn')
  if (gov && gov.status !== 'ok' && profile.region === 'domestic') {
    notFound.push('没有找到政府官网的直接来源')
  }

  if (runs.every((run) => run.status !== 'ok')) {
    notFound.push('这次搜索没有找到任何相关页面')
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

  if (profile.topic === 'tech') {
    const techQuery = profile.englishQuery || keyword
    links.push({
      label: 'GitHub 查仓库',
      url: `https://github.com/search?q=${encode(keyword)}&type=repositories`
    })
    links.push({
      label: 'HuggingFace 查模型',
      url: `https://huggingface.co/models?search=${encode(keyword)}`
    })
    links.push({
      label: 'arXiv 查论文',
      url: `https://arxiv.org/search/?query=${encode(techQuery)}&searchtype=all`
    })
    links.push({
      label: 'Bing 英文查官方',
      url: `https://www.bing.com/search?q=${encode(`${techQuery} official release`)}`
    })
    return links.slice(0, 4)
  }

  if (profile.topic === 'health' || profile.topic === 'science') {
    const sciQuery = profile.englishQuery || keyword
    links.push({
      label: 'PubMed 学术检索',
      url: `https://pubmed.ncbi.nlm.nih.gov/?term=${encode(sciQuery)}`
    })
    links.push({
      label: 'WHO 官网搜索',
      url: `https://www.who.int/home/search?query=${encode(sciQuery)}`
    })
    links.push({
      label: 'arXiv 检索',
      url: `https://arxiv.org/search/?query=${encode(sciQuery)}&searchtype=all`
    })
    return links.slice(0, 4)
  }

  if (profile.topic === 'education') {
    links.push({
      label: '教育部官网搜索',
      url: `https://www.bing.com/search?q=${encode(`${keyword} site:moe.gov.cn`)}`
    })
    links.push({
      label: 'Bing 检索',
      url: `https://cn.bing.com/search?q=${encode(keyword)}`
    })
    return links.slice(0, 4)
  }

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

  if (profile.region !== 'international') {
    links.push({
      label: '中国政府网站内搜索',
      url: `https://sousuo.www.gov.cn/sousuo/search.shtml?code=17da70961a7&searchWord=${encode(keyword)}`
    })
  }
  if (profile.region !== 'domestic') {
    links.push({
      label: '路透社搜索',
      url: `https://www.reuters.com/site-search/?query=${encode(keyword)}`
    })
  }
  links.push({
    label: 'Bing 搜索',
    url: `https://cn.bing.com/search?q=${encode(keyword)}`
  })

  return links.slice(0, 4)
}
