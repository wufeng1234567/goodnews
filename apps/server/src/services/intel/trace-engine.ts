import { randomUUID } from 'node:crypto'
import type {
  AuthorHistoryItem, AuthorHistoryPlatform, IntelLink, IntelTraceEdge, ReadSourceComment,
  ReadSourceKind, ReadSourceMetrics, ReadSourceResult, TraceAttentionSummary, TraceEvidenceNode,
  TraceKeyFinding, TraceRelation, TraceSourceInput, TraceSourceResult, TraceStance
} from '@goodnews/contracts'
import { isSafePublicHttpUrl } from '../../agent/local-web-tools.js'
import type { Db } from '../../infra/db/connection.js'
import { normalizeGlobalUrl, sha256Hex } from '../hot/triage/layer1-clean.js'
import { cleanText } from '../ingest/clean.js'
import { fetchAuthorHistory, inferAuthorFromUrl } from './author-history.js'
import { IntelMemoryStore } from './memory-store.js'
import { readSourceUrl } from './source-reader.js'
import { IntelTraceStore, type UpsertTraceEdgeInput } from './trace-store.js'

const BRANCH_CONCURRENCY = 2
const MAX_DEPTH2_HOPS = 2
const MAX_HISTORY_ATTACH = 3
const MAX_KEY_FINDINGS = 6

const CONTRADICT_PATTERNS: RegExp[] = [
  /(?:翻车|假教程|扣了|多扣|扣费|只退|不给退|拒退|退款失败|封号|被封|永久封禁|失效|已修复|用不了|不能用|不可用|报错|不支持|慎入|避坑|别信|不要信|误导|并非|实际上不是|根本不是|造假|辟谣|打假|跑路|踩坑|血亏|骗(?:子|局|人|钱)?)/i,
  /\b(?:refund\s+failed|no\s+refund|no\s+longer\s+works?|doesn['’]?t\s+work|don['’]?t\s+work|didn['’]?t\s+work|not\s+working|stopped\s+working|scam(?:mer|med)?|fake|broken|failed|overcharged|charged|suspended|banned|debunked|misleading|patched|false|hoax|fraud)\b/i
]
const OFFICIAL_DOC_CONTRADICT_PATTERNS: RegExp[] = [
  /(?:辟谣|打假|跑路|永久下线|已停止服务|已停服|已废弃)/i,
  /\b(?:scam(?:mer|med)?|hoax|debunked|fraud|deprecated|discontinued)\b/i
]
const SUPPORT_PATTERNS: RegExp[] = [
  /(?:实测可用|亲测有效|亲测可用|实测有效|已成功|确实可以|确实有效|已到账|已复现|成功复现|验证通过|测试通过)/i,
  /\b(?:works?\s+for\s+me|worked\s+for\s+me|still\s+works|can\s+confirm|confirmed|verified|successfully|reproduced|fixed\s+in)\b/i
]
const OFFICIAL_HELP_DOCS_HOSTS = new Set(
  'support.google.com support.apple.com support.github.com support.microsoft.com support.openai.com support.anthropic.com support.cloudflare.com support.stripe.com support.mozilla.org learn.microsoft.com doc.rust-lang.org platform.openai.com docs.anthropic.com developer.mozilla.org roadmap.sh rfc-editor.org datatracker.ietf.org'.split(' ')
)
const OFFICIAL_DOCS_SUBDOMAIN_RE = /^(?:help|docs|developer|developers)\.[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i
const LOW_SIGNAL_COMMENT_RE =
  /^(?:666+|牛逼|nb|顶|mark|收藏|插眼|好耶|感谢|谢谢|thanks|thx|ok+|lol|lmao|nice|cool|awesome|great|good|wow|yes|no|same|true|agreed|bump|up|\+1|哈哈+|笑死|收到|已发|私信(?:我)?|看私信|蹲|求链接|求分享|link\s*(?:pls|please)?|where(?:\s+is|\s*'s)?\s+(?:the\s+)?link|关闭翻译(?:啊|吧)?|嗯+|哦+|好(?:的|吧)?|[\p{P}\p{S}\s]+)$/iu
const NON_FOLLOWABLE_EXT_RE =
  /\.(?:png|jpe?g|gif|webp|avif|svg|ico|bmp|mp4|webm|mov|m3u8|mp3|wav|ogg|zip|rar|7z|tar|gz|bz2|exe|msi|dmg|pkg|apk|deb|rpm|pdf)(?:$|\?)/i
const NON_FOLLOWABLE_HOSTS = new Set('t.co pic.x.com pic.twitter.com pbs.twimg.com video.twimg.com abs.twimg.com i.redd.it v.redd.it preview.redd.it'.split(' '))
const NON_FOLLOWABLE_PATH_RE = /\/(?:intent|hashtag|login|signin|signup|oauth|share)\b/i
const TOPIC_STOPWORDS = new Set('the and for with that this from have just your about what when will how why not are was were been into http https com www status thread update today here there more very 这个 那个 大家 分享 教程 一下 什么 怎么 如何 可以 已经 现在 真的 今天'.split(' '))
const PLATFORM_LABELS: Record<AuthorHistoryPlatform, string> = { x: 'X', github: 'GitHub', v2ex: 'V2EX', reddit: 'Reddit' }
const BASE_SIGNAL: Record<TraceRelation, number> = { root: 100, parent: 72, quote: 70, comment_branch: 65, comment_link: 60, author_history: 58, post_link: 55 }

export type TraceSourceDeps = {
  db?: Db; memoryStore?: IntelMemoryStore; traceStore?: IntelTraceStore
  signal?: AbortSignal; readSourceFn?: typeof readSourceUrl; fetchAuthorHistoryFn?: typeof fetchAuthorHistory
}

type BranchTask = {
  parentId: string; parentUrl: string; url: string; depth: number; relation: TraceRelation; priority: number
  hintAuthor?: string | null; hintStance?: TraceStance; hintReason?: string
}
type ExecutedBranch = { task: BranchTask; node: TraceEvidenceNode; rawResult: ReadSourceResult | null }

function extractFocusTokens(focusQuery?: string | null): string[] {
  const raw = focusQuery?.trim()
  if (!raw) return []
  return [...new Set((raw.match(/[A-Za-z0-9_.-]{2,}|[\u3400-\u9fff]{2,}/g) ?? []).map((t) => t.toLowerCase()))].slice(0, 8)
}

function matchesFocus(text: string, focusTokens: string[]): boolean {
  if (focusTokens.length === 0 || !text) return false
  const lower = text.toLowerCase()
  return focusTokens.some((token) => lower.includes(token))
}

/** 判断 URL 是否属于官方帮助中心、技术文档或规范域名。 */
export function isOfficialHelpOrDocsUrl(url?: string | null): boolean {
  const trimmed = url?.trim()
  if (!trimmed) return false
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
    return OFFICIAL_HELP_DOCS_HOSTS.has(host) || OFFICIAL_DOCS_SUBDOMAIN_RE.test(host)
  } catch { return false }
}

/** 双语确定性立场分类器：识别反驳/正向佐证；对官方帮助与文档域名过滤中性政策词，避免误判。 */
export function classifyEvidenceStance(
  text: string, focusQuery?: string | null, sourceUrl?: string | null
): { stance: TraceStance; reason?: string } {
  const normalized = cleanText(text)
  if (!normalized) return { stance: 'context' }
  const suffix = matchesFocus(normalized, extractFocusTokens(focusQuery)) ? '（关联关注焦点）' : ''
  if (isOfficialHelpOrDocsUrl(sourceUrl)) {
    for (const pattern of OFFICIAL_DOC_CONTRADICT_PATTERNS) {
      const m = normalized.match(pattern)
      if (m?.[0]) return { stance: 'contradicts', reason: `命中反驳/风险线索「${m[0]}」${suffix}` }
    }
    return { stance: 'context', reason: '官方帮助/文档说明（中立参考）' }
  }
  for (const pattern of CONTRADICT_PATTERNS) {
    const m = normalized.match(pattern)
    if (m?.[0]) return { stance: 'contradicts', reason: `命中反驳/风险线索「${m[0]}」${suffix}` }
  }
  for (const pattern of SUPPORT_PATTERNS) {
    const m = normalized.match(pattern)
    if (m?.[0]) return { stance: 'supports', reason: `命中正向佐证线索「${m[0]}」${suffix}` }
  }
  return { stance: 'context' }
}

function isFollowableOutboundUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim()
  if (!trimmed || !isSafePublicHttpUrl(trimmed)) return false
  try {
    const u = new URL(trimmed)
    const host = u.hostname.toLowerCase().replace(/^www\./, '')
    return !NON_FOLLOWABLE_HOSTS.has(host) && !NON_FOLLOWABLE_EXT_RE.test(u.pathname) && !NON_FOLLOWABLE_PATH_RE.test(u.pathname)
  } catch { return false }
}

function scoreOutboundDomain(rawUrl: string): number {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, '')
    if (host === 'github.com') return 18
    if (/^(?:docs|support|developers)\.|^(?:openai|anthropic)\.com$/.test(host)) return 15
    if (/^(?:x|twitter|reddit|v2ex)\.com$|^news\.ycombinator\.com$|^t\.me$/.test(host)) return 12
    return 6
  } catch { return 0 }
}

function scoreCommentSignal(comment: ReadSourceComment, focusTokens: string[]): number {
  let score = comment.stance === 'contradicts' ? 100 : comment.stance === 'supports' ? 45 : 0
  if (comment.images?.length) score += 35 + Math.min(15, (comment.images.length - 1) * 5)
  if (comment.links?.length) score += 30
  if (comment.replyCount && comment.replyCount > 0) score += Math.min(25, comment.replyCount * 4)
  if (comment.score && comment.score > 0) score += Math.min(25, Math.round(Math.log10(comment.score + 1) * 10))
  if (comment.tag === 'author_followup' || comment.tag === 'thread') score += 20
  const len = comment.text.trim().length
  score += len >= 40 ? 12 : len >= 15 ? 6 : 0
  if (matchesFocus(comment.text, focusTokens)) score += 18
  return score
}

/** 标注评论立场、折叠无实质内容的水评，并将反驳/附图/带外链的高含金量评论排至最前。 */
function processComments(
  comments: ReadSourceComment[], existingCollapsed: number | undefined, focusQuery: string | null, maxKeep: number
): { kept: ReadSourceComment[]; collapsedCount: number } {
  const focusTokens = extractFocusTokens(focusQuery)
  let collapsedCount = Math.max(0, existingCollapsed ?? 0)
  const ranked: Array<{ comment: ReadSourceComment; score: number; order: number }> = []
  for (let i = 0; i < comments.length; i += 1) {
    const raw = comments[i]
    if (!raw) continue
    const cleanedText = cleanText(raw.text)
    const classified = classifyEvidenceStance(cleanedText, focusQuery)
    const stance: TraceStance =
      classified.stance === 'contradicts' ? 'contradicts'
        : raw.stance === 'contradicts' || raw.stance === 'supports' ? raw.stance
          : classified.stance
    const isLowSignal =
      stance === 'context' && !raw.images?.length && !raw.links?.length && !(raw.replyCount && raw.replyCount > 0) &&
      (cleanedText.length < 4 || LOW_SIGNAL_COMMENT_RE.test(cleanedText))
    if (isLowSignal) { collapsedCount += 1; continue }
    const annotated: ReadSourceComment = { ...raw, text: cleanedText || raw.text, stance }
    ranked.push({ comment: annotated, score: scoreCommentSignal(annotated, focusTokens), order: i })
  }
  ranked.sort((a, b) => b.score - a.score || a.order - b.order)
  return { kept: ranked.slice(0, maxKeep).map((entry) => entry.comment), collapsedCount }
}

function computeSignalScore(
  ok: boolean, relation: TraceRelation, stance: TraceStance, excerpt: string | null,
  imagesCount: number, linksCount: number, metrics: ReadSourceMetrics | undefined, focusTokens: string[]
): number {
  if (!ok) return 0
  let score = BASE_SIGNAL[relation] + (stance === 'contradicts' ? 25 : stance === 'supports' ? 15 : 0)
  if (imagesCount > 0) score += 10
  if (linksCount > 0) score += 5
  if (excerpt && excerpt.length >= 100) score += 8
  if (excerpt && matchesFocus(excerpt, focusTokens)) score += 10
  const eng = (metrics?.likes ?? 0) + (metrics?.points ?? 0) + (metrics?.stars ?? 0) + (metrics?.comments ?? 0) * 2
  if (eng > 0) score += Math.min(10, Math.round(Math.log10(eng + 1) * 4))
  return Math.min(100, Math.max(0, score))
}

function extractAutoTopicKeyword(root: ReadSourceResult): string | null {
  const seed = `${root.title ?? ''} ${(root.content ?? '').slice(0, 300)}`.replace(/https?:\/\/\S+|@[A-Za-z0-9_]+/gi, ' ')
  const seen = new Set<string>()
  const picked: string[] = []
  for (const token of seed.match(/[A-Za-z][A-Za-z0-9._-]{2,24}|[\u3400-\u9fff]{2,8}/g) ?? []) {
    const lower = token.toLowerCase()
    if (seen.has(lower) || TOPIC_STOPWORDS.has(lower)) continue
    seen.add(lower)
    picked.push(token)
    if (picked.length >= 2) break
  }
  return picked.join(' ').trim().slice(0, 40) || null
}

function inferAuthorTarget(
  rootRes: ReadSourceResult, canonicalRootUrl: string, rawRootUrl: string
): { platform: AuthorHistoryPlatform; author: string } | null {
  const kind = rootRes.kind
  if (kind === 'x' || kind === 'github' || kind === 'v2ex' || kind === 'reddit') {
    const raw = rootRes.author?.trim() ?? ''
    const cleaned = (kind === 'reddit' ? raw.replace(/^u\//i, '') : raw).replace(/^@+/, '').trim()
    if (cleaned && !/^\[(?:deleted|removed)\]$/i.test(cleaned)) return { platform: kind, author: cleaned }
  }
  return inferAuthorFromUrl(canonicalRootUrl) ?? inferAuthorFromUrl(rawRootUrl)
}

function mergePriorWarnings(lists: IntelTraceEdge[][]): IntelTraceEdge[] {
  const byId = new Map<string, IntelTraceEdge>()
  for (const list of lists) for (const edge of list) byId.set(edge.id, edge)
  return [...byId.values()].sort((a, b) => (a.stance === 'contradicts' ? 0 : 1) - (b.stance === 'contradicts' ? 0 : 1) || b.updatedAt.localeCompare(a.updatedAt)).slice(0, 10)
}

function safeGetPriorWarnings(store: IntelTraceStore | undefined, url: string, author?: string | null): IntelTraceEdge[] {
  try { return store ? store.getPriorWarningsForUrlOrAuthor(url, author) : [] } catch { return [] }
}

async function mapWithConcurrency<T, R>(items: T[], concurrency: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  if (items.length === 0) return []
  const results = new Array<R>(items.length)
  let cursor = 0
  const run = async (): Promise<void> => {
    while (cursor < items.length) {
      const idx = cursor++
      const item = items[idx]
      if (item !== undefined) results[idx] = await worker(item)
    }
  }
  await Promise.all(Array.from({ length: Math.min(Math.max(1, concurrency), items.length) }, () => run()))
  return results
}

function buildExcerpt(content: string | null, title: string | null): string | null {
  const text = cleanText(content || title || '')
  return !text ? null : text.length > 360 ? `${text.slice(0, 357)}…` : text
}

function buildFindingSummary(text: string, stanceReason?: string): string {
  const snippet = cleanText(text).slice(0, 150)
  return !stanceReason ? snippet || '存在关键上下文线索' : snippet ? `${stanceReason}：${snippet}` : stanceReason
}

function buildFailedNode(
  id: string, parentId: string | null, depth: number, relation: TraceRelation, url: string, error: string,
  opts?: { author?: string | null; stance?: TraceStance; stanceReason?: string }
): TraceEvidenceNode {
  return {
    id, parentId, depth, relation, stance: opts?.stance ?? 'unverified',
    ...(opts?.stanceReason ? { stanceReason: opts.stanceReason } : {}),
    signalScore: 0, ok: false, kind: 'webpage', platform: 'Web', source: 'Web',
    url, author: opts?.author ?? null, title: null, publishedAt: null, excerpt: null, error
  }
}

function buildFailedTraceResult(
  sessionId: string, rootUrl: string, focusQuery: string | null, maxDepth: number, maxBranches: number,
  priorWarnings: IntelTraceEdge[], error: string, author?: string | null
): TraceSourceResult {
  return {
    ok: false, sessionId, rootUrl, focusQuery, budget: { maxDepth, maxBranches, visitedCount: 1 },
    summary: {
      headline: `根节点读取失败：${error}`,
      riskLevel: priorWarnings.some((e) => e.stance === 'contradicts') ? 'caution' : 'unknown',
      totalNodesVisited: 1, keptHighSignalNodes: 0, collapsedLowSignalComments: 0,
      contradictIds: [], supportIds: [], contextIds: [], keyFindings: []
    },
    nodes: [buildFailedNode('n0', null, 0, 'root', rootUrl, error, { author })],
    edges: [], priorWarnings, error
  }
}

/** 统一构造深读节点与作者历史节点：完成评论立场标注/折叠、综合立场判定与信号分计算。 */
function buildEvidenceNode(params: {
  id: string; parentId: string | null; depth: number; relation: TraceRelation; ok: boolean
  kind: ReadSourceKind; platform: string; source: string; url: string; author: string | null
  title: string | null; publishedAt: string | null; content: string | null; extraText?: string
  metrics: ReadSourceMetrics; images?: string[]; links?: IntelLink[]; comments: ReadSourceComment[]
  existingCollapsed?: number; maxComments: number; focusQuery: string | null
  hint?: { stance?: TraceStance; reason?: string }; error?: string
}): TraceEvidenceNode {
  const { kept, collapsedCount } = processComments(params.comments, params.existingCollapsed, params.focusQuery, params.maxComments)
  const evidenceText = [params.title ?? '', params.content ?? '', params.extraText ?? '', ...kept.slice(0, 5).map((c) => c.text)]
    .filter(Boolean).join('\n')
  const classified = classifyEvidenceStance(evidenceText, params.focusQuery, params.url)
  const useHint = !isOfficialHelpOrDocsUrl(params.url) && classified.stance === 'context' && Boolean(params.hint?.stance && params.hint.stance !== 'context')
  const stance: TraceStance = useHint ? (params.hint?.stance ?? 'context') : classified.stance
  const stanceReason = useHint ? params.hint?.reason : classified.reason
  const excerpt = buildExcerpt(params.content, params.title)
  const signalScore = computeSignalScore(
    params.ok, params.relation, stance, excerpt,
    params.images?.length ?? 0, params.links?.length ?? 0, params.metrics, extractFocusTokens(params.focusQuery)
  )
  return {
    id: params.id, parentId: params.parentId, depth: params.depth, relation: params.relation,
    stance, ...(stanceReason ? { stanceReason } : {}), signalScore, ok: params.ok,
    kind: params.kind, platform: params.platform, source: params.source, url: normalizeGlobalUrl(params.url),
    author: params.author, title: params.title, publishedAt: params.publishedAt, excerpt,
    ...(Object.keys(params.metrics).length > 0 ? { metrics: params.metrics } : {}),
    ...(params.images?.length ? { images: params.images.slice(0, 6) } : {}),
    ...(params.links?.length ? { links: params.links.slice(0, 8) } : {}),
    ...(kept.length > 0 ? { topComments: kept } : {}),
    collapsedLowSignalCount: collapsedCount,
    ...(params.error ? { error: params.error } : {})
  }
}

function buildNodeFromRead(
  id: string, parentId: string | null, depth: number, relation: TraceRelation, res: ReadSourceResult,
  focusQuery: string | null, maxComments: number, hint?: { stance?: TraceStance; reason?: string }
): TraceEvidenceNode {
  return buildEvidenceNode({
    id, parentId, depth, relation, ok: res.ok, kind: res.kind, platform: res.platform, source: res.source,
    url: res.url, author: res.author, title: res.title, publishedAt: res.publishedAt, content: res.content,
    metrics: res.metrics, images: res.images, links: res.links, comments: res.comments,
    existingCollapsed: res.collapsedLowSignalCount, maxComments, focusQuery, hint, error: res.error
  })
}

function buildNodeFromHistory(id: string, parentId: string, item: AuthorHistoryItem, focusQuery: string | null): TraceEvidenceNode {
  const expanded = item.expandedDetail
  const displayPlatform = PLATFORM_LABELS[item.platform]
  return buildEvidenceNode({
    id, parentId, depth: 1, relation: 'author_history', ok: true, kind: item.platform as ReadSourceKind,
    platform: displayPlatform, source: `${displayPlatform} · @${item.author.replace(/^@+/, '')}`,
    url: item.url, author: item.author, title: item.title || null, publishedAt: item.publishedAt,
    content: expanded?.content ?? item.summary, extraText: [item.summary, item.quotedText ?? ''].filter(Boolean).join('\n'),
    metrics: item.metrics, images: expanded?.images?.length ? expanded.images : item.images,
    links: expanded?.links?.length ? expanded.links : item.links, comments: expanded?.comments ?? [],
    existingCollapsed: expanded?.collapsedLowSignalCount, maxComments: 4, focusQuery
  })
}

/** 从已完成的一跳 `comment_branch` 节点中为每个分支挑选优先级最高的单条反驳/证据外链用于二跳深挖。 */
function selectDepth2Candidates(
  depth1Branches: ExecutedBranch[], queuedUrls: Set<string>, maxCount: number, focusQuery: string | null
): BranchTask[] {
  if (maxCount <= 0) return []
  const branches = depth1Branches
    .filter((entry) => entry.task.relation === 'comment_branch' && entry.node.ok)
    .sort((a, b) => (a.node.stance === 'contradicts' ? 0 : 1) - (b.node.stance === 'contradicts' ? 0 : 1) || b.node.signalScore - a.node.signalScore)

  const tasks: BranchTask[] = []
  for (const branch of branches) {
    if (tasks.length >= maxCount) break
    const cands: Array<Omit<BranchTask, 'parentId' | 'parentUrl' | 'depth'>> = []
    for (const comment of branch.node.topComments ?? []) {
      const cStance = classifyEvidenceStance(comment.text, focusQuery)
      const boost = comment.stance === 'contradicts' || cStance.stance === 'contradicts' ? 40 : 10
      for (const link of comment.links ?? []) {
        if (isFollowableOutboundUrl(link.url)) {
          cands.push({ url: link.url, relation: 'comment_link', priority: 100 + boost + scoreOutboundDomain(link.url), hintAuthor: comment.author, hintStance: comment.stance ?? cStance.stance, hintReason: cStance.reason })
        }
      }
      if (comment.url && isSafePublicHttpUrl(comment.url) && comment.stance === 'contradicts') {
        cands.push({ url: comment.url, relation: 'comment_branch', priority: 135, hintAuthor: comment.author, hintStance: 'contradicts', hintReason: cStance.reason })
      }
    }
    for (const link of branch.rawResult?.links ?? []) {
      if (isFollowableOutboundUrl(link.url)) {
        cands.push({ url: link.url, relation: 'comment_link', priority: 90 + (branch.node.stance === 'contradicts' ? 25 : 0) + scoreOutboundDomain(link.url), hintAuthor: branch.node.author, hintStance: branch.node.stance, hintReason: branch.node.stanceReason })
      }
    }
    cands.sort((a, b) => b.priority - a.priority)
    for (const cand of cands) {
      const normalized = normalizeGlobalUrl(cand.url)
      const key = normalized.toLowerCase()
      if (queuedUrls.has(key)) continue
      queuedUrls.add(key)
      tasks.push({ ...cand, parentId: branch.node.id, parentUrl: branch.node.url, url: normalized, depth: 2 })
      break
    }
  }
  return tasks
}

/** 构造抗注意力过载的 L0 风险摘要：按冲突/佐证/上下文分桶，并提炼未展开评论区的关键实证。 */
function buildAttentionSummary(
  rootNode: TraceEvidenceNode, nodes: TraceEvidenceNode[], priorWarnings: IntelTraceEdge[], focusQuery: string | null
): { summary: TraceAttentionSummary; unexpandedContradictNote: string | null } {
  const nonRoot = nodes.filter((n) => n.id !== rootNode.id)
  const expandedUrls = new Set(nonRoot.map((n) => normalizeGlobalUrl(n.url).toLowerCase()))
  const byScore = (a: TraceEvidenceNode, b: TraceEvidenceNode): number => b.signalScore - a.signalScore
  const contradictNodes = nonRoot.filter((n) => n.stance === 'contradicts').sort(byScore)
  const supportNodes = nonRoot.filter((n) => n.stance === 'supports').sort(byScore)
  const contextNodes = nonRoot.filter((n) => n.stance !== 'contradicts' && n.stance !== 'supports').sort(byScore)

  const virtualContradicts: TraceKeyFinding[] = []
  const virtualSupports: TraceKeyFinding[] = []
  for (const comment of rootNode.topComments ?? []) {
    if (comment.url && expandedUrls.has(normalizeGlobalUrl(comment.url).toLowerCase())) continue
    if (comment.stance !== 'contradicts' && comment.stance !== 'supports') continue
    const finding: TraceKeyFinding = {
      stance: comment.stance, nodeId: rootNode.id, relation: 'comment_branch', author: comment.author,
      summary: buildFindingSummary(comment.text, classifyEvidenceStance(comment.text, focusQuery).reason),
      url: comment.url ? normalizeGlobalUrl(comment.url) : rootNode.url, publishedAt: comment.publishedAt
    }
    if (comment.stance === 'contradicts') virtualContradicts.push(finding)
    else virtualSupports.push(finding)
  }

  const contradictCount = contradictNodes.length + virtualContradicts.length
  const supportCount = supportNodes.length + virtualSupports.length
  const priorContradicts = priorWarnings.filter((e) => e.stance === 'contradicts').length
  const hasPriorWarn = priorContradicts > 0
  const riskLevel: TraceAttentionSummary['riskLevel'] =
    contradictCount >= 2 || (hasPriorWarn && contradictCount >= 1) ? 'high'
      : contradictCount === 1 || hasPriorWarn ? 'caution'
        : supportCount >= 1 ? 'low' : 'unknown'

  const keyFindings: TraceKeyFinding[] = []
  const seenKeys = new Set<string>()
  const pushFinding = (f: TraceKeyFinding): void => {
    if (keyFindings.length >= MAX_KEY_FINDINGS) return
    const key = `${f.url.toLowerCase()}::${f.summary.slice(0, 48)}`
    if (!seenKeys.has(key)) { seenKeys.add(key); keyFindings.push(f) }
  }
  const toFinding = (n: TraceEvidenceNode): TraceKeyFinding => ({
    stance: n.stance, nodeId: n.id, relation: n.relation, author: n.author,
    summary: buildFindingSummary(n.excerpt || n.title || n.source, n.stanceReason), url: n.url, publishedAt: n.publishedAt
  })

  for (const n of contradictNodes) pushFinding(toFinding(n))
  for (const f of virtualContradicts) pushFinding(f)
  for (const n of supportNodes) pushFinding(toFinding(n))
  for (const f of virtualSupports) pushFinding(f)
  for (const n of contextNodes) if (n.ok) pushFinding(toFinding(n))

  const totalNodesVisited = nodes.length
  const keptHighSignalNodes = nodes.filter((n) => n.ok && n.signalScore >= 50).length
  const collapsedLowSignalComments = nodes.reduce((sum, n) => sum + (n.collapsedLowSignalCount ?? 0), 0)
  const cNote = collapsedLowSignalComments > 0 ? `（折叠 ${collapsedLowSignalComments} 条低信号水评）` : ''
  const headline =
    contradictCount > 0 && hasPriorWarn
      ? `已核验 ${totalNodesVisited} 个节点${cNote}：发现 ${contradictCount} 处反驳/风险实证且命中历史预警，建议优先查看冲突分支`
      : contradictCount > 0
        ? `已核验 ${totalNodesVisited} 个节点${cNote}：发现 ${contradictCount} 处反驳/风险实证，建议优先查看冲突分支`
        : hasPriorWarn
          ? `已核验 ${totalNodesVisited} 个节点${cNote}：命中 ${priorContradicts} 条历史反驳/风险记录，建议结合预警谨慎判断`
          : supportCount > 0
            ? `已核验 ${totalNodesVisited} 个节点${cNote}：发现 ${supportCount} 处正向实测佐证，暂未发现明显反驳信号`
            : `已核验 ${totalNodesVisited} 个节点${cNote}：已汇总上下游上下文线索，暂未发现明确佐证或反驳信号`

  return {
    summary: {
      headline, riskLevel, totalNodesVisited, keptHighSignalNodes, collapsedLowSignalComments,
      contradictIds: contradictNodes.map((n) => n.id), supportIds: supportNodes.map((n) => n.id),
      contextIds: contextNodes.map((n) => n.id), keyFindings
    },
    unexpandedContradictNote: contradictNodes.length === 0 && virtualContradicts[0] ? virtualContradicts[0].summary : null
  }
}

function toTransientEdges(inputs: UpsertTraceEdgeInput[]): IntelTraceEdge[] {
  const now = new Date().toISOString()
  return inputs.map((e) => {
    const parentUrl = normalizeGlobalUrl(e.parentUrl)
    const childUrl = normalizeGlobalUrl(e.childUrl)
    return {
      id: `edge_${sha256Hex(`${parentUrl}\n${childUrl}\n${e.relation}`).slice(0, 24)}`,
      sessionId: e.sessionId, rootUrl: normalizeGlobalUrl(e.rootUrl), parentUrl, childUrl,
      relation: e.relation, stance: e.stance, author: e.author?.trim().replace(/^@+/, '') || null,
      childTitle: e.childTitle?.trim() || null, note: e.note?.trim() || null,
      publishedAt: e.publishedAt?.trim() || null, createdAt: now, updatedAt: now
    }
  })
}

/**
 * 预算受控的多跳证据链溯源引擎：
 * 围绕根 URL 按优先级展开上文/引用、高含金量评论分支、外链与同作者 90 天历史发言，
 * 自动折叠水评、提炼抗注意力过载的 L0 风险摘要，并将高价值节点与关系边沉淀至本地存储。
 */
export async function traceSourceUrl(input: TraceSourceInput, deps?: TraceSourceDeps): Promise<TraceSourceResult> {
  const maxDepth = Math.min(2, Math.max(1, Math.floor(input.maxDepth ?? 1)))
  const maxBranches = Math.min(8, Math.max(1, Math.floor(input.maxBranches ?? 4)))
  const expandCommentBranches = Math.min(3, Math.max(0, Math.floor(input.expandCommentBranches ?? 2)))
  const includeParent = input.includeParent ?? true
  const includeCommentLinks = input.includeCommentLinks ?? true
  const includeAuthorHistory = input.includeAuthorHistory ?? true
  const authorHistoryLimit = Math.min(30, Math.max(5, Math.floor(input.authorHistoryLimit ?? 15)))
  const saveEdges = input.saveEdges ?? true
  const focusQuery = input.focusQuery?.trim() || null

  const sessionId = `trace_${randomUUID().replace(/-/g, '').slice(0, 16)}`
  const rootUrl = normalizeGlobalUrl(input.url.trim())
  const traceStore = deps?.traceStore ?? (deps?.db ? new IntelTraceStore(deps.db) : undefined)
  const memoryStore = deps?.memoryStore ?? (deps?.db ? new IntelMemoryStore(deps.db) : undefined)
  const readSourceFn = deps?.readSourceFn ?? readSourceUrl
  const fetchAuthorHistoryFn = deps?.fetchAuthorHistoryFn ?? fetchAuthorHistory
  const signal = deps?.signal

  // Step 1 & 2: 预先召回历史风险预警并深读根节点（关闭单步追链，由本引擎统一控制去重与预算）
  let priorWarnings = safeGetPriorWarnings(traceStore, rootUrl)
  let rootRes: ReadSourceResult
  try {
    rootRes = await readSourceFn(rootUrl, { followLinks: false, ...(signal ? { signal } : {}) })
  } catch (err) {
    return buildFailedTraceResult(sessionId, rootUrl, focusQuery, maxDepth, maxBranches, priorWarnings, err instanceof Error ? err.message : '根节点深读失败')
  }
  if (!rootRes.ok) {
    return buildFailedTraceResult(sessionId, normalizeGlobalUrl(rootRes.url || rootUrl), focusQuery, maxDepth, maxBranches, priorWarnings, rootRes.error || '未能读取根节点内容', rootRes.author)
  }

  const canonicalRootUrl = normalizeGlobalUrl(rootRes.url || rootUrl)
  if (rootRes.author || canonicalRootUrl !== rootUrl) {
    priorWarnings = mergePriorWarnings([priorWarnings, safeGetPriorWarnings(traceStore, canonicalRootUrl, rootRes.author)])
  }

  // Step 3: 构建根节点并对评论进行立场标注、排序与低信号折叠
  const rootNode = buildNodeFromRead('n0', null, 0, 'root', rootRes, focusQuery, 12)
  const nodes: TraceEvidenceNode[] = [rootNode]
  const rawOkResults: ReadSourceResult[] = [rootRes]
  const queuedUrls = new Set<string>([rootUrl.toLowerCase(), canonicalRootUrl.toLowerCase()])
  let nextNodeSeq = 1

  const enqueueUnique = (bucket: BranchTask[], rawTargetUrl: string | null | undefined, meta: Omit<BranchTask, 'url'>, outboundOnly: boolean): boolean => {
    if (!rawTargetUrl) return false
    const trimmed = rawTargetUrl.trim()
    if (outboundOnly ? !isFollowableOutboundUrl(trimmed) : !isSafePublicHttpUrl(trimmed)) return false
    const normalized = normalizeGlobalUrl(trimmed)
    const key = normalized.toLowerCase()
    if (queuedUrls.has(key)) return false
    queuedUrls.add(key)
    bucket.push({ ...meta, url: normalized })
    return true
  }

  // Step 4: 按优先级组装严格去重的分支队列（上文/引用 > 高信号评论分支 > 评论与正文外链）
  const primaryQueue: BranchTask[] = []
  const outboundQueue: BranchTask[] = []
  if (includeParent) {
    enqueueUnique(primaryQueue, rootRes.parentUrl, { parentId: rootNode.id, parentUrl: canonicalRootUrl, depth: 1, relation: 'parent', priority: 300 }, false)
    enqueueUnique(primaryQueue, rootRes.quotedUrl, { parentId: rootNode.id, parentUrl: canonicalRootUrl, depth: 1, relation: 'quote', priority: 280 }, false)
  }
  let addedCommentBranches = 0
  for (const comment of rootNode.topComments ?? []) {
    if (addedCommentBranches >= expandCommentBranches) break
    if (!comment.url) continue
    const cClass = classifyEvidenceStance(comment.text, focusQuery)
    const added = enqueueUnique(primaryQueue, comment.url, {
      parentId: rootNode.id, parentUrl: canonicalRootUrl, depth: 1, relation: 'comment_branch',
      priority: comment.stance === 'contradicts' ? 250 : 210, hintAuthor: comment.author,
      hintStance: comment.stance ?? cClass.stance, hintReason: cClass.reason
    }, false)
    if (added) addedCommentBranches += 1
  }
  if (includeCommentLinks) {
    for (const comment of rootNode.topComments ?? []) {
      const cClass = classifyEvidenceStance(comment.text, focusQuery)
      const boost = comment.stance === 'contradicts' ? 40 : comment.stance === 'supports' ? 15 : 0
      for (const link of comment.links ?? []) {
        enqueueUnique(outboundQueue, link.url, {
          parentId: rootNode.id, parentUrl: canonicalRootUrl, depth: 1, relation: 'comment_link',
          priority: 140 + boost + scoreOutboundDomain(link.url), hintAuthor: comment.author,
          hintStance: comment.stance ?? cClass.stance, hintReason: cClass.reason
        }, true)
      }
    }
    for (const link of rootRes.links) {
      enqueueUnique(outboundQueue, link.url, {
        parentId: rootNode.id, parentUrl: canonicalRootUrl, depth: 1, relation: 'post_link',
        priority: 100 + scoreOutboundDomain(link.url), hintAuthor: rootRes.author
      }, true)
    }
    outboundQueue.sort((a, b) => b.priority - a.priority)
  }

  const executeBatch = async (tasks: BranchTask[]): Promise<ExecutedBranch[]> => {
    if (tasks.length === 0 || signal?.aborted) return []
    const assigned = tasks.map((task) => ({ task, nodeId: `n${nextNodeSeq++}` }))
    return mapWithConcurrency(assigned, BRANCH_CONCURRENCY, async ({ task, nodeId }) => {
      const makeFailed = (error: string, author?: string | null, rawResult: ReadSourceResult | null = null): ExecutedBranch => ({
        task, rawResult,
        node: buildFailedNode(nodeId, task.parentId, task.depth, task.relation, task.url, error, {
          author: author ?? task.hintAuthor,
          stance: !isOfficialHelpOrDocsUrl(task.url) && task.hintStance === 'contradicts' ? 'contradicts' : 'unverified',
          stanceReason: task.hintReason
        })
      })
      if (signal?.aborted) return makeFailed('溯源任务已中止')
      try {
        const res = await readSourceFn(task.url, { followLinks: false, ...(signal ? { signal } : {}) })
        if (!res.ok) return makeFailed(res.error || '分支页面深读失败', res.author, res)
        rawOkResults.push(res)
        return { task, rawResult: res, node: buildNodeFromRead(nodeId, task.parentId, task.depth, task.relation, res, focusQuery, 6, { stance: task.hintStance, reason: task.hintReason }) }
      } catch (err) { return makeFailed(err instanceof Error ? err.message : '分支深读异常') }
    })
  }

  // Step 5: 并发度 2 分波次执行，严格控制在 maxBranches 内并在 maxDepth===2 时为评论二跳预留额度
  let remainingBudget = maxBranches
  const reserveDepth2Slot =
    maxDepth === 2 && remainingBudget >= 2 && primaryQueue.some((t) => t.relation === 'comment_branch') && primaryQueue.length >= remainingBudget
  const wave1aTasks = primaryQueue.splice(0, Math.min(primaryQueue.length, reserveDepth2Slot ? remainingBudget - 1 : remainingBudget))
  remainingBudget -= wave1aTasks.length
  const wave1aExecuted = await executeBatch(wave1aTasks)
  for (const entry of wave1aExecuted) nodes.push(entry.node)

  if (maxDepth === 2 && remainingBudget > 0 && !signal?.aborted) {
    const depth2Tasks = selectDepth2Candidates(wave1aExecuted, queuedUrls, Math.min(MAX_DEPTH2_HOPS, remainingBudget), focusQuery)
    remainingBudget -= depth2Tasks.length
    for (const entry of await executeBatch(depth2Tasks)) nodes.push(entry.node)
  }
  if (remainingBudget > 0 && !signal?.aborted) {
    const spillover = [...primaryQueue, ...outboundQueue].slice(0, remainingBudget)
    remainingBudget -= spillover.length
    for (const entry of await executeBatch(spillover)) nodes.push(entry.node)
  }

  // Step 6: 交叉核验同作者近 90 天历史发言，挂载最多 3 条高相关度历史节点
  let authorProfile: TraceSourceResult['authorProfile']
  if (includeAuthorHistory && !signal?.aborted) {
    const authorTarget = inferAuthorTarget(rootRes, canonicalRootUrl, rootUrl)
    if (authorTarget) {
      const historyQuery = focusQuery || extractAutoTopicKeyword(rootRes)
      try {
        // 仅在用户显式指定 focusQuery 时硬过滤历史帖，未指定时拉取近期全量并用自动主题词加权排序，避免漏掉博主关联发言
        const historyRes = await fetchAuthorHistoryFn(
          { platform: authorTarget.platform, author: authorTarget.author, ...(focusQuery ? { q: focusQuery } : {}), timeRange: '90d', limit: authorHistoryLimit, expandTopComments: 1 },
          { ...(deps?.db ? { db: deps.db } : {}), ...(traceStore ? { traceStore } : {}), ...(signal ? { signal } : {}) }
        )
        if (historyRes.priorTraceWarnings?.length) priorWarnings = mergePriorWarnings([priorWarnings, historyRes.priorTraceWarnings])
        if (historyRes.ok) {
          const focusTokens = extractFocusTokens(focusQuery || historyQuery)
          const nonRootItems = historyRes.items.filter((item) => {
            const key = normalizeGlobalUrl(item.url).toLowerCase()
            return Boolean(key) && !queuedUrls.has(key)
          })
          const ranked = nonRootItems.map((item) => {
            const text = `${item.title} ${item.summary} ${item.quotedText ?? ''} ${(item.expandedDetail?.comments ?? []).map((c) => c.text).join(' ')}`
            const stance = classifyEvidenceStance(text, focusQuery, item.url).stance
            const likes = (item.metrics.likes ?? 0) + (item.metrics.points ?? 0)
            const score =
              (item.matchedKeywords?.length ?? 0) * 15 + (stance === 'contradicts' ? 45 : stance === 'supports' ? 20 : 0) +
              (item.expandedDetail ? 15 : 0) + (matchesFocus(text, focusTokens) ? 18 : 0) +
              (likes > 0 ? Math.min(12, Math.round(Math.log10(likes + 1) * 4)) : 0)
            return { item, score }
          }).sort((a, b) => b.score - a.score)

          for (const { item } of ranked.slice(0, MAX_HISTORY_ATTACH)) {
            queuedUrls.add(normalizeGlobalUrl(item.url).toLowerCase())
            nodes.push(buildNodeFromHistory(`n${nextNodeSeq++}`, rootNode.id, item, focusQuery))
          }
          authorProfile = { platform: historyRes.platform, author: historyRes.author, totalScanned: historyRes.totalScanned, relevantCount: nonRootItems.length }
        }
      } catch { /* 作者历史回溯异常不影响主证据链输出 */ }
    }
  }

  // Step 7 & 8: 生成 L0 风险摘要，沉淀深读记忆库并落库证据链边
  const { summary, unexpandedContradictNote } = buildAttentionSummary(rootNode, nodes, priorWarnings, focusQuery)
  if (memoryStore) {
    for (const res of rawOkResults) try { memoryStore.upsertFromReadResult(res) } catch { /* 记忆库写入失败不阻断返回 */ }
  }

  const nodeById = new Map(nodes.map((n) => [n.id, n]))
  const edgeInputs: UpsertTraceEdgeInput[] = []
  for (const node of nodes) {
    if (node.id === rootNode.id || !node.ok) continue
    const parentUrl = (node.parentId ? nodeById.get(node.parentId)?.url : null) ?? canonicalRootUrl
    if (parentUrl.toLowerCase() === node.url.toLowerCase()) continue
    const subjectAuthor =
      node.relation === 'parent' || node.relation === 'quote'
        ? (node.author || rootNode.author)
        : (rootNode.author || node.author)
    edgeInputs.push({
      sessionId, rootUrl: canonicalRootUrl, parentUrl, childUrl: node.url, relation: node.relation, stance: node.stance,
      author: subjectAuthor, childTitle: node.title, note: node.stanceReason || node.excerpt?.slice(0, 200) || null, publishedAt: node.publishedAt
    })
  }
  if (unexpandedContradictNote) {
    edgeInputs.push({
      sessionId, rootUrl: canonicalRootUrl, parentUrl: canonicalRootUrl, childUrl: canonicalRootUrl,
      relation: 'root', stance: 'contradicts', author: rootNode.author,
      childTitle: rootNode.title, note: unexpandedContradictNote, publishedAt: rootNode.publishedAt
    })
  }

  let edges: IntelTraceEdge[] = []
  if (saveEdges && traceStore && edgeInputs.length > 0) {
    try { edges = traceStore.upsertEdges(edgeInputs) } catch { edges = toTransientEdges(edgeInputs) }
  } else edges = toTransientEdges(edgeInputs)

  return {
    ok: true, sessionId, rootUrl: canonicalRootUrl, focusQuery,
    budget: { maxDepth, maxBranches, visitedCount: nodes.length },
    summary, nodes, edges, priorWarnings, ...(authorProfile ? { authorProfile } : {})
  }
}
