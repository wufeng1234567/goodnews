import { randomUUID } from 'node:crypto'
import type {
  DiagnosisCard,
  DiagnosisEntityProfile,
  DiagnosisPoint,
  DiagnosisTag
} from '@goodnews/contracts'
import type { DomainRun } from '../domains.js'
import { buildNextSteps, buildNotFound, buildUnderstanding } from '../points.js'
import type { Stage } from './types.js'

export function buildTags(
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

export function buildHeadline(
  points: Array<{ sourceIdentity: string }>,
  contradictions: Array<unknown>,
  internalCount = 0,
  supplementaryCount = 0,
  previousCount = 0
): string {
  if (points.length === 0) {
    const extras: string[] = []
    if (previousCount > 0) extras.push(`沿用上次查到的 ${previousCount} 条`)
    if (supplementaryCount > 0) extras.push(`补充搜索到 ${supplementaryCount} 条`)

    if (extras.length > 0) {
      const suffix =
        internalCount > 0
          ? `；另有 ${internalCount} 条属于组织内部规定，需要该组织提供依据`
          : '，建议核对原文是否还有效'
      return `这次没有搜到新的材料，${extras.join('，')}${suffix}`
    }

    return internalCount > 0
      ? `其中 ${internalCount} 条属于组织内部规定，公开渠道查不到，需要该组织提供依据`
      : '这次没有找到可追溯的来源，需要你补充线索'
  }
  if (contradictions.length > 0) {
    return `找到 ${points.length} 条相关说法，彼此不一致，需要人工判断`
  }

  const primary = points.filter(
    (point) => point.sourceIdentity === 'primary' || point.sourceIdentity === 'official_response'
  ).length

  if (primary > 0) {
    return `找到 ${points.length} 条相关材料，其中 ${primary} 条来自官方或原始文件，建议核对原文`
  }
  return `找到 ${points.length} 条相关材料，但没有官方原文，建议继续核对`
}

/** 阶段 7：生成标签、理解句、未找到说明与待核实线索，组装并返回分析卡。 */
export const assembleStage: Stage = {
  name: 'assemble',
  async run(ctx) {
    const { parsed, profile, runs, points, contradictions, evidence } = ctx

    if (!parsed || !profile || !runs || !points || !contradictions || !evidence) {
      throw new Error('信息分析流程缺少必要阶段产物')
    }

    const tags = buildTags(ctx.text, points, profile, runs, ctx.now)
    const understanding = buildUnderstanding(parsed.entities, profile)
    const notFound = buildNotFound(runs, profile)
    const nextSteps = buildNextSteps(ctx.text, parsed.entities, profile)

    const internalClaims = parsed.claims.filter(
      (claim) => claim.verifiability === 'internal_policy'
    )
    if (internalClaims.length > 0) {
      const scopes = [...new Set(internalClaims.map((claim) => claim.scope).filter(Boolean))]
      notFound.push(
        `有 ${internalClaims.length} 条属于${scopes.length > 0 ? `${scopes.join(' / ')}的` : '组织'}内部规定，公开检索无法确认，需要你提供正式文件、通知或负责人引用的依据`
      )
    }

    const supplementary = (ctx.evidence ?? []).filter((item) => item.origin === 'reviewer')
    if (supplementary.length > 0) {
      notFound.push(`另外补充搜索到 ${supplementary.length} 条，已放进来源列表，建议核对原文`)
    }

    const previousEvidence = (ctx.evidence ?? []).filter((item) => item.origin === 'previous')
    if (previousEvidence.length > 0) {
      notFound.push(`沿用上次查到的 ${previousEvidence.length} 条来源，建议核对是否仍然有效`)
    }

    const blockerMap = new Map<string, string[]>()
    for (const review of ctx.reviews ?? []) {
      for (const finding of review.findings) {
        if (finding.severity !== 'blocker') continue
        const list = blockerMap.get(finding.target) ?? []
        if (!list.includes(finding.message)) list.push(finding.message)
        blockerMap.set(finding.target, list)
      }
    }

    const annotatedPoints: DiagnosisPoint[] =
      blockerMap.size === 0
        ? points
        : points.map((point) => {
            const blockers = blockerMap.get(point.id)
            return blockers ? { ...point, reviewBlockers: blockers } : point
          })

    ctx.tags = tags
    ctx.understanding = understanding
    ctx.notFound = notFound
    ctx.nextSteps = nextSteps
    ctx.points = annotatedPoints

    ctx.detectors.push({
      key: 'image_reverse',
      status: 'skipped',
      durationMs: 0,
      message:
        ctx.imageUrls.length > 0
          ? '图片反搜尚未接入，已在待核实线索中给出人工核查建议'
          : '未提供图片'
    })
    ctx.detectors.push({
      key: 'context_sampling',
      status: 'skipped',
      durationMs: 0,
      message: '默认不采集评论；如后续接入，仅做 50–200 条轻量抽样'
    })

    const card: DiagnosisCard = {
      id: randomUUID(),
      inputText: ctx.text,
      imageUrls: ctx.imageUrls,
      understanding,
      entityProfile: profile,
      headline: buildHeadline(
        points,
        contradictions,
        internalClaims.length,
        supplementary.length,
        previousEvidence.length
      ),
      tags,
      entities: parsed.entities,
      claims: parsed.claims,
      evidence,
      points: annotatedPoints,
      contradictions,
      notFound,
      domains: ctx.domains ?? [],
      uncoveredDomains: ctx.uncoveredDomains ?? [],
      nextSteps,
      searchLinks: nextSteps,
      detectors: ctx.detectors,
      reviews: ctx.reviews ?? [],
      needsHumanReview: true,
      createdAt: ctx.createdAt
    }

    ctx.card = card

    return { status: 'ok' }
  }
}