import type {
  CommentHotVoiceSummary,
  CommentInsightSnippet,
  CommentInsightStance,
  CommentInsightsResult,
  CommentThreadDebateItem,
  CommentThreadDebateKind
} from '@goodnews/contracts'

export type EnrichedThreadComment = {
  id: string
  parentId: string | null
  text: string
  author: string | null
  likeCount: number
  replyCount: number
  isReply: boolean
  isFollowUp?: boolean
  stance: CommentInsightStance
  dimensions: string[]
  score: number
}

export type ThreadInsightsAnalysis = {
  hotVoice: CommentHotVoiceSummary
  topParentHot: CommentInsightSnippet[]
  topReplyHot: CommentInsightSnippet[]
  threadDebates: CommentThreadDebateItem[]
}

const DEBATE_KIND_LABELS: Record<CommentThreadDebateKind, string> = {
  debunk: '楼中楼拔草反转',
  append_reversal: '首评好评→追评翻车',
  answered_qa: '买前追问+实测解答',
  echo_pain: '痛点盖楼共鸣'
}

const APPEND_REVERSAL_CUE_RE = /^\[(?:\d+天后|买家|用户)?追评\]|追评/

function truncateText(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean
}

function byScoreThenLikes(a: EnrichedThreadComment, b: EnrichedThreadComment): number {
  return b.score - a.score || b.likeCount - a.likeCount
}

function byLikesThenScore(a: EnrichedThreadComment, b: EnrichedThreadComment): number {
  return b.likeCount - a.likeCount || b.score - a.score
}

function toHotSnippet(
  item: EnrichedThreadComment,
  parentTextMap: Map<string, string>
): CommentInsightSnippet {
  const parentText = item.parentId ? parentTextMap.get(item.parentId) ?? null : null
  return {
    id: item.id,
    text: item.text,
    author: item.author,
    likeCount: item.likeCount,
    replyCount: item.replyCount,
    stance: item.stance,
    dimensions: item.dimensions,
    ...(item.isReply ? { isReply: true } : {}),
    ...(item.parentId ? { parentId: item.parentId } : {}),
    ...(item.isReply ? { parentQuote: parentText ? truncateText(parentText, 50) : null } : {})
  }
}

function buildHotVoiceSummary(
  enriched: EnrichedThreadComment[],
  stats: CommentInsightsResult['stats']
): CommentHotVoiceSummary {
  let totalLikes = 0
  let totalWeight = 0
  let praiseWeight = 0
  let complaintWeight = 0
  let parentEffectiveCount = 0
  let replyEffectiveCount = 0

  for (const item of enriched) {
    const likes = Math.max(0, item.likeCount)
    const weight = 1 + likes
    totalLikes += likes
    totalWeight += weight
    if (item.stance === 'praise') praiseWeight += weight
    else if (item.stance === 'complaint') complaintWeight += weight

    if (item.isReply) replyEffectiveCount += 1
    else parentEffectiveCount += 1
  }

  const effectiveTotal = stats.effectiveCount || enriched.length
  const likeWeightedPraisePct = totalWeight > 0 ? Math.round((praiseWeight / totalWeight) * 100) : 0
  const likeWeightedComplaintPct =
    totalWeight > 0 ? Math.round((complaintWeight / totalWeight) * 100) : 0
  const countPraisePct =
    effectiveTotal > 0 ? Math.round((stats.praiseCount / effectiveTotal) * 100) : 0
  const countComplaintPct =
    effectiveTotal > 0 ? Math.round((stats.complaintCount / effectiveTotal) * 100) : 0

  const complaintDelta = likeWeightedComplaintPct - countComplaintPct
  const praiseDelta = countPraisePct - likeWeightedPraisePct
  const sentimentInverted =
    effectiveTotal >= 5 && totalLikes >= 20 && (praiseDelta >= 22 || complaintDelta >= 22)

  let inversionNote: string | null = null
  if (sentimentInverted) {
    if (complaintDelta >= 22) {
      inversionNote = `低赞区好评较多，但高赞热评负面占比达 ${likeWeightedComplaintPct}%（条数仅 ${countComplaintPct}%），需警惕水评控评并重点排查高赞痛点`
    } else {
      inversionNote = `低赞区好评条数占 ${countPraisePct}%，但按点赞加权好评仅占 ${likeWeightedPraisePct}%（负面加权 ${likeWeightedComplaintPct}%），高赞真实声量与表面好评倒挂，需警惕水评控评并重点核查高赞讨论`
    }
  }

  return {
    totalLikes,
    likeWeightedPraisePct,
    likeWeightedComplaintPct,
    countPraisePct,
    countComplaintPct,
    sentimentInverted,
    inversionNote,
    parentEffectiveCount,
    replyEffectiveCount
  }
}

function buildThreadDebates(enriched: EnrichedThreadComment[]): CommentThreadDebateItem[] {
  const rootById = new Map<string, EnrichedThreadComment>()
  const repliesByRoot = new Map<string, EnrichedThreadComment[]>()

  for (const item of enriched) {
    if (!item.isReply) {
      rootById.set(item.id, item)
    } else if (item.parentId) {
      const bucket = repliesByRoot.get(item.parentId)
      if (bucket) bucket.push(item)
      else repliesByRoot.set(item.parentId, [item])
    }
  }

  const scored: Array<{ rank: number; item: CommentThreadDebateItem }> = []

  for (const [rootId, replies] of repliesByRoot) {
    const root = rootById.get(rootId)
    if (!root || replies.length === 0) continue

    const complaintReplies = replies.filter((r) => r.stance === 'complaint').sort(byLikesThenScore)
    const maxReplyLike = replies.reduce((max, r) => Math.max(max, r.likeCount), 0)

    let kind: CommentThreadDebateKind | null = null
    let picked: EnrichedThreadComment[] = []
    let takeaway = ''

    const appendComplaints = complaintReplies.filter(
      (r) => Boolean(r.isFollowUp) || APPEND_REVERSAL_CUE_RE.test(r.text)
    )
    if ((root.stance === 'praise' || root.stance === 'neutral') && appendComplaints.length > 0) {
      kind = 'append_reversal'
      const otherComplaints = complaintReplies.filter((r) => !appendComplaints.includes(r))
      picked = [...appendComplaints, ...otherComplaints].slice(0, 3)
      const lead = picked[0]!
      takeaway = `买家首评正向（赞 ${root.likeCount}），但追评长测暴露「${truncateText(lead.text, 36)}」翻车问题（赞 ${lead.likeCount}），建议重点核查耐用度与批次品控`
    } else if (
      (root.stance === 'praise' || root.stance === 'neutral') &&
      complaintReplies.length > 0 &&
      (complaintReplies[0]!.likeCount > 0 || maxReplyLike < 20)
    ) {
      kind = 'debunk'
      picked = complaintReplies.slice(0, 3)
      const lead = picked[0]!
      takeaway = `父楼偏正向/中性（赞 ${root.likeCount}），但楼中楼出现「${truncateText(lead.text, 36)}」等拔草反驳（子评赞 ${lead.likeCount}），建议核实并正面回应`
    } else if (root.stance === 'question') {
      kind = 'answered_qa'
      picked = [...replies]
        .sort((a, b) => {
          const aSub = a.stance === 'praise' || a.stance === 'complaint' ? 1 : 0
          const bSub = b.stance === 'praise' || b.stance === 'complaint' ? 1 : 0
          return bSub - aSub || byLikesThenScore(a, b)
        })
        .slice(0, 3)
      const lead = picked[0]!
      takeaway = `买前追问在楼中楼得到实测解答（如「${truncateText(lead.text, 36)}」），可直接沉淀为详情页与置顶 FAQ`
    } else if (root.stance === 'complaint' && complaintReplies.length > 0) {
      kind = 'echo_pain'
      picked = complaintReplies.slice(0, 3)
      takeaway = `负面吐槽在楼中楼引发 ${complaintReplies.length} 条同类痛点附议，属于高确认度短板，建议优先排查改进`
    }

    if (!kind || picked.length === 0) continue

    const topReplies = picked.map((reply) => ({
      id: reply.id,
      text: reply.text,
      likeCount: reply.likeCount,
      stance: reply.stance
    }))
    const topReplyLikes = topReplies.reduce((sum, r) => sum + Math.max(0, r.likeCount), 0)

    scored.push({
      rank: Math.max(0, root.likeCount) + topReplyLikes,
      item: {
        kind,
        kindLabel: DEBATE_KIND_LABELS[kind],
        rootId: root.id,
        rootText: root.text,
        rootLikeCount: root.likeCount,
        rootReplyCount: Math.max(root.replyCount, replies.length),
        rootStance: root.stance,
        topReplies,
        takeaway
      }
    })
  }

  return scored
    .sort((a, b) => b.rank - a.rank || b.item.rootReplyCount - a.item.rootReplyCount)
    .slice(0, 6)
    .map((entry) => entry.item)
}

export function analyzeThreadInsights(
  enriched: EnrichedThreadComment[],
  stats: CommentInsightsResult['stats'],
  rawItems?: Array<{ id: string; text: string }>
): ThreadInsightsAnalysis {
  const parentTextMap = new Map<string, string>()
  if (rawItems) {
    for (const item of rawItems) parentTextMap.set(item.id, item.text)
  }
  for (const item of enriched) parentTextMap.set(item.id, item.text)

  const hotVoice = buildHotVoiceSummary(enriched, stats)
  const topParentHot = enriched
    .filter((item) => !item.isReply)
    .sort(byScoreThenLikes)
    .slice(0, 6)
    .map((item) => toHotSnippet(item, parentTextMap))
  const topReplyHot = enriched
    .filter((item) => item.isReply)
    .sort(byScoreThenLikes)
    .slice(0, 6)
    .map((item) => toHotSnippet(item, parentTextMap))
  const threadDebates = buildThreadDebates(enriched)

  return { hotVoice, topParentHot, topReplyHot, threadDebates }
}

export function appendThreadInsightsMarkdown(
  markdownBrief: string,
  analysis: ThreadInsightsAnalysis
): string {
  const { hotVoice, topParentHot, topReplyHot, threadDebates } = analysis
  const lines: string[] = [
    '',
    '## 8. 热评声量倒挂与楼层交锋洞察',
    `- 楼层构成：有效父评 **${hotVoice.parentEffectiveCount}** 条 ｜ 有效楼中楼 **${hotVoice.replyEffectiveCount}** 条 ｜ 累计点赞 **${hotVoice.totalLikes}**`,
    `- 声量对比：点赞加权好评 **${hotVoice.likeWeightedPraisePct}%**（条数 ${hotVoice.countPraisePct}%）｜ 点赞加权负面 **${hotVoice.likeWeightedComplaintPct}%**（条数 ${hotVoice.countComplaintPct}%）`
  ]

  if (hotVoice.sentimentInverted && hotVoice.inversionNote) {
    lines.push(`- **⚠️ 声量倒挂预警**：${hotVoice.inversionNote}`)
  }

  if (topParentHot.length > 0) {
    lines.push('', '### 父楼热评精选')
    for (const item of topParentHot.slice(0, 4)) {
      lines.push(`- [${item.stance}] ${truncateText(item.text, 120)}（赞 ${item.likeCount} / 回复 ${item.replyCount}）`)
    }
  }

  if (topReplyHot.length > 0) {
    lines.push('', '### 楼中楼热评精选')
    for (const item of topReplyHot.slice(0, 4)) {
      const parentRef = item.parentQuote ? `（回应「${item.parentQuote}」）` : ''
      lines.push(`- [${item.stance}] ${truncateText(item.text, 120)}（赞 ${item.likeCount}）${parentRef}`)
    }
  }

  if (threadDebates.length > 0) {
    lines.push('', '### 楼层交锋实录')
    for (const debate of threadDebates) {
      lines.push(
        `- **【${debate.kindLabel}】** 父评：${truncateText(debate.rootText, 90)}（赞 ${debate.rootLikeCount}）`
      )
      for (const reply of debate.topReplies.slice(0, 2)) {
        lines.push(`  - └ [${reply.stance}] ${truncateText(reply.text, 90)}（赞 ${reply.likeCount}）`)
      }
      lines.push(`  - 结论：${debate.takeaway}`)
    }
  }

  return `${markdownBrief}\n${lines.join('\n')}`
}
