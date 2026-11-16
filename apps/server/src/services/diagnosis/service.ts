import { randomUUID } from 'node:crypto'
import type {
  CreateDiagnosisRequest,
  DiagnosisCard,
  DiagnosisDetector,
  DiagnosisEvidence,
  DiagnosisTag
} from '@goodnews/contracts'
import type { DiagnosisRepository } from '../../infra/db/repositories/diagnosis-repository.js'
import type { LlmClient } from '../llm/client.js'
import type { ModelConfigService } from '../model-config/service.js'
import { fallbackParse, parseInput } from './parser.js'
import { buildManualSearchLinks, fetchExcerpt, searchPrimarySources, type SearchHit } from './search.js'

const PARSE_TIMEOUT_MS = 20_000
const SEARCH_TIMEOUT_MS = 25_000
const EXCERPT_TIMEOUT_MS = 8_000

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

function buildTags(text: string, evidence: DiagnosisEvidence[], now: Date): DiagnosisTag[] {
  const tags: DiagnosisTag[] = []
  const official = evidence.filter((item) => item.sourceTier === 'official')

  if (evidence.length === 0 || official.length === 0) tags.push('unverified')
  else tags.push('no_issue_found')

  if (/近日|今天|刚刚|本周|昨日|昨天/.test(text)) {
    const dates = evidence
      .map((item) => item.publishedAt)
      .filter((value): value is string => Boolean(value))
      .map((value) => new Date(value))
      .filter((date) => !Number.isNaN(date.getTime()))
      .sort((a, b) => a.getTime() - b.getTime())

    const oldest = dates[0]
    if (oldest && now.getTime() - oldest.getTime() > 365 * 24 * 60 * 60 * 1000) {
      tags.push('stale_content')
    }
  }

  return tags
}

function buildHeadline(evidence: DiagnosisEvidence[], officialCount: number): string {
  if (evidence.length === 0) return '未检索到可追溯来源，需人工确认'
  if (officialCount > 0) {
    return `找到 ${evidence.length} 条来源，其中 ${officialCount} 条来自官方/机构站点，仍需核对原文语境`
  }
  return `找到 ${evidence.length} 条来源，但未见官方一手来源，建议继续核实`
}

function buildNextSteps(evidence: DiagnosisEvidence[]): string[] {
  const steps: string[] = []
  const hasOfficial = evidence.some((item) => item.sourceTier === 'official')

  if (!hasOfficial) {
    steps.push('打开下方检索入口，在 gov.cn / 人民网站内搜索关键实体')
  }
  steps.push('打开官方原文，核对发布时间、数字与上下文是否被截取')
  steps.push('对图片做反向搜索，确认最早出现时间与原始出处')
  steps.push('证据不足时不要转发，等待官方通报或权威媒体核实')
  return steps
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

    const searchStarted = Date.now()
    let hits: SearchHit[] = []
    let searchStatus: DiagnosisDetector['status'] = 'skipped'
    let searchMessage: string | null = null
    let searchProvider = 'none'
    const config = this.modelConfig.resolve()

    try {
      const result = await withTimeout(
        (signal) => searchPrimarySources(parsed, signal, config),
        SEARCH_TIMEOUT_MS,
        '原始出处检索'
      )
      hits = result.hits
      searchStatus = result.degraded ? 'degraded' : 'ok'
      searchMessage = result.message
      searchProvider = result.provider
    } catch (error) {
      searchStatus = 'failed'
      searchMessage = error instanceof Error ? error.message : '原始出处检索失败'
    }

    detectors.push({
      key: 'source_retrieval',
      status: searchStatus,
      durationMs: Date.now() - searchStarted,
      message: [`provider=${searchProvider}`, searchMessage].filter(Boolean).join(' · ') || null
    })

    const keywords = parsed.entities
      .filter((entity) => entity.type !== 'time')
      .map((entity) => entity.name)
      .slice(0, 5)

    if (keywords.length === 0 && parsed.claims[0]) {
      keywords.push(parsed.claims[0].text.slice(0, 30))
    }

    const searchLinks = buildManualSearchLinks(keywords)

    const excerptResults = await Promise.all(
      hits.slice(0, 6).map(async (hit) => {
        const detail = await withTimeout(
          (signal) => fetchExcerpt(hit.url, keywords, signal, config),
          EXCERPT_TIMEOUT_MS,
          '正文抓取'
        ).catch(() => null)
        return { hit, detail }
      })
    )

    const evidence: DiagnosisEvidence[] = excerptResults.map(({ hit, detail }) => ({
      id: randomUUID(),
      claimId: parsed.claims[0]?.id ?? null,
      sourceName: hit.sourceName,
      url: hit.url,
      title: hit.title,
      publishedAt: detail?.publishedAt ?? hit.publishedAt ?? null,
      excerpt: detail?.excerpt ?? hit.snippet,
      relation: 'context',
      sourceTier: hit.sourceTier
    }))

    const officialCount = evidence.filter((item) => item.sourceTier === 'official').length
    const tags = buildTags(text, evidence, now)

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
      headline: buildHeadline(evidence, officialCount),
      tags,
      entities: parsed.entities,
      claims: parsed.claims,
      evidence,
      nextSteps: buildNextSteps(evidence),
      searchLinks,
      detectors,
      needsHumanReview: true,
      createdAt
    }

    this.repo.save(card)
    return card
  }
}