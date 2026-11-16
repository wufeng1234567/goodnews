import { randomUUID } from 'node:crypto'
import type {
  ClaimResult,
  DimensionResult,
  EvaluationInput,
  EvaluationResult,
  FactStatus
} from '@goodnews/contracts'
import {
  scoreCompleteness,
  scoreEvidence,
  scorePropagation,
  scoreSource,
  scoreStance,
  scoreTimeliness,
  weightsOf
} from './elements.js'
import { applyGuardrails, type GuardrailState } from './guardrails.js'

export type EvaluateOptions = {
  now?: Date
  id?: string
}

const SUMMARY_BY_STATUS: Record<FactStatus, string> = {
  supported: '现有材料可在一定程度上支撑核心说法，仍建议对照原文核实。',
  partially_supported: '部分说法有来源线索，但证据覆盖不完整。',
  insufficient: '有相关材料，但不足以支撑核心说法。',
  conflicting: '不同来源对同一说法存在矛盾，建议对照原文核实。',
  unverifiable: '未找到可追溯来源，无法核实。',
  opinion: '内容属于观点或预测，不适用事实核验。'
}

function buildClaims(input: EvaluationInput): ClaimResult[] {
  return input.claims.map((claim, index) => ({
    id: claim.id ?? `claim-${index + 1}`,
    text: claim.text,
    factStatus:
      claim.status ?? (claim.evidenceIds.length > 0 ? 'partially_supported' : 'unverifiable'),
    evidenceIds: claim.evidenceIds
  }))
}

function aggregateFactStatus(claims: ClaimResult[], graphContradicted: boolean): FactStatus {
  if (claims.length === 0) return 'insufficient'
  if (graphContradicted) return 'conflicting'

  const statuses = claims.map((claim) => claim.factStatus)
  if (statuses.includes('conflicting')) return 'conflicting'
  if (statuses.every((status) => status === 'opinion')) return 'opinion'
  if (statuses.includes('supported')) return 'supported'
  if (statuses.includes('partially_supported')) return 'partially_supported'
  if (statuses.includes('insufficient')) return 'insufficient'
  return 'unverifiable'
}

function computeOverall(dimensions: DimensionResult[]): {
  overall: number | null
  usableWeight: number
} {
  const evidence = dimensions.find((dimension) => dimension.key === 'evidence_support')
  if (!evidence || evidence.score === null) {
    return { overall: null, usableWeight: 0 }
  }

  let weightSum = 0
  let scoreSum = 0
  for (const dimension of dimensions) {
    const weight = weightsOf(dimension.key)
    if (weight === 0 || dimension.score === null) continue
    weightSum += weight
    scoreSum += dimension.score * weight
  }

  if (weightSum < 0.6) {
    return { overall: null, usableWeight: Number(weightSum.toFixed(2)) }
  }

  return {
    overall: Math.round(scoreSum / weightSum),
    usableWeight: Number(weightSum.toFixed(2))
  }
}

function buildSummary(factStatus: FactStatus, overall: number | null): string {
  const base = SUMMARY_BY_STATUS[factStatus]
  if (overall === null) {
    return `${base}数据不足，不计算总分。`
  }
  return `${base}辅助总分 ${overall}（不代表真伪判断）。`
}

export function evaluate(input: EvaluationInput, options: EvaluateOptions = {}): EvaluationResult {
  const now = options.now ?? new Date()
  const id = options.id ?? randomUUID()
  const graph = input.graph
  const graphContradicted = Boolean(graph?.available && graph.status === 'contradicted')

  const dimensions: DimensionResult[] = [
    scoreSource(input.content),
    scoreEvidence(input.content),
    scoreTimeliness(input.content, { now }),
    scoreCompleteness(input.content),
    scoreStance(input.content),
    scorePropagation(input.content)
  ]

  const claims = buildClaims(input)
  const warnings: string[] = []
  const limitations: string[] = []
  let reason: 'no_claims' | undefined

  let factStatus = aggregateFactStatus(claims, graphContradicted)
  if (claims.length === 0) {
    factStatus = 'insufficient'
    reason = 'no_claims'
    warnings.push('no_claims')
  }

  const timeliness = dimensions.find((dimension) => dimension.key === 'timeliness')
  if (timeliness && timeliness.score !== null && timeliness.score <= 25) {
    warnings.push('outdated_material')
  }

  const state: GuardrailState = {
    dimensions,
    claims,
    factStatus,
    warnings,
    limitations,
    ...(reason === undefined ? {} : { reason })
  }

  applyGuardrails(state, graph, input.content.forgedPublisher, input.content.unresolvedSourceLink)

  const { overall, usableWeight } = computeOverall(dimensions)

  return {
    id,
    platform: input.content.isSocial ? 'social' : null,
    contentId: input.content.id ?? null,
    sourceUrl: input.content.url ?? null,
    title: input.content.title ?? null,
    factStatus: state.factStatus,
    overall,
    usableWeight,
    confidence: overall === null ? null : Number((overall / 100).toFixed(2)),
    dimensions,
    claims: state.claims,
    warnings: state.warnings,
    limitations: state.limitations,
    ...(state.reason === undefined ? {} : { reason: state.reason }),
    summary: buildSummary(state.factStatus, overall),
    createdAt: now.toISOString()
  }
}
