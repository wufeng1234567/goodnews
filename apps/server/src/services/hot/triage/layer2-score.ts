import type { CleanedCandidate } from './layer1-clean.js'
import {
  AI_PENALTIES,
  AI_RULES,
  POLITICS_PENALTIES,
  POLITICS_RULES,
  SOURCE_BONUS_BY_ID,
  TECH_RULES,
  evaluateRules
} from './lexicon.js'
import type { HotCategory, ScoreBreakdown, TriagedHotItem } from './types.js'

function parsePostCount(raw?: string): number {
  if (!raw) return 0
  const normalized = raw.replace(/,/g, '').trim().toUpperCase()
  const match = normalized.match(/(\d+(?:\.\d+)?)\s*([KM])?/)
  if (!match?.[1]) return 0
  const num = Number.parseFloat(match[1])
  if (!Number.isFinite(num)) return 0
  if (match[2] === 'M') return num * 1_000_000
  if (match[2] === 'K') return num * 1_000
  return num
}

function computeHeatScore(candidate: CleanedCandidate): number {
  const { metrics, platform } = candidate
  if (platform === 'x') {
    if (
      metrics.likes !== undefined ||
      metrics.retweets !== undefined ||
      metrics.replies !== undefined ||
      metrics.bookmarks !== undefined
    ) {
      const heatRaw =
        (metrics.likes ?? 0) +
        (metrics.retweets ?? 0) * 2 +
        (metrics.bookmarks ?? 0) * 1.5 +
        (metrics.replies ?? 0) * 0.5
      return Math.min(25, Math.round(Math.log10(1 + Math.max(0, heatRaw)) * 6))
    }
    if (metrics.postCount) {
      const posts = parsePostCount(metrics.postCount)
      return posts > 0 ? Math.min(25, Math.round(Math.log10(1 + posts) * 4.2)) : 0
    }
    return 0
  }

  if (
    platform === 'hackernews' ||
    platform === 'huggingface' ||
    platform === 'reddit' ||
    platform === 'v2ex' ||
    platform === 'nodeseek' ||
    platform === 'telegram'
  ) {
    const base = metrics.points ?? metrics.upvotes ?? 0
    const comments = metrics.comments ?? metrics.replies ?? 0
    const views = metrics.views ?? 0
    const heatRaw = base + comments * 2 + Math.round(views / 50)
    return heatRaw > 0 ? Math.min(25, Math.round(Math.log10(1 + heatRaw) * 7)) : 0
  }

  if (platform === 'github') {
    const todayStars = metrics.todayStars ?? 0
    const totalStars = metrics.stars ?? 0
    const heatRaw = todayStars * 4 + Math.round(totalStars / 80)
    return heatRaw > 0 ? Math.min(25, Math.round(Math.log10(1 + heatRaw) * 6.5)) : 0
  }

  return 0
}

function computeFreshness(publishedAt: string | null, nowMs: number): {
  score: number
  ageHours: number | null
} {
  if (!publishedAt) return { score: 8, ageHours: null }
  const timestamp = Date.parse(publishedAt)
  if (!Number.isFinite(timestamp)) return { score: 8, ageHours: null }
  const ageHours = Math.max(0, (nowMs - timestamp) / 3_600_000)
  const score = Math.round(20 * Math.exp((-Math.LN2 * ageHours) / 18))
  return { score: Math.max(0, Math.min(20, score)), ageHours }
}

function pickCategory(
  aiScore: number,
  techScore: number,
  politicsScore: number,
  hint: HotCategory
): { category: HotCategory; maxScore: number } {
  const entries: Array<{ cat: HotCategory; score: number }> = [
    { cat: 'ai', score: aiScore },
    { cat: 'politics', score: politicsScore },
    { cat: 'tech', score: techScore }
  ]
  const maxScore = Math.max(aiScore, politicsScore, techScore)
  const tied = entries.filter((entry) => entry.score === maxScore)
  const hinted = tied.find((entry) => entry.cat === hint)
  return {
    category: hinted?.cat ?? tied[0]?.cat ?? hint,
    maxScore
  }
}

/**
 * 第二层白盒领域打分与热度衰减：
 * 输出可解释的 ScoreBreakdown、中文命中标签 matchedTags 与淘汰原因 dropReason。
 */
export function scoreCandidates(
  candidates: CleanedCandidate[],
  nowMs = Date.now()
): TriagedHotItem[] {
  return candidates.map((candidate) => {
    const text = `${candidate.title} ${candidate.summary}`
    const aiEval = evaluateRules(text, AI_RULES)
    const techEval = evaluateRules(text, TECH_RULES)
    const polEval = evaluateRules(text, POLITICS_RULES)

    // HuggingFace Daily Papers 与 GitHub Trending 均为精选榜单，无大厂词时给予领域保底分
    const effectiveAiScore =
      candidate.platform === 'huggingface' && aiEval.score < 14 ? 14 : aiEval.score
    const aiTags =
      candidate.platform === 'huggingface' && aiEval.score < 14
        ? [...aiEval.tags, 'HF每日论文']
        : aiEval.tags
    const effectiveTechScore =
      candidate.platform === 'github' && techEval.score < 14 ? 14 : techEval.score
    const techTags =
      candidate.platform === 'github' && techEval.score < 14
        ? [...techEval.tags, 'GitHub Trending']
        : techEval.tags

    const { category: bestCategory, maxScore } = pickCategory(
      effectiveAiScore,
      effectiveTechScore,
      polEval.score,
      candidate.categoryHint
    )

    const domainScore = Math.min(45, maxScore)
    const aiPen = evaluateRules(text, AI_PENALTIES)
    const polPen = evaluateRules(text, POLITICS_PENALTIES)
    const penalty =
      aiPen.score + (bestCategory !== 'ai' ? polPen.score : 0)

    const heatScore = computeHeatScore(candidate)
    const { score: freshnessScore, ageHours } = computeFreshness(candidate.publishedAt, nowMs)
    const sourceBonus = SOURCE_BONUS_BY_ID[candidate.sourceId] ?? 6

    const scoreBreakdown: ScoreBreakdown = {
      domainScore,
      heatScore,
      freshnessScore,
      sourceBonus,
      penalty
    }

    const totalScore = Math.max(
      0,
      Math.round((domainScore + heatScore + freshnessScore + sourceBonus + penalty) * 10) / 10
    )

    let dropReason: string | null = null
    const trendingPass = candidate.sourceId === 'src-x-trending' && heatScore >= 14
    if (ageHours !== null && ageHours > 96 && heatScore < 18) {
      dropReason = '内容已超过 96 小时时效窗口'
    } else if (penalty < 0 && domainScore + penalty < 12) {
      dropReason = '命中体育/娱乐/推广消歧词，非目标主题'
    } else if (domainScore < 12 && !trendingPass) {
      dropReason = `未命中 AI / 科技 / 时政核心关键词 (AI:${effectiveAiScore}, 科技:${techEval.score}, 时政:${polEval.score})`
    } else if (totalScore < 22) {
      dropReason = `综合评分低于入围阈值 (${totalScore} < 22)`
    }

    const category: HotCategory =
      domainScore >= 12 ? bestCategory : trendingPass ? 'other' : candidate.categoryHint

    const tagSet = new Set<string>()
    const primaryTags =
      category === 'ai' ? aiTags : category === 'politics' ? polEval.tags : techTags
    for (const tag of primaryTags.slice(0, 4)) tagSet.add(tag)
    if (ageHours !== null && ageHours <= 18) tagSet.add('18h内')
    if (heatScore >= 15) tagSet.add('高互动')
    if (candidate.alsoReportedBy.length > 0) tagSet.add('多源印证')
    if (penalty < 0) {
      for (const tag of [...aiPen.tags, ...polPen.tags]) tagSet.add(tag)
    }

    return {
      ...candidate,
      category,
      score: totalScore,
      scoreBreakdown,
      matchedTags: [...tagSet],
      triageStatus: dropReason ? 'dropped' : 'kept',
      triageMethod: 'rule_only',
      dropReason,
      zhBrief: null
    }
  })
}
