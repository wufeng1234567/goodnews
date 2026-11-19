import type {
  DiagnosisDetector,
  DiagnosisDomainKey,
  DiagnosisEntityProfile,
  DiagnosisTopic
} from '@goodnews/contracts'
import type { ResolvedModelConfig } from '../../model-config/service.js'
import {
  buildQuery,
  domainsForTopic,
  toDomainStatuses,
  uncoveredDomains,
  type DomainDefinition,
  type DomainRun
} from '../domains.js'
import { searchWithChain } from '../search-providers/index.js'
import type { PlannedQuery, SearchChannel } from '../search-providers/types.js'
import { withTimeout } from './timeout.js'
import type { Stage, StageDeps } from './types.js'

const SEARCH_TIMEOUT_MS = 60_000
const HITS_PER_DOMAIN = 6

const TOPIC_LABELS: Record<DiagnosisTopic, string> = {
  health: '健康',
  science: '科学',
  tech: '科技',
  policy: '政策',
  finance: '财经',
  education: '教育',
  general: '综合'
}

export type DomainQuery = {
  text: string
  claimIndex?: number
}

/** 为当前问题领域内的每个域分配检索式：同 channel 按顺序分配，不够时回退规则检索式。 */
export function buildDomainQueries(
  planned: PlannedQuery[],
  profile: DiagnosisEntityProfile,
  zhQuery: string,
  domains: DomainDefinition[]
): Map<DiagnosisDomainKey, DomainQuery> {
  const byChannel = new Map<SearchChannel, PlannedQuery[]>()
  for (const query of planned) {
    const list = byChannel.get(query.channel) ?? []
    list.push(query)
    byChannel.set(query.channel, list)
  }

  const cursor = new Map<SearchChannel, number>()
  const result = new Map<DiagnosisDomainKey, DomainQuery>()

  for (const domain of domains) {
    const channel = domain.channel
    const list = byChannel.get(channel) ?? []
    const index = cursor.get(channel) ?? 0
    cursor.set(channel, index + 1)

    const picked = list[index] ?? list[0]
    const base = picked?.text ?? buildQuery(domain, profile, zhQuery)
    const restricted =
      domain.strictSite && domain.site && !base.includes('site:')
        ? `${base} ${domain.site}`.trim()
        : base

    result.set(domain.key, {
      text: restricted,
      ...(picked?.claimIndex === undefined ? {} : { claimIndex: picked.claimIndex })
    })
  }

  return result
}

async function runDomain(
  domain: DomainDefinition,
  query: DomainQuery | undefined,
  deps: StageDeps,
  config: ResolvedModelConfig,
  now: Date,
  signal: AbortSignal
): Promise<DomainRun> {
  const started = Date.now()

  if (!query) {
    return {
      key: domain.key,
      label: domain.label,
      status: 'skipped',
      hits: [],
      durationMs: 0,
      message: '没有可用检索式'
    }
  }

  try {
    const result = await searchWithChain({
      query: query.text,
      limit: HITS_PER_DOMAIN,
      signal: AbortSignal.any([signal, AbortSignal.timeout(domain.timeoutMs)]),
      config,
      cache: deps.repo,
      now
    })

    const hits = result.hits.map((hit) => ({
      domain: domain.key,
      ...hit,
      ...(query.claimIndex === undefined ? {} : { claimIndex: query.claimIndex })
    }))

    return {
      key: domain.key,
      label: domain.label,
      status: hits.length > 0 ? 'ok' : 'empty',
      hits,
      durationMs: Date.now() - started,
      message: hits.length > 0 ? null : `${result.provider} 未返回结果`
    }
  } catch (error) {
    return {
      key: domain.key,
      label: domain.label,
      status: 'failed',
      hits: [],
      durationMs: Date.now() - started,
      message: `该域检索失败：${error instanceof Error ? error.message : '检索失败'}`
    }
  }
}

/** 阶段 3：按问题领域选定来源域，按 LLM 检索式走 provider 链。 */
export const searchStage: Stage = {
  name: 'search',
  async run(ctx, deps) {
    const started = Date.now()
    const config = deps.modelConfig.resolve()
    ctx.config = config

    const profile = ctx.profile
    const zhQuery = ctx.query

    if (!profile || !zhQuery) {
      return { status: 'failed', warnings: ['缺少检索条件，已跳过多域检索'] }
    }

    const claims = ctx.parsed?.claims ?? []
    const checkable = claims.filter((claim) => claim.verifiability !== 'internal_policy')
    const allInternal = claims.length > 0 && checkable.length === 0
    const allReused =
      claims.length > 0 && (ctx.reusedClaimIds?.size ?? 0) >= claims.length

    if (allInternal || allReused) {
      ctx.runs = []
      ctx.domains = []
      ctx.uncoveredDomains = []
      ctx.hits = []
      ctx.detectors.push({
        key: 'source_retrieval',
        status: 'skipped',
        durationMs: Date.now() - started,
        message: allReused ? '本次问题与上一轮相同，复用已有证据' : '本次问题属于组织内部规定，未做外部检索'
      })
      return {
        status: 'skipped',
        warnings: [
          allReused
            ? '本次问题与上一轮相同，已复用已有证据'
            : '本次问题属于组织内部规定，公开检索无法确认'
        ]
      }
    }

    const topic = profile.topic ?? 'general'
    const domains = domainsForTopic(topic)
    const queries = buildDomainQueries(ctx.queries ?? [], profile, zhQuery, domains)

    let runs: DomainRun[] = []
    let status: DiagnosisDetector['status'] = 'failed'
    let message: string | null = null

    const total = domains.length
    let finished = 0
    ctx.progress?.(`正在并行检索 ${total} 个${TOPIC_LABELS[topic]}类来源域（0/${total}）`)

    try {
      runs = await withTimeout(
        (signal) =>
          Promise.all(
            domains.map(async (domain) => {
              const run = await runDomain(
                domain,
                queries.get(domain.key),
                deps,
                config,
                ctx.now,
                signal
              )
              finished += 1
              ctx.progress?.(`正在检索来源（${finished}/${total} 个域已返回）`)
              return run
            })
          ),
        SEARCH_TIMEOUT_MS,
        '多域检索'
      )
      const okCount = runs.filter((run) => run.status === 'ok').length
      status = okCount > 0 ? 'ok' : 'degraded'
      message = `已检索 ${runs.length} 域，成功 ${okCount} 域`
    } catch (error) {
      status = 'failed'
      message = error instanceof Error ? error.message : '多域检索失败'
    }

    ctx.runs = runs
    ctx.domains = toDomainStatuses(runs)
    ctx.uncoveredDomains = uncoveredDomains(runs)
    ctx.detectors.push({
      key: 'source_retrieval',
      status,
      durationMs: Date.now() - started,
      message
    })

    return { status }
  }
}