import type {
  CommentHotVoiceSummary,
  CommentInsightDimensionSummary,
  CommentInsightFaqItem,
  CommentInsightScene,
  CommentInsightSnippet,
  CommentInsightSourcePlatform,
  CommentInsightStance,
  CommentInsightsResult,
  CommentInsightTopicIdea,
  CommentThreadDebateItem,
  CommentThreadDebateKind
} from '@goodnews/contracts'

export type EnrichedThreadComment = {
  id: string
  parentId: string | null
  text: string
  author: string | null
  authorUid?: string | null
  ipLocation?: string | null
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

const DEBATE_KIND_LABELS: Record<CommentInsightScene, Record<CommentThreadDebateKind, string>> = {
  discussion: {
    debunk: '观点反转交锋',
    append_reversal: '首评好评→追评翻车',
    answered_qa: '追问与回应',
    echo_pain: '质疑盖楼共鸣',
    hot_discussion: '楼中楼热议'
  },
  commerce: {
    debunk: '楼中楼反转质疑',
    append_reversal: '首评好评→追评翻车',
    answered_qa: '疑问与回应',
    echo_pain: '痛点盖楼共鸣',
    hot_discussion: '楼中楼热议'
  }
}

const APPEND_REVERSAL_CUE_RE = /^\[(?:\d+天后|买家|用户)?追评\]|追评/

// 强消费信号（避免单字「买」误伤时政/新闻讨论）
const COMMERCE_TITLE_CUE_RE =
  /测评|横评|实测|开箱|种草|拔草|避雷|平替|好物|推荐买|值不值|回购|性价比|旗舰店|百亿补贴|购物|电商|洗护|洗衣液|护肤|美妆|耳机|键盘|鼠标|手机|平板|笔记本|家电|吸尘器|吹风机|电动牙刷|咖啡机|显示器|投影仪|扫地机/

const COMMERCE_BODY_CUE_RE =
  /性价比|回购|囤货|平替|闭眼入|值不值得买|值得入手|推荐入手|退货|退款|客服|售后|发货|物流|快递|包装|假货|正品|旗舰店|智商税|踩雷|避雷|拔草|种草|追评|货不对板|做工|手感|续航|音质|画质|洗不干净|留香|去渍|假滑|漏液/

export function detectInsightScene(params: {
  mode: CommentInsightsResult['source']['mode']
  platform: CommentInsightSourcePlatform
  category: 'daily_care' | 'general'
  productName?: string | null
  title: string
  texts: string[]
}): CommentInsightScene {
  const { mode, platform, category, productName, title, texts } = params
  if (category === 'daily_care' || platform === 'taobao' || platform === 'jd' || productName?.trim()) {
    return 'commerce'
  }
  if (COMMERCE_TITLE_CUE_RE.test(title)) return 'commerce'

  const commerceHits = texts.reduce((acc, text) => acc + (COMMERCE_BODY_CUE_RE.test(text) ? 1 : 0), 0)
  const total = Math.max(1, texts.length)
  if (commerceHits >= 2 && (commerceHits / total >= 0.15 || commerceHits >= 5)) return 'commerce'
  if (mode === 'pasted_text' && texts.length <= 3 && commerceHits >= 1) return 'commerce'
  return 'discussion'
}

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
    ...(item.authorUid ? { authorUid: item.authorUid } : {}),
    ...(item.ipLocation ? { ipLocation: item.ipLocation } : {}),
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
  stats: CommentInsightsResult['stats'],
  scene: CommentInsightScene = 'commerce'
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
    if (scene === 'discussion') {
      inversionNote =
        complaintDelta >= 22
          ? `低赞区正向较多，但高赞热评负面/质疑占比达 ${likeWeightedComplaintPct}%（条数仅 ${countComplaintPct}%），说明高赞区争议明显高于表层均值`
          : `表层正向条数占 ${countPraisePct}%，但按点赞加权正向仅占 ${likeWeightedPraisePct}%（负面加权 ${likeWeightedComplaintPct}%），高赞讨论风向与表层条数存在明显分化`
    } else if (complaintDelta >= 22) {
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

function qaReplyPriority(stance: CommentInsightStance): number {
  if (stance === 'praise' || stance === 'complaint') return 2
  return stance === 'neutral' ? 1 : 0
}

function formatAnsweredQaTakeaway(scene: CommentInsightScene, lead: EnrichedThreadComment): string {
  const quote = truncateText(lead.text, 36)
  if (scene === 'discussion') {
    return lead.stance === 'question'
      ? `主楼引发楼中楼继续追问（如「${quote}」），可关注该焦点话题的后续讨论`
      : `主楼提问在楼中楼引发热赞回应（如「${quote}」），集中反映了评论区关注焦点`
  }
  return lead.stance === 'question'
    ? `评论区疑问在楼中楼引发进一步追问（如「${quote}」），说明该点仍存在信息缺口`
    : `评论区疑问在楼中楼得到高赞回应（如「${quote}」），可整理为置顶答疑参考`
}

function buildThreadDebates(
  enriched: EnrichedThreadComment[],
  scene: CommentInsightScene = 'commerce'
): CommentThreadDebateItem[] {
  const kindLabels = DEBATE_KIND_LABELS[scene]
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
      const quote = truncateText(lead.text, 36)
      takeaway =
        scene === 'discussion'
          ? `主楼偏正向/中性（赞 ${root.likeCount}），但楼中楼出现反面质疑「${quote}」（子评赞 ${lead.likeCount}），存在明显观点分歧`
          : `父楼偏正向/中性（赞 ${root.likeCount}），但楼中楼出现「${quote}」等反面反馈（子评赞 ${lead.likeCount}），建议核实并正面回应`
    } else if (root.stance === 'question') {
      kind = 'answered_qa'
      picked = [...replies]
        .sort((a, b) => qaReplyPriority(b.stance) - qaReplyPriority(a.stance) || byLikesThenScore(a, b))
        .slice(0, 3)
      const lead = picked[0]!
      takeaway = formatAnsweredQaTakeaway(scene, lead)
    } else if (root.stance === 'complaint' && complaintReplies.length > 0) {
      kind = 'echo_pain'
      picked = complaintReplies.slice(0, 3)
      takeaway =
        scene === 'discussion'
          ? `主楼负面/质疑观点在楼中楼引发 ${complaintReplies.length} 条同类附议，属于评论区高共识争议点`
          : `负面吐槽在楼中楼引发 ${complaintReplies.length} 条同类痛点附议，属于高确认度短板，建议优先排查改进`
    } else if (scene === 'discussion' && (root.likeCount >= 10 || maxReplyLike >= 5 || replies.length >= 2)) {
      kind = 'hot_discussion'
      picked = [...replies].sort(byLikesThenScore).slice(0, 3)
      const lead = picked[0]!
      const totalReplies = Math.max(root.replyCount, replies.length)
      takeaway = `高赞父评在楼中楼引发 ${totalReplies} 条延伸讨论，代表回应如「${truncateText(lead.text, 36)}」`
    }

    if (!kind || picked.length === 0) continue

    const topReplies = picked.map((reply) => ({
      id: reply.id,
      text: reply.text,
      likeCount: reply.likeCount,
      stance: reply.stance,
      ...(reply.author ? { author: reply.author } : {}),
      ...(reply.ipLocation ? { ipLocation: reply.ipLocation } : {})
    }))
    const topReplyLikes = topReplies.reduce((sum, r) => sum + Math.max(0, r.likeCount), 0)

    scored.push({
      rank: Math.max(0, root.likeCount) + topReplyLikes,
      item: {
        kind,
        kindLabel: kindLabels[kind],
        rootId: root.id,
        rootText: root.text,
        rootLikeCount: root.likeCount,
        rootReplyCount: Math.max(root.replyCount, replies.length),
        rootStance: root.stance,
        ...(root.author ? { rootAuthor: root.author } : {}),
        ...(root.ipLocation ? { rootIpLocation: root.ipLocation } : {}),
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
  rawItems?: Array<{ id: string; text: string }>,
  scene: CommentInsightScene = 'commerce'
): ThreadInsightsAnalysis {
  const parentTextMap = new Map<string, string>()
  if (rawItems) {
    for (const item of rawItems) parentTextMap.set(item.id, item.text)
  }
  for (const item of enriched) parentTextMap.set(item.id, item.text)

  const hotVoice = buildHotVoiceSummary(enriched, stats, scene)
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
  const threadDebates = buildThreadDebates(enriched, scene)

  return { hotVoice, topParentHot, topReplyHot, threadDebates }
}

export function buildDiscussionTopicIdeas(params: {
  subject: string
  dimensions: CommentInsightDimensionSummary[]
  faqItems: CommentInsightFaqItem[]
  stats: CommentInsightsResult['stats']
  threadDebates?: CommentThreadDebateItem[]
}): CommentInsightTopicIdea[] {
  const { subject, dimensions, faqItems, stats, threadDebates = [] } = params
  const ideas: CommentInsightTopicIdea[] = []
  const push = (angle: string, hookTitle: string, targetPain: string, evidenceCount: number) => {
    if (ideas.length < 5 && !ideas.some((i) => i.angle === angle)) {
      ideas.push({ angle, hookTitle, targetPain, evidenceCount })
    }
  }

  const topComplaint = [...dimensions]
    .filter((d) => d.complaintCount > 0)
    .sort((a, b) => b.complaintCount - a.complaintCount)[0]
  if (topComplaint || stats.complaintCount > 0) {
    const label = topComplaint?.label ?? '核心争议点'
    push(
      '争议焦点拆解',
      `围绕${subject}，评论区集中质疑「${label}」的真实原因梳理`,
      `回应评论区 ${topComplaint?.complaintCount ?? stats.complaintCount} 条高频质疑与不同观点`,
      topComplaint?.complaintCount ?? stats.complaintCount
    )
  }
  if (faqItems.length > 0) {
    push(
      '高频疑问梳理',
      `关于${subject}，评论区追问最多的 ${Math.min(faqItems.length, 5)} 个焦点问题一次理清`,
      `解答「${faqItems[0]?.question ?? '高频提问'}」等观众核心关切`,
      Math.max(stats.questionCount, faqItems.reduce((sum, item) => sum + item.frequency, 0))
    )
  }
  if (threadDebates.length > 0) {
    const leadDebate = threadDebates[0]!
    push(
      '正反观点对照',
      `从「${leadDebate.kindLabel}」看${subject}评论区的核心分歧与高赞理由`,
      `拆解父评与楼中楼互动最激烈的真实讨论脉络`,
      Math.max(1, threadDebates.length)
    )
  }
  if (stats.praiseCount > 0) {
    push(
      '高赞观点盘点',
      `${subject}为何能引发共鸣？评论区高赞认同角度与支持理由合集`,
      `提炼 ${stats.praiseCount} 条正向反馈背后的共识要点`,
      stats.praiseCount
    )
  }
  if (ideas.length < 3) {
    push(
      '评论区热议复盘',
      `汇总 ${stats.effectiveCount} 条有效评论：围绕${subject}的主流态度与延展视角`,
      `结合正负声量与楼层互动给出客观复盘切入点`,
      Math.max(1, stats.effectiveCount)
    )
  }
  return ideas
}

export function appendThreadInsightsMarkdown(
  markdownBrief: string,
  analysis: ThreadInsightsAnalysis,
  scene: CommentInsightScene = 'commerce'
): string {
  const { hotVoice, topParentHot, topReplyHot, threadDebates } = analysis
  const isDiscussion = scene === 'discussion'
  const lines: string[] = [
    '',
    '## 8. 热评声量倒挂与楼层交锋洞察',
    `- 楼层构成：有效父评 **${hotVoice.parentEffectiveCount}** 条 ｜ 有效楼中楼 **${hotVoice.replyEffectiveCount}** 条 ｜ 累计点赞 **${hotVoice.totalLikes}**`,
    isDiscussion
      ? `- 声量对比：点赞加权正向 **${hotVoice.likeWeightedPraisePct}%**（条数 ${hotVoice.countPraisePct}%）｜ 点赞加权质疑 **${hotVoice.likeWeightedComplaintPct}%**（条数 ${hotVoice.countComplaintPct}%）`
      : `- 声量对比：点赞加权好评 **${hotVoice.likeWeightedPraisePct}%**（条数 ${hotVoice.countPraisePct}%）｜ 点赞加权负面 **${hotVoice.likeWeightedComplaintPct}%**（条数 ${hotVoice.countComplaintPct}%）`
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
