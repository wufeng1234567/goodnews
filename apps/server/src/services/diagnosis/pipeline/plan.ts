import type { DiagnosisDetector, DiagnosisEntityProfile } from '@goodnews/contracts'
import type { LlmClient } from '../../llm/client.js'
import { getPrompt } from '../../llm/prompts/index.js'
import { extractJson, fallbackParse, parseInput } from '../parser.js'
import { inferEntityProfile } from '../profile.js'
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

    let parsed = fallbackParse(ctx.text)
    let status: DiagnosisDetector['status'] = hasKey ? 'ok' : 'degraded'
    let message: string | null = hasKey ? null : '模型未配置，已使用规则抽取'

    let queries: PlannedQuery[] = []

    if (hasKey) {

      const [parseSettled, querySettled] = await Promise.allSettled([
        withTimeout(
          (signal) => parseInput(deps.llm, ctx.text, signal),
          PARSE_TIMEOUT_MS,
          '输入解析'
        ),
        withTimeout(
          (signal) => planQueries(deps.llm, ctx.text, signal),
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

    const profile = inferEntityProfile(ctx.text, parsed.entities)

    ctx.parsed = parsed
    ctx.profile = profile
    ctx.query = buildZhQuery(parsed, profile)
    queries = filterQueriesByEntities(queries, parsed.entities)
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