import type {
  DiagnosisDomainKey,
  DiagnosisDomainOutcome,
  DiagnosisDomainStatus,
  DiagnosisEntityProfile
} from '@goodnews/contracts'
import type { ResolvedModelConfig } from '../model-config/service.js'
import { searchWithDeepSeek, usableDeepSeekKey } from './deepseek-search.js'
import { searchWeb } from './search.js'

export type DomainHit = {
  domain: DiagnosisDomainKey
  title: string
  url: string
  snippet: string
  sourceName: string
  publishedAt: string | null
}

export type DomainRun = {
  key: DiagnosisDomainKey
  label: string
  status: DiagnosisDomainOutcome
  hits: DomainHit[]
  durationMs: number
  message: string | null
}

type DomainDefinition = {
  key: DiagnosisDomainKey
  label: string
  site: string
  timeoutMs: number
  language: 'zh' | 'en'
}

const DOMAINS: DomainDefinition[] = [
  {
    key: 'gov_cn',
    label: '中国政府网/人民网/新华网',
    site: '(site:gov.cn OR site:people.com.cn OR site:xinhuanet.com)',
    timeoutMs: 15_000,
    language: 'zh'
  },
  { key: 'bing_zh', label: 'Bing 中文', site: '', timeoutMs: 12_000, language: 'zh' },
  {
    key: 'reuters',
    label: 'Reuters',
    site: 'site:reuters.com',
    timeoutMs: 12_000,
    language: 'en'
  },
  { key: 'ap', label: 'AP', site: 'site:apnews.com', timeoutMs: 12_000, language: 'en' },
  {
    key: 'bbc',
    label: 'BBC',
    site: '(site:bbc.com OR site:bbc.co.uk)',
    timeoutMs: 12_000,
    language: 'en'
  },
  {
    key: 'youtube',
    label: 'YouTube',
    site: 'site:youtube.com',
    timeoutMs: 12_000,
    language: 'en'
  },
  {
    key: 'fact_check',
    label: '事实核查机构',
    site: '(site:politifact.com OR site:snopes.com OR site:factcheck.org)',
    timeoutMs: 12_000,
    language: 'en'
  }
]

function buildQuery(domain: DomainDefinition, profile: DiagnosisEntityProfile, zhQuery: string): string {
  const base = domain.language === 'en' ? (profile.englishQuery ?? zhQuery) : zhQuery
  return `${base} ${domain.site}`.trim()
}

function toHits(domain: DiagnosisDomainKey, items: Array<{
  title: string
  url: string
  snippet: string
  sourceName: string
  publishedAt?: string | null
}>): DomainHit[] {
  return items.map((item) => ({
    domain,
    title: item.title,
    url: item.url,
    snippet: item.snippet,
    sourceName: item.sourceName,
    publishedAt: item.publishedAt ?? null
  }))
}

async function runDeepSeekDomain(
  domain: DomainDefinition,
  query: string,
  config: ResolvedModelConfig,
  signal: AbortSignal
): Promise<DomainRun> {
  const started = Date.now()
  let lastError = ''

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const results = await searchWithDeepSeek(
        query,
        config,
        AbortSignal.any([signal, AbortSignal.timeout(domain.timeoutMs)]),
        6
      )
      const hits = toHits(
        domain.key,
        results.map((item) => ({
          title: item.title,
          url: item.url,
          snippet: item.snippet || item.summary,
          sourceName: item.siteName,
          publishedAt: item.publishedAt
        }))
      )

      return {
        key: domain.key,
        label: domain.label,
        status: hits.length > 0 ? 'ok' : 'empty',
        hits,
        durationMs: Date.now() - started,
        message: hits.length > 0 ? null : '该域未返回结果'
      }
    } catch (error) {
      lastError = error instanceof Error ? error.message : '检索失败'
    }
  }

  return {
    key: domain.key,
    label: domain.label,
    status: 'failed',
    hits: [],
    durationMs: Date.now() - started,
    message: `该域检索失败：${lastError}`
  }
}

async function runHtmlDomain(
  domain: DomainDefinition,
  query: string,
  signal: AbortSignal
): Promise<DomainRun> {
  const started = Date.now()
  try {
    const results = await searchWeb(query, signal)
    const hits = toHits(domain.key, results)
    return {
      key: domain.key,
      label: domain.label,
      status: hits.length > 0 ? 'ok' : 'empty',
      hits,
      durationMs: Date.now() - started,
      message: hits.length > 0 ? null : '该域未返回结果'
    }
  } catch (error) {
    return {
      key: domain.key,
      label: domain.label,
      status: 'failed',
      hits: [],
      durationMs: Date.now() - started,
      message: error instanceof Error ? error.message : '检索失败'
    }
  }
}

export async function runDefaultDomains(
  zhQuery: string,
  profile: DiagnosisEntityProfile,
  config: ResolvedModelConfig | null,
  signal: AbortSignal
): Promise<DomainRun[]> {
  const hasKey = Boolean(config && usableDeepSeekKey(config))

  return Promise.all(
    DOMAINS.map((domain) => {
      if (hasKey && config) {
        return runDeepSeekDomain(domain, buildQuery(domain, profile, zhQuery), config, signal)
      }

      if (domain.key === 'gov_cn' || domain.key === 'bing_zh') {
        return runHtmlDomain(domain, buildQuery(domain, profile, zhQuery), signal)
      }

      return Promise.resolve<DomainRun>({
        key: domain.key,
        label: domain.label,
        status: 'skipped',
        hits: [],
        durationMs: 0,
        message: '未配置 DeepSeek 官方 Key，该域未检索'
      })
    })
  )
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