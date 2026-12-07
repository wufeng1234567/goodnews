import type { DiagnosisDetector, DiagnosisEntityProfile } from '@goodnews/contracts'
import type { LlmClient } from '../../llm/client.js'
import { getPrompt } from '../../llm/prompts/index.js'
import { extractJson, fallbackParse, parseInput } from '../parser.js'
import { detectTimeHint, inferEntityProfile } from '../profile.js'
import type { PlannedQuery, SearchChannel } from '../search-providers/types.js'
import { withTimeout } from './timeout.js'
import type { Stage } from './types.js'

const PARSE_TIMEOUT_MS = 20_000
const QUERY_PLAN_TIMEOUT_MS = 15_000
const MAX_QUERIES = 6
const MAX_CLAIM_INDEX = 7

const SEARCH_CHANNELS: SearchChannel[] = [
  'official',
  'media',
  'wire',
  'factcheck',
  'academic',
  'social',
  'general'
]

export function buildZhQuery(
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

/** 解析 LLM 返回的检索式；任何结构不合法都返回空数组，由调用方回退到规则检索式。 */
export function parsePlannedQueries(raw: string): PlannedQuery[] {
  const payload = extractJson(raw)
  if (!payload || typeof payload !== 'object') return []

  const queries = (payload as { queries?: unknown }).queries
  if (!Array.isArray(queries)) return []

  const planned: PlannedQuery[] = []
  for (const entry of queries) {
    if (!entry || typeof entry !== 'object') continue
    const record = entry as Record<string, unknown>
    const text = typeof record.text === 'string' ? record.text.trim().slice(0, 200) : ''
    if (!text) continue

    const channel = SEARCH_CHANNELS.includes(record.channel as SearchChannel)
      ? (record.channel as SearchChannel)
      : 'general'
    const language = record.language === 'en' ? 'en' : 'zh'
    const rawIndex = record.claimIndex
    const numericIndex =
      typeof rawIndex === 'number'
        ? rawIndex
        : typeof rawIndex === 'string' && /^\d+$/.test(rawIndex)
          ? Number(rawIndex)
          : Number.NaN
    const claimIndex =
      Number.isInteger(numericIndex) && numericIndex >= 0 && numericIndex <= MAX_CLAIM_INDEX
        ? numericIndex
        : undefined
    planned.push({ text, language, channel, ...(claimIndex === undefined ? {} : { claimIndex }) })
  }

  return planned.slice(0, MAX_QUERIES)
}

/**
 * 实体保护：丢弃与原文实体完全无关的检索式（例如把「蓝桥杯」拆成「蓝 字 含义」）。
 * 英文检索式保留，因为中文实体在英文 query 里不会原样出现。
 */
export function filterQueriesByEntities(
  queries: PlannedQuery[],
  entities: Array<{ name: string; type: string }>
): PlannedQuery[] {
  const names = entities
    .filter((entity) => entity.type !== 'time' && entity.name.trim().length >= 2)
    .map((entity) => entity.name.trim())

  if (names.length === 0) return queries

  return queries.filter(
    (query) => query.language === 'en' || names.some((name) => query.text.includes(name))
  )
}

/** 2-gram Jaccard，用于判断本轮是不是在追问同一个问题。 */
export function questionSimilarity(a: string, b: string): number {
  const grams = (value: string) => {
    const text = value.replace(/[^\u3400-\u9fffA-Za-z0-9]/g, '')
    const set = new Set<string>()
    for (let index = 0; index + 2 <= text.length; index += 1) {
      set.add(text.slice(index, index + 2))
    }
    return set
  }

  const left = grams(a)
  const right = grams(b)
  if (left.size === 0 || right.size === 0) return 0

  let hit = 0
  for (const gram of left) if (right.has(gram)) hit += 1
  return hit / (left.size + right.size - hit)
}

export function isSameQuestion(text: string, previousText: string): boolean {
  return questionSimilarity(text, previousText) >= 0.45
}

/**
 * 找出与上一轮重复的陈述：归一化后相等，或一方包含另一方且长度足够。
 * 命中的陈述不再重复检索，直接复用上一轮证据。
 */
export function findReusedClaims(
  current: Array<{ text: string }>,
  previous: Array<{ id: string; text: string }>
): Map<number, string> {
  const normalize = (value: string) =>
    value.replace(/[\s，。！？；：、,.!?;:'"「」《》()（）]/g, '')

  const mapping = new Map<number, string>()
  const used = new Set<string>()

  current.forEach((claim, index) => {
    const text = normalize(claim.text)
    if (text.length < 6) return

    const match = previous.find((item) => {
      if (used.has(item.id)) return false
      const candidate = normalize(item.text)
      return (
        candidate === text ||
        (candidate.length >= 8 && (candidate.includes(text) || text.includes(candidate)))
      )
    })

    if (match) {
      mapping.set(index, match.id)
      used.add(match.id)
    }
  })

  return mapping
}

export async function planQueries(
  llm: LlmClient,
  text: string,
  signal: AbortSignal
): Promise<PlannedQuery[]> {
  if (!llm.hasApiKey()) return []

  try {
    const raw = await llm.complete(
      [
        { role: 'system', content: getPrompt('diagnosis.search-plan').body },
        { role: 'user', content: text }
      ],
      signal
    )
    return parsePlannedQueries(raw)
  } catch {
    return []
  }
}

/** 阶段 2：LLM 解析实体与原子陈述，推断画像，生成规则检索式与 LLM 检索式。 */
export const planStage: Stage = {
  name: 'plan',
  async run(ctx, deps) {
    const started = Date.now()
    const hasKey = deps.llm.hasApiKey()
    const analysisText = ctx.cleanText?.trim() || ctx.text

    let parsed = fallbackParse(analysisText)
    let status: DiagnosisDetector['status'] = hasKey ? 'ok' : 'degraded'
    let message: string | null = hasKey ? null : '模型未配置，已使用规则抽取'

    let queries: PlannedQuery[] = []

    if (hasKey) {
      const [parseSettled, querySettled] = await Promise.allSettled([
        withTimeout(
          (signal) => parseInput(deps.llm, analysisText, signal),
          PARSE_TIMEOUT_MS,
          '输入解析'
        ),
        withTimeout(
          (signal) => planQueries(deps.llm, analysisText, signal),
          QUERY_PLAN_TIMEOUT_MS,
          '检索式生成'
        )
      ])

      if (parseSettled.status === 'fulfilled') {
        parsed = parseSettled.value.parsed
        status = parseSettled.value.degraded ? 'degraded' : 'ok'
        message = parseSettled.value.message
      } else {
        status = 'degraded'
        message =
          parseSettled.reason instanceof Error
            ? parseSettled.reason.message
            : '输入解析失败，已使用规则抽取'
      }

      queries = querySettled.status === 'fulfilled' ? querySettled.value : []
    }

    ctx.detectors.push({
      key: 'input_parse',
      status,
      durationMs: Date.now() - started,
      message
    })

    const profile = inferEntityProfile(analysisText, parsed.entities)
    if (!profile.timeHint) {
      profile.timeHint = detectTimeHint(ctx.text)
    }

    ctx.parsed = parsed
    ctx.profile = profile
    ctx.query = buildZhQuery(parsed, profile)
    queries = filterQueriesByEntities(queries, parsed.entities)

    // 组织内部规定（报销、审批、考勤等）公开网络无法核查，不生成外部检索式
    const internalIndexes = new Set(
      parsed.claims
        .map((claim, index) => (claim.verifiability === 'internal_policy' ? index : -1))
        .filter((index) => index >= 0)
    )
    if (internalIndexes.size > 0) {
      queries = queries.filter(
        (query) => query.claimIndex === undefined || !internalIndexes.has(query.claimIndex)
      )
    }

    // 同一问题追问时整题复用；否则按陈述逐条匹配
    const previous = ctx.previousCard
    const sameQuestion = previous ? isSameQuestion(ctx.text, previous.inputText) : false
    ctx.reuseAllEvidence = sameQuestion

    const reusedClaimIds = sameQuestion
      ? new Map(
          parsed.claims
            .map(
              (_, index) =>
                [index, previous?.claims[index]?.id ?? previous?.claims[0]?.id ?? ''] as const
            )
            .filter((entry) => entry[1].length > 0)
        )
      : previous
        ? findReusedClaims(parsed.claims, previous.claims)
        : new Map<number, string>()
    ctx.reusedClaimIds = reusedClaimIds
    if (reusedClaimIds.size > 0) {
      queries = queries.filter(
        (query) => query.claimIndex === undefined || !reusedClaimIds.has(query.claimIndex)
      )
    }
    // claimIndex 越界时丢弃归属，避免卡片显示不存在的陈述编号
    const claimCount = parsed.claims.length
    queries = queries.map((query) =>
      query.claimIndex !== undefined && query.claimIndex >= claimCount
        ? { text: query.text, language: query.language, channel: query.channel }
        : query
    )
    ctx.queries = queries

    const warnings: string[] = []
    if (queries.length === 0) warnings.push('未生成 LLM 检索式，已回退到规则检索式')

    return { status, warnings }
  }
}