import type { ClaimResult, DimensionResult, FactStatus, GraphCheckInput } from '@goodnews/contracts'

export type GuardrailState = {
  dimensions: DimensionResult[]
  claims: ClaimResult[]
  factStatus: FactStatus
  warnings: string[]
  limitations: string[]
  reason?: 'no_claims'
}

function findDimension(state: GuardrailState, key: string): DimensionResult | undefined {
  return state.dimensions.find((dimension) => dimension.key === key)
}

function capScore(state: GuardrailState, key: string, ceiling: number): void {
  const dimension = findDimension(state, key)
  if (!dimension || dimension.score === null) return
  dimension.score = Math.min(dimension.score, ceiling)
}

export function applyGuardrails(
  state: GuardrailState,
  graph: GraphCheckInput | undefined,
  forgedPublisher: boolean,
  unresolvedSourceLink: boolean
): void {
  const graphAvailable = Boolean(graph?.available)
  const contradicted = graphAvailable && graph?.status === 'contradicted'

  // R2：仅图谱矛盾触发；检索来源之间的矛盾由 evidence 要素 4 处理
  if (contradicted) {
    capScore(state, 'evidence_support', 25)
    if (state.factStatus === 'supported') state.factStatus = 'conflicting'
    state.limitations.push('graph_contradiction')
  }

  // R3：存在未覆盖主张 → 完整度封顶 50
  if (state.claims.length > 0 && state.claims.some((claim) => claim.evidenceIds.length === 0)) {
    capScore(state, 'completeness', 50)
    state.limitations.push('uncovered_claims')
  }

  // R4：图谱未启用/不可用 → 明示未校验，不扣分
  if (!graphAvailable || graph?.status === 'unavailable') {
    state.limitations.push('graph_unavailable')
  }

  // R9：未解析为源站链接 → 来源透明度封顶 50
  if (unresolvedSourceLink) {
    capScore(state, 'source_transparency', 50)
    state.warnings.push('unresolved_source_link')
  }

  // R11：伪造署名 → 来源透明度归零；null 保持 null
  if (forgedPublisher) {
    const source = findDimension(state, 'source_transparency')
    if (source && source.score !== null) source.score = 0
    state.warnings.push('forged_publisher')
  }

  state.warnings = Array.from(new Set(state.warnings))
  state.limitations = Array.from(new Set(state.limitations))
}
