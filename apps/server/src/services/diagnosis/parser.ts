import { randomUUID } from 'node:crypto'
import type {
  DiagnosisClaim,
  DiagnosisEntity,
  DiagnosisEntityType,
  DiagnosisVerifiability
} from '@goodnews/contracts'
import type { LlmClient } from '../llm/client.js'
import { getPrompt } from '../llm/prompts/index.js'

export type ParsedInput = {
  entities: DiagnosisEntity[]
  claims: DiagnosisClaim[]
}

const ENTITY_TYPES: DiagnosisEntityType[] = [
  'person',
  'organization',
  'time',
  'number',
  'policy',
  'location',
  'other'
]

const VERIFIABILITY_VALUES: DiagnosisVerifiability[] = [
  'public_fact',
  'internal_policy',
  'attributed_statement',
  'explanation'
]

/** 兼容两种 claim 结构：字符串（旧格式）与带可核查性标签的对象。 */
function asClaim(entry: unknown): DiagnosisClaim | null {
  if (typeof entry === 'string') {
    const text = entry.trim()
    return text ? { id: randomUUID(), text } : null
  }

  const record = asRecord(entry)
  const text = asString(record.text)
  if (!text) return null

  const verifiability = VERIFIABILITY_VALUES.includes(record.verifiability as DiagnosisVerifiability)
    ? (record.verifiability as DiagnosisVerifiability)
    : undefined
  const scope = asString(record.scope).slice(0, 40) || undefined

  return {
    id: randomUUID(),
    text,
    ...(verifiability ? { verifiability } : {}),
    ...(scope ? { scope } : {})
  }
}


export function extractJson(raw: string): unknown {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1]
  const candidate = fenced ?? raw
  const start = candidate.indexOf('{')
  const end = candidate.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    return JSON.parse(candidate.slice(start, end + 1)) as unknown
  } catch {
    return null
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function dedupeByName(entities: DiagnosisEntity[]): DiagnosisEntity[] {
  const seen = new Set<string>()
  return entities.filter((entity) => {
    const key = entity.name.toLowerCase()
    if (!entity.name || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function dedupeClaims(claims: DiagnosisClaim[]): DiagnosisClaim[] {
  const seen = new Set<string>()
  return claims.filter((claim) => {
    if (!claim.text || seen.has(claim.text)) return false
    seen.add(claim.text)
    return true
  })
}

/** 规则兜底：模型不可用或输出不可解析时，保证仍有实体与原子陈述可展示 */
export function fallbackParse(text: string): ParsedInput {
  const entities: DiagnosisEntity[] = []
  const push = (name: string, type: DiagnosisEntityType) => {
    const trimmed = name.trim()
    if (trimmed.length >= 2) entities.push({ id: randomUUID(), name: trimmed, type })
  }

  for (const match of text.matchAll(/20\d{2}年(?:\d{1,2}月)?(?:\d{1,2}日)?/g)) push(match[0], 'time')
  for (const match of text.matchAll(/\d{1,2}月\d{1,2}日/g)) push(match[0], 'time')
  for (const match of text.matchAll(
    /\d+(?:\.\d+)?\s*(?:万亿|亿|万|千|百|%|％|元|人|例|起|项|个百分点|百分点)/g
  )) {
    push(match[0], 'number')
  }
  for (const match of text.matchAll(
    /[\u4e00-\u9fa5]{2,12}(?:部|委|局|厅|院|大学|集团|公司|银行|中心|协会|基金会|法院|检察院)/g
  )) {
    push(match[0], 'organization')
  }
  for (const match of text.matchAll(/《([^》]{2,30})》/g)) {
    if (match[1]) push(match[1], 'policy')
  }

  const sentences = text
    .split(/[。！？!?；;\n]+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length >= 6)
    .slice(0, 8)

  return {
    entities: dedupeByName(entities).slice(0, 20),
    claims: dedupeClaims(sentences.map((sentence) => ({ id: randomUUID(), text: sentence })))
  }
}

export async function parseInput(
  llm: LlmClient,
  text: string,
  signal: AbortSignal
): Promise<{ parsed: ParsedInput; degraded: boolean; message: string | null }> {
  try {
    const raw = await llm.complete(
      [
        { role: 'system', content: getPrompt('diagnosis.parse').body },
        { role: 'user', content: text }
      ],
      signal
    )
    const payload = asRecord(extractJson(raw))
    const rawEntities = Array.isArray(payload.entities) ? payload.entities : []
    const rawClaims = Array.isArray(payload.claims) ? payload.claims : []

    const entities: DiagnosisEntity[] = []
    for (const entry of rawEntities) {
      const record = asRecord(entry)
      const name = asString(record.name)
      if (!name) continue
      const type = ENTITY_TYPES.includes(record.type as DiagnosisEntityType)
        ? (record.type as DiagnosisEntityType)
        : 'other'
      entities.push({ id: randomUUID(), name, type })
    }

    const claims: DiagnosisClaim[] = []
    for (const entry of rawClaims) {
      const claim = asClaim(entry)
      if (claim) claims.push(claim)
    }

    if (entities.length === 0 && claims.length === 0) {
      return {
        parsed: fallbackParse(text),
        degraded: true,
        message: '模型未返回可用结构，已使用规则抽取'
      }
    }

    return {
      parsed: {
        entities: dedupeByName(entities).slice(0, 20),
        claims: dedupeClaims(claims).slice(0, 8)
      },
      degraded: false,
      message: null
    }
  } catch (error) {
    return {
      parsed: fallbackParse(text),
      degraded: true,
      message: error instanceof Error ? `模型解析失败：${error.message}` : '模型解析失败，已使用规则抽取'
    }
  }
}