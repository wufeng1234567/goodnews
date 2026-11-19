import { randomUUID } from 'node:crypto'
import type { DiagnosisEvidence } from '@goodnews/contracts'
import { buildPoints } from '../points.js'
import { withTimeout } from './timeout.js'
import type { Stage } from './types.js'

const POINTS_TIMEOUT_MS = 20_000

/** 阶段 5：生成观点卡、矛盾分栏，并把观点映射为证据条目。 */
export const alignStage: Stage = {
  name: 'align',
  async run(ctx, deps) {
    const hitCount = ctx.hits?.length ?? 0
    if (hitCount > 0) ctx.progress?.(`正在为 ${hitCount} 条来源生成观点摘要`)

    const { points, contradictions } = await withTimeout(
      (signal) => buildPoints(ctx.hits ?? [], ctx.text, deps.llm, signal),
      POINTS_TIMEOUT_MS,
      '观点生成'
    )

    const claims = ctx.parsed?.claims ?? []
    const evidence: DiagnosisEvidence[] = points.map((point) => ({
      id: point.id,
      claimId: claims[point.claimIndex ?? -1]?.id ?? null,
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

    const reused: DiagnosisEvidence[] = []
    const previous = ctx.previousCard
    if (previous) {
      const known = new Set(evidence.map((item) => item.url))
      const firstNewClaim = claims[0]

      if (ctx.reuseAllEvidence && firstNewClaim) {
        for (const item of previous.evidence ?? []) {
          if (known.has(item.url)) continue
          known.add(item.url)
          reused.push({ ...item, id: randomUUID(), claimId: firstNewClaim.id, origin: 'previous' })
        }
      } else if (ctx.reusedClaimIds) {
        for (const [newIndex, oldId] of ctx.reusedClaimIds) {
          const newClaim = claims[newIndex]
          if (!newClaim) continue

          for (const item of previous.evidence ?? []) {
            if (item.claimId !== oldId || known.has(item.url)) continue
            known.add(item.url)
            reused.push({ ...item, id: randomUUID(), claimId: newClaim.id, origin: 'previous' })
          }
        }
      }
    }

    ctx.points = points
    ctx.contradictions = contradictions
    ctx.evidence = [...evidence, ...reused]

    return { status: 'ok' }
  }
}