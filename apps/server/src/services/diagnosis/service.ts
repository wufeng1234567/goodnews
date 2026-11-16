import { randomUUID } from 'node:crypto'
import type {
  CreateDiagnosisRequest,
  DiagnosisCard,
  DiagnosisDetector,
  DiagnosisEntityProfile,
  DiagnosisEvidence,
  DiagnosisTag
} from '@goodnews/contracts'
import type { DiagnosisRepository } from '../../infra/db/repositories/diagnosis-repository.js'
import type { LlmClient } from '../llm/client.js'
import type { ModelConfigService } from '../model-config/service.js'
import { fallbackParse, parseInput } from './parser.js'
import { inferEntityProfile } from './profile.js'
import { runDefaultDomains, toDomainStatuses, uncoveredDomains, type DomainRun } from './domains.js'
import { buildNextSteps, buildNotFound, buildPoints, buildUnderstanding } from './points.js'
import { fetchExcerpt } from './search.js'

const PARSE_TIMEOUT_MS = 20_000
const SEARCH_TIMEOUT_MS = 60_000
const EXCERPT_TIMEOUT_MS = 8_000
const POINTS_TIMEOUT_MS = 20_000

async function withTimeout<T>(
  run: (signal: AbortSignal) => Promise<T>,
  ms: number,
  label: string
): Promise<T> {
  const signal = AbortSignal.timeout(ms)
  try {
    return await run(signal)
  } catch (error) {
    if (signal.aborted) throw new Error(`${label}超时（${ms}ms）`)
    throw error
  }
}

function buildZhQuery(
  parsed: { entities: Array<{ name: string; type: string }>; claims: Array<{ text: string }> },
  profile: DiagnosisEntityProfile
): string {
  const core = parsed.entities
    .filter((entity) => entity.type !== 'time')
    .map((entity) => entity.name)
    .slice(0, 4)

  const intent: Record<string, string> = {
    statement: '原话 视频 文字稿',
    verification: '官方 通报 辟谣',
    timeline: '官方 日程',
    price: '官网 价格'
  }

  return (
    [...core, intent[profile.questionType] ?? ''].filter(Boolean).join(' ') ||
    parsed.claims[0]?.text.slice(0, 60) ||
    ''
  )
}

function buildTags(
  text: string,
  points: Array<{ sourceIdentity: string; publishedAt: string | null }>,
  profile: DiagnosisEntityProfile,
  runs: DomainRun[],
  now: Date
): DiagnosisTag[] {
  const tags: DiagnosisTag[] = []
  const hasAny = points.length > 0
  const hasPrimary = points.some(
    (point) => point.sourceIdentity === 'primary' || point.sourceIdentity === 'official_response'
  )
  const youtube = runs.find((run) => run.key === 'youtube')

  if (!hasAny) tags.push('unverified')
  if (profile.questionType === 'statement' && (!youtube || youtube.status !== 'ok')) {
    tags.push('speech_attribution')
  }
  if (hasAny && hasPrimary) tags.push('no_issue_found')

  if (/近日|今天|刚刚|本周|昨日|昨天/.test(text)) {
    const dates = points
      .map((point) => point.publishedAt)
      .filter((value): value is string => Boolean(value))
      .map((value) => new Date(value))
      .filter((date) => !Number.isNaN(date.getTime()))
      .sort((a, b) => a.getTime() - b.getTime())

    const oldest = dates[0]
    if (oldest && now.getTime() - oldest.getTime() > 365 * 24 * 60 * 60 * 1000) {
      tags.push('stale_content')
    }
  }

  return [...new Set(tags)]
}

function buildHeadline(
  points: Array<{ sourceIdentity: string }>,
  contradictions: Array<unknown>
): string {
  if (points.length === 0) return '未检索到可追溯来源，需人工确认'
  if (contradictions.length > 0) {
    return `找到 ${points.length} 条观点，存在相互矛盾的说法，需人工判断`
  }

  const primary = points.filter(
    (point) => point.sourceIdentity === 'primary' || point.sourceIdentity === 'official_response'
  ).length

  if (primary > 0) {
    return `找到 ${points.length} 条观点，其中 ${primary} 条来自一手/官方来源，仍需核对原文`
  }
  return `找到 ${points.length} 条观点，但未见一手来源，建议继续核实`
}

export class DiagnosisService {
  constructor(
    private readonly repo: DiagnosisRepository,
    private readonly llm: LlmClient,
    private readonly modelConfig: ModelConfigService
  ) {}

  async diagnose(input: CreateDiagnosisRequest): Promise<DiagnosisCard> {
    const text = input.text.trim()
    const imageUrls = input.imageUrls ?? []
    const now = new Date()
    const createdAt = now.toISOString()
    const detectors: DiagnosisDetector[] = []

    const parseStarted = Date.now()
    let parsed = fallbackParse(text)
    let parseStatus: DiagnosisDetector['status'] = this.llm.hasApiKey() ? 'ok' : 'degraded'
    let parseMessage: string | null = this.llm.hasApiKey() ? null : '模型未配置，已使用规则抽取'

    if (this.llm.hasApiKey()) {
      try {
        const result = await withTimeout(
          (signal) => parseInput(this.llm, text, signal),
          PARSE_TIMEOUT_MS,
          '输入解析'
        )
        parsed = result.parsed
        parseStatus = result.degraded ? 'degraded' : 'ok'
        parseMessage = result.message
      } catch (error) {
        parseStatus = 'degraded'
        parseMessage = error instanceof Error ? error.message : '输入解析失败，已使用规则抽取'
      }
    }

    detectors.push({
      key: 'input_parse',
      status: parseStatus,
      durationMs: Date.now() - parseStarted,
      message: parseMessage
    })

    const profile = inferEntityProfile(text, parsed.entities)
    const config = this.modelConfig.resolve()
    const searchStarted = Date.now()
    let runs: DomainRun[] = []
    let searchStatus: DiagnosisDetector['status'] = 'failed'
    let searchMessage: string | null = null

    try {
      runs = await withTimeout(
        (signal) => runDefaultDomains(buildZhQuery(parsed, profile), profile, config, signal),
        SEARCH_TIMEOUT_MS,
        '多域检索'
      )
      const okCount = runs.filter((run) => run.status === 'ok').length
      searchStatus = okCount > 0 ? 'ok' : 'degraded'
      searchMessage = `已检索 ${runs.length} 域，成功 ${okCount} 域`
    } catch (error) {
      searchStatus = 'failed'
      searchMessage = error instanceof Error ? error.message : '多域检索失败'
    }

    const domains = toDomainStatuses(runs)
    const uncovered = uncoveredDomains(runs)

    detectors.push({
      key: 'source_retrieval',
      status: searchStatus,
      durationMs: Date.now() - searchStarted,
      message: searchMessage
    })

    const keywords = parsed.entities
      .filter((entity) => entity.type !== 'time')
      .map((entity) => entity.name)
      .slice(0, 5)

    if (keywords.length === 0 && parsed.claims[0]) {
      keywords.push(parsed.claims[0].text.slice(0, 30))
    }

    const deduped = new Map<string, (typeof runs)[number]['hits'][number]>()
    for (const run of runs) {
      for (const hit of run.hits) {
        if (!deduped.has(hit.url)) deduped.set(hit.url, hit)
      }
    }
    const uniqueHits = [...deduped.values()].slice(0, 10)

    const enrichedHits = await Promise.all(
      uniqueHits.map(async (hit, index) => {
        if (index >= 6) return hit
        const detail = await withTimeout(
          (signal) => fetchExcerpt(hit.url, keywords, signal, config),
          EXCERPT_TIMEOUT_MS,
          '正文抓取'
        ).catch(() => null)

        return detail
          ? { ...hit, snippet: detail.excerpt, publishedAt: detail.publishedAt ?? hit.publishedAt }
          : hit
      })
    )

    const { points, contradictions } = await withTimeout(
      (signal) => buildPoints(enrichedHits, text, this.llm, signal),
      POINTS_TIMEOUT_MS,
      '观点生成'
    )

    const evidence: DiagnosisEvidence[] = points.map((point) => ({
      id: point.id,
      claimId: parsed.claims[0]?.id ?? null,
      sourceName: point.sourceName,
      url: point.url,
      title: point.summary,
      publishedAt: point.publishedAt,
      excerpt: point.excerpt,
      relation: point.relation,
      sourceTier:
        point.sourceIdentity === 'primary' || point.sourceIdentity === 'official_response'
          ? 'official'
          : point.sourceIdentity === 'fact_check' || point.sourceIdentity === 'wire'
            ? 'media'
            : 'other'
    }))

    const tags = buildTags(text, points, profile, runs, now)
    const understanding = buildUnderstanding(parsed.entities, profile)
    const notFound = buildNotFound(runs, profile)
    const nextSteps = buildNextSteps(text, parsed.entities, profile)

    detectors.push({
      key: 'image_reverse',
      status: 'skipped',
      durationMs: 0,
      message:
        imageUrls.length > 0
          ? '图片反搜尚未接入，已在待核实线索中给出人工核查建议'
          : '未提供图片'
    })
    detectors.push({
      key: 'context_sampling',
      status: 'skipped',
      durationMs: 0,
      message: '默认不采集评论；如后续接入，仅做 50–200 条轻量抽样'
    })

    const card: DiagnosisCard = {
      id: randomUUID(),
      inputText: text,
      imageUrls,
      understanding,
      entityProfile: profile,
      headline: buildHeadline(points, contradictions),
      tags,
      entities: parsed.entities,
      claims: parsed.claims,
      evidence,
      points,
      contradictions,
      notFound,
      domains,
      uncoveredDomains: uncovered,
      nextSteps,
      searchLinks: nextSteps,
      detectors,
      needsHumanReview: true,
      createdAt
    }

    this.repo.save(card)
    return card
  }
}