import type {
  DiagnosisDomainKey,
  DiagnosisDomainOutcome,
  DiagnosisDomainStatus,
  DiagnosisEntityProfile,
  DiagnosisTopic
} from '@goodnews/contracts'
import type { SearchChannel } from './search-providers/types.js'

export type DomainHit = {
  domain: DiagnosisDomainKey
  title: string
  url: string
  snippet: string
  sourceName: string
  publishedAt: string | null
  /** 该命中来自哪条原子陈述的检索式。 */
  claimIndex?: number
}

export type DomainRun = {
  key: DiagnosisDomainKey
  label: string
  status: DiagnosisDomainOutcome
  hits: DomainHit[]
  durationMs: number
  message: string | null
}

export type DomainDefinition = {
  key: DiagnosisDomainKey
  label: string
  site: string
  timeoutMs: number
  language: 'zh' | 'en'
  channel: SearchChannel
  /** 该域适用于哪些问题领域；检索阶段只跑与当前 topic 匹配的域。 */
  topics: DiagnosisTopic[]
  /** 是否强制追加 site: 限定。语义检索域（如 Bing 中文）不加，避免过窄。 */
  strictSite: boolean
}

export const DOMAINS: DomainDefinition[] = [
  {
    key: 'gov_cn',
    label: '中国政府网/人民网/新华网',
    site: '(site:gov.cn OR site:people.com.cn OR site:xinhuanet.com)',
    timeoutMs: 15_000,
    language: 'zh',
    channel: 'official',
    topics: ['policy'],
    strictSite: true
  },
  {
    key: 'health_official',
    label: '卫生健康机构',
    site: '(site:who.int OR site:nhc.gov.cn OR site:cdc.gov)',
    timeoutMs: 15_000,
    language: 'en',
    channel: 'official',
    topics: ['health'],
    strictSite: true
  },
  {
    key: 'edu_official',
    label: '教育部与高校官网',
    site: '(site:moe.gov.cn OR site:edu.cn OR site:gov.cn)',
    timeoutMs: 15_000,
    language: 'zh',
    channel: 'official',
    topics: ['education'],
    strictSite: true
  },
  {
    key: 'academic',
    label: '医学与学术文献',
    site: '(site:pubmed.ncbi.nlm.nih.gov OR site:nature.com OR site:thelancet.com OR site:nejm.org)',
    timeoutMs: 15_000,
    language: 'en',
    channel: 'academic',
    topics: ['health', 'science'],
    strictSite: true
  },
  {
    key: 'bing_zh',
    label: 'Bing 中文',
    site: '',
    timeoutMs: 12_000,
    language: 'zh',
    channel: 'media',
    topics: ['health', 'science', 'tech', 'policy', 'finance', 'general'],
    strictSite: false
  },
  {
    key: 'reuters',
    label: 'Reuters',
    site: 'site:reuters.com',
    timeoutMs: 12_000,
    language: 'en',
    channel: 'wire',
    topics: ['policy', 'finance', 'tech', 'science', 'general'],
    strictSite: true
  },
  {
    key: 'ap',
    label: 'AP',
    site: 'site:apnews.com',
    timeoutMs: 12_000,
    language: 'en',
    channel: 'wire',
    topics: ['policy', 'finance', 'tech', 'science', 'general'],
    strictSite: true
  },
  {
    key: 'bbc',
    label: 'BBC',
    site: '(site:bbc.com OR site:bbc.co.uk)',
    timeoutMs: 12_000,
    language: 'en',
    channel: 'media',
    topics: ['policy', 'finance', 'tech', 'science', 'health', 'general'],
    strictSite: true
  },
  {
    key: 'youtube',
    label: 'YouTube',
    site: 'site:youtube.com',
    timeoutMs: 12_000,
    language: 'en',
    channel: 'social',
    topics: ['general'],
    strictSite: true
  },
  {
    key: 'fact_check',
    label: '事实核查机构',
    site: '(site:politifact.com OR site:snopes.com OR site:factcheck.org)',
    timeoutMs: 12_000,
    language: 'en',
    channel: 'factcheck',
    topics: ['health', 'science', 'policy', 'education', 'general'],
    strictSite: true
  }
]

/** 按问题领域挑选检索域，避免健康类问题去政府网/通讯社空跑。 */
export function domainsForTopic(topic: DiagnosisTopic): DomainDefinition[] {
  const matched = DOMAINS.filter((domain) => domain.topics.includes(topic))
  if (matched.length > 0) return matched
  return DOMAINS.filter((domain) => domain.topics.includes('general'))
}

/** 规则检索式：LLM 未生成该域检索式时的兜底。 */
export function buildQuery(
  domain: DomainDefinition,
  profile: DiagnosisEntityProfile,
  zhQuery: string
): string {
  const base = domain.language === 'en' ? (profile.englishQuery ?? zhQuery) : zhQuery
  if (!domain.strictSite || !domain.site) return base
  return `${base} ${domain.site}`.trim()
}

export function toDomainStatuses(runs: DomainRun[]): DiagnosisDomainStatus[] {
  return runs.map((run) => ({
    key: run.key,
    label: run.label,
    status: run.status,
    resultCount: run.hits.length,
    durationMs: run.durationMs,
    message: run.message
  }))
}

export function uncoveredDomains(runs: DomainRun[]): string[] {
  return runs
    .filter((run) => run.status !== 'ok')
    .map((run) => `${run.label}：${run.message ?? '未返回结果'}`)
}