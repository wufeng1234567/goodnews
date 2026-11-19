import type { DiagnosisContext, Stage, StageDeps } from './types.js'
import type {
  DiagnosisReview,
  DiagnosisReviewFinding,
  DiagnosisReviewSeverity,
  DiagnosisReviewerId
} from '@goodnews/contracts'
import type { LlmMessage, LlmToolDefinition } from '../../llm/client.js'
import { getPrompt, type PromptId } from '../../llm/prompts/index.js'
import { searchWithChain } from '../search-providers/index.js'
import { extractJson } from '../parser.js'
import { withTimeout } from './timeout.js'

const REVIEW_TIMEOUT_MS = 45_000
const MAX_TOOL_ROUNDS = 2
const EVIDENCE_LIMIT = 5
const MAX_FINDINGS = 20
const MAX_EXCERPT_CHARS = 400

const SEARCH_EVIDENCE_TOOL: LlmToolDefinition = {
  type: 'function',
  function: {
    name: 'search_evidence',
    description: 'Search the web for additional evidence about one specific claim.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'A short search query in the user language' }
      },
      required: ['query'],
      additionalProperties: false
    }
  }
}

function parseQuery(raw: string): string {
  try {
    const parsed = JSON.parse(raw || '{}') as { query?: unknown }
    return typeof parsed.query === 'string' ? parsed.query.trim().slice(0, 200) : ''
  } catch {
    return ''
  }
}

async function runSearchEvidence(
  query: string,
  deps: StageDeps,
  ctx: DiagnosisContext,
  signal: AbortSignal
): Promise<string> {
  if (!query) return JSON.stringify({ error: '检索式为空' })

  const config = ctx.config ?? deps.modelConfig.resolve()
  const result = await searchWithChain({
    query,
    limit: EVIDENCE_LIMIT,
    signal,
    config,
    cache: deps.repo,
    now: ctx.now
  })

  return JSON.stringify({
    provider: result.provider,
    hits: result.hits.map((hit) => ({
      title: hit.title,
      url: hit.url,
      sourceName: hit.sourceName,
      publishedAt: hit.publishedAt,
      snippet: hit.snippet.slice(0, 240)
    }))
  })
}

type ReviewerConfig = {
  id: DiagnosisReviewerId
  prompt: PromptId
  version: string
}

export const REVIEWERS: ReviewerConfig[] = [
  { id: 'evidence', prompt: 'reviewer.evidence', version: 'v1' },
  { id: 'attribution', prompt: 'reviewer.attribution', version: 'v1' },
  { id: 'redteam', prompt: 'reviewer.redteam', version: 'v1' }
]

const SEVERITIES: DiagnosisReviewSeverity[] = ['blocker', 'warning', 'info']

export function isReviewEnabled(): boolean {
  return process.env.DIAGNOSIS_REVIEW !== 'off'
}

/** 严格解析 reviewer 输出；任何非法项丢弃，不抛错。 */
export function parseReviewFindings(raw: string): DiagnosisReviewFinding[] {
  const payload = extractJson(raw)
  if (!payload || typeof payload !== 'object') return []

  const findings = (payload as { findings?: unknown }).findings
  if (!Array.isArray(findings)) return []

  const parsed: DiagnosisReviewFinding[] = []
  for (const entry of findings.slice(0, MAX_FINDINGS)) {
    if (!entry || typeof entry !== 'object') continue
    const record = entry as Record<string, unknown>

    const message = typeof record.message === 'string' ? record.message.trim() : ''
    if (!message) continue

    const severity = SEVERITIES.includes(record.severity as DiagnosisReviewSeverity)
      ? (record.severity as DiagnosisReviewSeverity)
      : 'info'
    const target =
      typeof record.target === 'string' && record.target.trim()
        ? record.target.trim().slice(0, 80)
        : 'global'
    const code =
      typeof record.code === 'string' && record.code.trim()
        ? record.code.trim().slice(0, 60)
        : 'unspecified'
    const suggestion =
      typeof record.suggestion === 'string' && record.suggestion.trim()
        ? record.suggestion.trim().slice(0, 200)
        : null

    parsed.push({ severity, target, code, message: message.slice(0, 300), suggestion })
  }

  return parsed
}

export function buildReviewPayload(ctx: DiagnosisContext): string {
  return JSON.stringify({
    question: ctx.text,
    claims: (ctx.parsed?.claims ?? []).map((claim) => ({ id: claim.id, text: claim.text })),
    points: (ctx.points ?? []).map((point) => ({
      id: point.id,
      summary: point.summary,
      sourceName: point.sourceName,
      sourceIdentity: point.sourceIdentity,
      url: point.url,
      publishedAt: point.publishedAt,
      relation: point.relation,
      excerpt: point.excerpt.slice(0, MAX_EXCERPT_CHARS)
    })),
    domains: (ctx.domains ?? []).map((domain) => ({
      key: domain.key,
      status: domain.status,
      resultCount: domain.resultCount
    })),
    queries: (ctx.queries ?? []).map((query) => ({
      text: query.text,
      channel: query.channel
    }))
  })
}

async function runReviewer(
  deps: StageDeps,
  reviewer: ReviewerConfig,
  ctx: DiagnosisContext,
  signal: AbortSignal
): Promise<DiagnosisReviewFinding[]> {
  const messages: LlmMessage[] = [
    { role: 'system', content: getPrompt(reviewer.prompt).body },
    { role: 'user', content: buildReviewPayload(ctx) }
  ]

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round += 1) {
    const turn = await deps.llm.completeWithTools(messages, [SEARCH_EVIDENCE_TOOL], signal)

    if (turn.toolCalls.length === 0) {
      return parseReviewFindings(turn.text)
    }

    messages.push({ role: 'assistant', content: turn.text, toolCalls: turn.toolCalls })

    for (const call of turn.toolCalls) {
      if (call.name !== 'search_evidence') {
        messages.push({
          role: 'tool',
          toolCallId: call.id,
          content: JSON.stringify({ error: `未知工具：${call.name}` })
        })
        continue
      }

      const content = await runSearchEvidence(parseQuery(call.arguments), deps, ctx, signal)
      messages.push({ role: 'tool', toolCallId: call.id, content })
    }
  }

  // 超出工具轮数上限后强制出结论
  const finalText = await deps.llm.complete(messages, signal)
  return parseReviewFindings(finalText)
}

async function reviewOnce(
  deps: StageDeps,
  reviewer: ReviewerConfig,
  ctx: DiagnosisContext
): Promise<DiagnosisReview> {
  const started = Date.now()
  try {
    const findings = await withTimeout(
      (signal) => runReviewer(deps, reviewer, ctx, signal),
      REVIEW_TIMEOUT_MS,
      `${reviewer.id} 审查`
    )
    return {
      reviewerId: reviewer.id,
      version: reviewer.version,
      findings,
      degraded: false,
      durationMs: Date.now() - started
    }
  } catch {
    return {
      reviewerId: reviewer.id,
      version: reviewer.version,
      findings: [],
      degraded: true,
      durationMs: Date.now() - started
    }
  }
}

/**
 * 阶段 6：三路专家并行审查。
 * - DIAGNOSIS_REVIEW=off 或模型不可用时整体跳过；
 * - 单个 reviewer 超时/失败只标 degraded，不影响其他 reviewer，也不阻塞卡片。
 */
export const reviewStage: Stage = {
  name: 'review',
  async run(ctx, deps) {
    ctx.reviews = []

    if (!isReviewEnabled()) {
      return { status: 'skipped', warnings: ['专家审查已关闭（DIAGNOSIS_REVIEW=off）'] }
    }
    if (!deps.llm.hasApiKey()) {
      return { status: 'skipped', warnings: ['模型未配置，跳过专家审查'] }
    }
    if ((ctx.points ?? []).length === 0) {
      return { status: 'skipped', warnings: ['没有观点可审查'] }
    }

    const total = REVIEWERS.length
    let finished = 0
    ctx.progress?.(`专家审查中（0/${total}）`)

    const reviews = await Promise.all(
      REVIEWERS.map(async (reviewer) => {
        const review = await reviewOnce(deps, reviewer, ctx)
        ctx.onReview?.(review)
        finished += 1
        ctx.progress?.(`专家审查中（${finished}/${total}）`)
        return review
      })
    )

    ctx.reviews = reviews

    const okCount = reviews.filter((review) => !review.degraded).length
    if (okCount === 0) return { status: 'degraded', warnings: ['全部专家审查失败'] }

    const blockers = reviews.flatMap((review) =>
      review.findings.filter((finding) => finding.severity === 'blocker')
    )
    const warnings: string[] = []
    if (blockers.length > 0) warnings.push(`专家审查发现 ${blockers.length} 个阻断问题`)

    return { status: 'ok', warnings }
  }
}