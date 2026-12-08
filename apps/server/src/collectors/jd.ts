import type {
  CommentAuthorMeta,
  CommentFetchStats,
  CommentSortMode,
  EcommerceCollectMode,
  ReviewFilter
} from '@goodnews/contracts'
import { asArray, asNumber, asRecord, asString, collectorError, normalizeIpLocation } from './base.js'
import type { BrowserStageEvent } from './browser-human-gate.js'
import {
  captureJdReviewsInBrowser,
  cleanJdTitle,
  detectJdGate,
  extractJdImages,
  unwrapJdJsonp,
  type JdBrowserCaptureOptions,
  type JdBrowserCaptureResult
} from './jd-browser.js'
import type { CollectedComment, CollectedContent, CollectResult } from './types.js'
import { isDeadEcommerceUrl } from './url.js'

const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1'
const CLUB_ENDPOINT = 'https://club.jd.com/comment/productPageComments.action'
const API_M_ENDPOINT = 'https://api.m.jd.com/'
const JD_COOLDOWN_MS = 2 * 60 * 60 * 1000
const MAX_HTTP_PAGES = 5
const MIN_VALID_EPOCH_MS = 946_684_800_000 // 2000-01-01
const MAX_VALID_EPOCH_MS = 8.64e15
const PLACEHOLDER_TEXT_RE = /^(?:此用户没有填写评价|系统默认好评|默认好评|用户未填写)/

let jdCooldownUntilMs = 0

export function getJdCooldownUntil(): string | null {
  if (jdCooldownUntilMs <= Date.now()) { jdCooldownUntilMs = 0; return null }
  return new Date(jdCooldownUntilMs).toISOString()
}

export function resetJdCooldownForTest(): void { jdCooldownUntilMs = 0 }
export function recordJdRiskCooldown(): void { jdCooldownUntilMs = Date.now() + JD_COOLDOWN_MS }

export type JdFetchOptions = {
  url: string
  maxComments?: number
  includeReplies?: boolean
  mode?: EcommerceCollectMode
  sortMode?: CommentSortMode
  reviewFilter?: ReviewFilter
  maxParentPages?: number
  cookie?: string
  profileDir?: string
  interactive?: boolean
  signal: AbortSignal
  fetchFn?: typeof fetch
  browserCaptureFn?: (opts: JdBrowserCaptureOptions) => Promise<JdBrowserCaptureResult>
  onProgress?: (fetched: number) => void
  onStatus?: (event: BrowserStageEvent) => void
}

async function jitterDelay(minMs: number, maxMs: number, signal: AbortSignal): Promise<void> {
  if (process.env.NODE_ENV === 'test' || signal.aborted) return
  const wait = minMs + Math.floor(Math.random() * Math.max(1, maxMs - minMs))
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, wait)
    signal.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
  })
}

/** 提取京东商品 SKU ID：支持 item.jd.com/<sku>.html、item.m.jd.com/product/<sku>.html、npcitem.jd.hk/<sku>.html、skuId=/productId= */
export function extractJdSkuId(input: string): string | null {
  const trimmed = input.trim()
  if (!trimmed) return null
  try {
    const parsed = new URL(trimmed)
    for (const key of ['skuId', 'productId', 'sku', 'skuid']) {
      const val = parsed.searchParams.get(key)?.trim()
      if (val && /^\d{4,}$/.test(val)) return val
    }
    const m = parsed.pathname.match(/\/product\/(\d{4,})\.html?/i) ?? parsed.pathname.match(/\/(\d{4,})\.html?/i)
    if (m?.[1]) return m[1]
  } catch { /* fallback regex */ }
  for (const p of [
    /(?:item\.jd\.com|npcitem\.jd\.hk|item\.jd\.hk)\/(\d{4,})\.html?/i,
    /item\.m\.jd\.com\/product\/(\d{4,})\.html?/i,
    /(?:[?&#]|^)(?:skuId|productId|sku)=(\d{4,})/i
  ]) {
    const m = trimmed.match(p)
    if (m?.[1]) return m[1]
  }
  return null
}

const mapJdSortType = (sortMode: CommentSortMode): number => (sortMode === 'latest' ? 6 : 5)

function mapJdScore(reviewFilter: ReviewFilter): number {
  if (reviewFilter === 'negative') return 1
  if (reviewFilter === 'append') return 5
  if (reviewFilter === 'with_media') return 4
  return 0
}

function parseIntLike(value: unknown): number {
  const num = asNumber(value, Number.NaN)
  if (Number.isFinite(num)) return Math.max(0, Math.floor(num))
  if (typeof value === 'string') {
    const parsed = Number(value.trim().replace(/[,+\s]/g, ''))
    if (Number.isFinite(parsed)) return Math.max(0, Math.floor(parsed))
  }
  return 0
}

export function canonicalJdUrl(skuId: string, sourceUrl?: string): string {
  if (sourceUrl && /npcitem\.jd\.hk|item\.jd\.hk/i.test(sourceUrl)) {
    return `https://npcitem.jd.hk/${skuId}.html`
  }
  return `https://item.jd.com/${skuId}.html`
}

function parseJdDate(value: unknown): string | null {
  const fromEpoch = (rawNum: number): string | null => {
    if (!Number.isFinite(rawNum) || rawNum <= 0) return null
    const ms = rawNum < 1e12 ? rawNum * 1000 : rawNum
    if (ms < MIN_VALID_EPOCH_MS || ms > MAX_VALID_EPOCH_MS) return null
    return new Date(ms).toISOString()
  }
  if (typeof value === 'number') return fromEpoch(value)
  const text = asString(value).trim()
  if (!text) return null
  if (/^\d{10,13}$/.test(text)) return fromEpoch(Number(text))
  const normalized = text.replace(/[年/]/g, '-').replace(/月/g, '-').replace(/日/g, '').trim()
  const d = new Date(normalized)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

type JdBuyerInfo = {
  authorName: string | null
  authorUid: string | null
  authorAvatar: string | null
  ipLocation: string | null
  sku: string
  userLevel: string
  isPlus: boolean
  score: number
}

function buildSkuText(rec: Record<string, unknown>): string {
  const colorSize = [asString(rec.productColor).trim(), asString(rec.productSize).trim()]
    .filter((part, idx, arr) => Boolean(part) && arr.indexOf(part) === idx)
    .join(' ')
  if (colorSize) return colorSize
  const fallback =
    asString(rec.skuName).trim() ||
    asString(rec.wareAttribute).trim() ||
    asString(rec.productSales).trim()
  return fallback
}

function normalizeAvatarUrl(raw: unknown): string | null {
  const text = asString(raw).trim()
  if (!text) return null
  return text.startsWith('//') ? `https:${text}` : text
}

function extractJdBuyerInfo(rec: Record<string, unknown>): JdBuyerInfo {
  const authorName = (asString(rec.nickname) || asString(rec.nickName) || asString(rec.userNick)).trim() || null
  const rawUid = rec.userId ?? rec.guid ?? rec.userPin ?? rec.pin
  const authorUid = rawUid !== undefined && rawUid !== null && String(rawUid).trim() ? String(rawUid).trim() : null
  const authorAvatar = normalizeAvatarUrl(rec.userImageUrl ?? rec.userImgUrl ?? rec.userImage)
  const ipLocation = normalizeIpLocation(rec.location ?? rec.ipLocation)
  const sku = buildSkuText(rec)
  const rawLevel = rec.userLevelName ?? rec.userLevel
  const userLevel = typeof rawLevel === 'number' && Number.isFinite(rawLevel) ? String(rawLevel) : asString(rawLevel).trim()
  const isPlus = rec.plusAvailable === 201 || rec.plusAvailable === true || rec.isPlus === true
  const score = parseIntLike(rec.score)
  return { authorName, authorUid, authorAvatar, ipLocation, sku, userLevel, isPlus, score }
}

function extractJdAppendChild(
  rec: Record<string, unknown>,
  rootId: string,
  buyer: JdBuyerInfo
): CollectedComment | null {
  const after = asRecord(rec.afterUserComment)
  if (Object.keys(after).length === 0) return null
  const hAfter = asRecord(after.hAfterUserComment)
  const content = (asString(hAfter.content) || asString(after.content)).trim()
  const images = extractJdImages(hAfter.images ?? after.images ?? after.pictureInfoList)
  if ((!content || PLACEHOLDER_TEXT_RE.test(content)) && images.length === 0) return null
  const days = parseIntLike(rec.afterDays) || parseIntLike(after.afterDays) || parseIntLike(hAfter.afterDays)
  const meta: CommentAuthorMeta = {
    ...(buyer.sku ? { sku: buyer.sku } : {}),
    ...(buyer.userLevel ? { userLevel: buyer.userLevel } : {}),
    ...(buyer.isPlus ? { isPlus: true } : {}),
    isAppend: true
  }
  return {
    platformCommentId: `${rootId}:append`, parentPlatformCommentId: rootId,
    text: `[${days > 0 ? `${days}天后追评` : '买家追评'}] ${content || '（买家晒图追评）'}`,
    likeCount: parseIntLike(hAfter.usefulVoteCount ?? after.usefulVoteCount),
    replyCount: 0, publishedAt: parseJdDate(hAfter.created ?? after.created ?? after.creationTime), depth: 2,
    authorName: buyer.authorName, authorUid: buyer.authorUid,
    ...(buyer.authorAvatar ? { authorAvatar: buyer.authorAvatar } : {}),
    ipLocation: buyer.ipLocation, authorMeta: meta,
    ...(images.length > 0 ? { images } : {}),
    replies: []
  }
}

function extractJdReplyChildren(rec: Record<string, unknown>, rootId: string): CollectedComment[] {
  const raw = asArray(rec.replies).length > 0 ? asArray(rec.replies) : asArray(rec.replyList)
  const out: CollectedComment[] = []
  raw.forEach((entry, idx) => {
    const obj = asRecord(entry)
    const content = (typeof entry === 'string' ? entry : asString(obj.content) || asString(obj.text) || asString(obj.replyContent)).trim()
    if (!content) return
    const rawId = obj.id ?? obj.replyId
    const replyAuthor = (asString(obj.nickname) || asString(obj.nickName) || asString(obj.userNick)).trim() || null
    const rawReplyUid = obj.userId ?? obj.pin
    const replyUid =
      rawReplyUid !== undefined && rawReplyUid !== null && String(rawReplyUid).trim()
        ? String(rawReplyUid).trim()
        : null
    out.push({
      platformCommentId: rawId !== undefined && rawId !== null && String(rawId).trim() ? String(rawId).trim() : `${rootId}:reply-${idx}`,
      parentPlatformCommentId: rootId,
      text: `[互动回复] ${content}`,
      likeCount: parseIntLike(obj.usefulVoteCount ?? obj.likeCount),
      replyCount: 0,
      publishedAt: parseJdDate(obj.creationTime ?? obj.created ?? obj.replyTime),
      depth: 2,
      authorName: replyAuthor,
      ...(replyUid ? { authorUid: replyUid } : {}),
      replies: []
    })
  })
  return out
}

function buildSkuPrefix(sku: string): string {
  return sku ? `[规格: ${sku}] ` : ''
}

/** 解析京东评价负载（comments、hotCommentTagStatistics、productCommentSummary、追评与互动回复） */
export function parseJdCommentPayload(
  payload: unknown,
  skuId: string,
  meta?: { url?: string; title?: string; pageIndex?: number }
): { content: CollectedContent; comments: CollectedComment[]; total?: number } {
  const root = asRecord(typeof payload === 'string' ? (unwrapJdJsonp(payload) ?? {}) : payload)
  const container =
    asArray(root.comments).length > 0 || Object.keys(asRecord(root.productCommentSummary)).length > 0
      ? root
      : asRecord(root.result ?? root.data)
  const summary = asRecord(container.productCommentSummary)

  const tags: string[] = []
  const seenTags = new Set<string>()
  for (const tag of asArray(container.hotCommentTagStatistics)) {
    const obj = asRecord(tag)
    const name = asString(obj.name).trim()
    if (!name) continue
    const count = parseIntLike(obj.count)
    const label = count > 0 ? `${name}(${count})` : name
    if (!seenTags.has(label)) { seenTags.add(label); tags.push(label) }
  }

  let inferredTitle = ''
  const comments: CollectedComment[] = []
  const seen = new Set<string>()
  const pageTag = meta?.pageIndex && meta.pageIndex > 0 ? `p${meta.pageIndex}-` : ''
  asArray(container.comments).forEach((entry, idx) => {
    const rec = asRecord(entry)
    if (!inferredTitle) inferredTitle = asString(rec.referenceName).trim()
    const rawId = rec.id ?? rec.guid
    const rootId = rawId !== undefined && rawId !== null && String(rawId).trim() ? String(rawId).trim() : `${skuId}:${pageTag}c-${idx}`
    if (seen.has(rootId)) return

    const bodyText = asString(rec.content).trim()
    const images = extractJdImages(rec.images ?? rec.pictureInfoList)
    const buyer = extractJdBuyerInfo(rec)
    const appendChild = extractJdAppendChild(rec, rootId, buyer)
    const replyChildren = extractJdReplyChildren(rec, rootId)
    if (!bodyText && images.length === 0 && !appendChild && replyChildren.length === 0) return

    seen.add(rootId)
    const replies = [...(appendChild ? [appendChild] : []), ...replyChildren]
    const commentMeta: CommentAuthorMeta = {
      ...(buyer.sku ? { sku: buyer.sku } : {}),
      ...(buyer.userLevel ? { userLevel: buyer.userLevel } : {}),
      ...(buyer.isPlus ? { isPlus: true } : {}),
      ...(buyer.score > 0 ? { score: buyer.score } : {})
    }
    comments.push({
      platformCommentId: rootId, parentPlatformCommentId: null,
      text: `${buildSkuPrefix(buyer.sku)}${bodyText || '（主评为空）'}`,
      likeCount: parseIntLike(rec.usefulVoteCount), replyCount: Math.max(parseIntLike(rec.replyCount), replies.length),
      publishedAt: parseJdDate(rec.creationTime), depth: 1,
      authorName: buyer.authorName, authorUid: buyer.authorUid,
      ...(buyer.authorAvatar ? { authorAvatar: buyer.authorAvatar } : {}),
      ipLocation: buyer.ipLocation,
      ...(Object.keys(commentMeta).length > 0 ? { authorMeta: commentMeta } : {}),
      ...(images.length > 0 ? { images } : {}),
      replies
    })
  })

  const resolvedTitle = (meta?.title?.trim() || inferredTitle).trim()
  const totalCount = parseIntLike(summary.commentCount)
  return {
    content: {
      platform: 'jd',
      contentId: skuId,
      url: canonicalJdUrl(skuId, meta?.url),
      title: resolvedTitle || `京东商品 ${skuId}`,
      author: null,
      publishedAt: null,
      raw: {
        tags,
        ...(Object.keys(summary).length > 0 ? { metrics: summary } : {}),
        ...(resolvedTitle ? { desc: resolvedTitle } : {})
      }
    },
    comments,
    ...(totalCount > 0 ? { total: totalCount } : {})
  }
}

const countComments = (comments: CollectedComment[]): number =>
  comments.reduce((sum, item) => sum + 1 + item.replies.length, 0)

function buildStats(
  sortMode: CommentSortMode,
  parentPagesFetched: number,
  maxParentPages: number,
  totalRequestsUsed: number,
  requestBudget: number,
  comments: CollectedComment[]
): CommentFetchStats {
  return {
    sortMode,
    parentPagesFetched,
    maxParentPages,
    replyRootsExpanded: 0,
    maxReplyRoots: 0,
    replyRequestsFetched: 0,
    totalRequestsUsed,
    requestBudget,
    parentCommentsCount: comments.length,
    replyCommentsCount: comments.reduce((sum, item) => sum + item.replies.length, 0)
  }
}

async function decodeJdResponseText(response: Response): Promise<string> {
  const ct = response.headers.get('content-type')?.toLowerCase() ?? ''
  if (ct.includes('gbk') || ct.includes('gb2312') || ct.includes('gb18030')) {
    try { return new TextDecoder('gb18030').decode(await response.arrayBuffer()) } catch { /* fallback */ }
  }
  return response.text()
}

type JdProductMeta = {
  title?: string
  author?: string | null
  authorUid?: string | null
  brandName?: string | null
}

function parseJdHtmlMeta(html: string): JdProductMeta {
  const head = html.slice(0, 200_000)
  const rawTitle = head.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1]?.trim() ?? ''
  const title = cleanJdTitle(rawTitle)
  const shopName =
    (
      head.match(/"shopName"\s*:\s*"([^"]{1,80})"/)?.[1] ??
      head.match(/shopName\s*:\s*'([^']{1,80})'/)?.[1] ??
      ''
    ).trim() || null
  const venderId =
    (
      head.match(/"venderId"\s*:\s*"?(\d{3,})"?/)?.[1] ??
      head.match(/venderId\s*:\s*'?(\d{3,})'?/)?.[1] ??
      ''
    ).trim() || null
  const brandName =
    (head.match(/"brandName"\s*:\s*"([^"]{1,60})"/)?.[1] ?? '').trim() || null
  return {
    ...(title ? { title } : {}),
    ...(shopName ? { author: shopName } : {}),
    ...(venderId ? { authorUid: venderId } : {}),
    ...(brandName ? { brandName } : {})
  }
}

/** 优先免登录请求移动端 SSR 页 `item.m.jd.com` 提取真实商品标题、店铺名与商家 ID，再回退桌面页。 */
async function probeJdProductMeta(
  skuId: string,
  fetchFn: typeof fetch,
  signal: AbortSignal
): Promise<JdProductMeta> {
  const candidates: Array<{ url: string; ua: string }> = [
    { url: `https://item.m.jd.com/product/${skuId}.html`, ua: MOBILE_UA },
    { url: `https://item.jd.com/${skuId}.html`, ua: DESKTOP_UA }
  ]
  for (const target of candidates) {
    try {
      const res = await fetchFn(target.url, {
        method: 'GET',
        redirect: 'follow',
        headers: { 'user-agent': target.ua, accept: 'text/html,*/*;q=0.8', 'accept-language': 'zh-CN,zh;q=0.9' },
        signal
      })
      if (!res.ok) continue
      const parsed = parseJdHtmlMeta(await decodeJdResponseText(res))
      if (parsed.title || parsed.author) return parsed
    } catch {
      // 继续尝试桌面页回退
    }
  }
  return {}
}

function mergeJdContent(base: CollectedContent, incoming: CollectedContent, skuId: string): CollectedContent {
  const isPlaceholder = (t: string | null | undefined) => !t?.trim() || new RegExp(`^京东商品\\s+${skuId}$`).test(t.trim())
  const baseTitle = base.title.trim()
  const incomingTitle = incoming.title.trim()
  const isTruncatedIncoming = incomingTitle.endsWith('...') && baseTitle.length > incomingTitle.length
  const shouldUseIncomingTitle =
    !isPlaceholder(incomingTitle) && (isPlaceholder(baseTitle) || !isTruncatedIncoming)
  const nextTitle = shouldUseIncomingTitle ? incoming.title : base.title
  const baseRaw = asRecord(base.raw)
  const incRaw = asRecord(incoming.raw)
  const mergedTags = Array.from(new Set([...asArray(baseRaw.tags).map(String), ...asArray(incRaw.tags).map(String)].filter(Boolean)))
  const baseMetrics = asRecord(baseRaw.metrics)
  const incMetrics = asRecord(incRaw.metrics)
  const mergedMetrics = Object.keys(incMetrics).length > 0 ? { ...baseMetrics, ...incMetrics } : baseMetrics
  const nextDesc = asString(incRaw.desc).trim() || asString(baseRaw.desc).trim() || (!isPlaceholder(nextTitle) ? nextTitle : '')
  const brandName = asString(incRaw.brandName).trim() || asString(baseRaw.brandName).trim()
  return {
    ...base,
    title: nextTitle,
    author: incoming.author ?? base.author ?? null,
    ...((incoming.authorUid ?? base.authorUid) ? { authorUid: incoming.authorUid ?? base.authorUid } : {}),
    raw: {
      tags: mergedTags,
      ...(Object.keys(mergedMetrics).length > 0 ? { metrics: mergedMetrics } : {}),
      ...(nextDesc ? { desc: nextDesc } : {}),
      ...(brandName ? { brandName } : {})
    }
  }
}

function mergeComments(
  target: CollectedComment[],
  seen: Set<string>,
  incoming: CollectedComment[],
  maxComments: number,
  includeReplies: boolean
): number {
  let added = 0
  for (const item of incoming) {
    if (seen.has(item.platformCommentId)) continue
    if (maxComments > 0 && target.length >= maxComments) break
    seen.add(item.platformCommentId)
    target.push(includeReplies ? item : { ...item, replies: [] })
    added += 1
  }
  return added
}

type JdHttpOutcome =
  | { kind: 'ok'; payload: unknown }
  | { kind: 'blocked'; reason: string }
  | { kind: 'auth'; reason: string }
  | { kind: 'empty' }

async function fetchJdHttpPage(params: {
  skuId: string
  score: number
  sortType: number
  page: number
  cookie?: string
  fetchFn: typeof fetch
  signal: AbortSignal
}): Promise<{ outcome: JdHttpOutcome; requestsUsed: number }> {
  const headers: Record<string, string> = {
    'user-agent': DESKTOP_UA,
    referer: `https://item.jd.com/${params.skuId}.html`,
    accept: 'application/json, text/javascript, */*; q=0.01',
    'accept-language': 'zh-CN,zh;q=0.9',
    ...(params.cookie ? { cookie: params.cookie } : {})
  }
  const clubQuery = new URLSearchParams({
    productId: params.skuId, score: String(params.score), sortType: String(params.sortType),
    page: String(params.page), pageSize: '10', isShadowSku: '0', fold: '1'
  })
  const apiMQuery = new URLSearchParams({
    appid: 'item-v3', functionId: 'pc_club_productPageComments', client: 'pc', clientVersion: '1.0.0',
    t: String(Date.now()),
    body: JSON.stringify({
      productId: Number(params.skuId) || params.skuId, score: params.score, sortType: params.sortType,
      page: params.page, pageSize: 10, isShadowSku: 0, fold: 1
    })
  })

  let requestsUsed = 0
  let lastBlockedReason = ''
  let lastAuthReason = ''
  for (const url of [`${CLUB_ENDPOINT}?${clubQuery.toString()}`, `${API_M_ENDPOINT}?${apiMQuery.toString()}`]) {
    requestsUsed += 1
    const res = await params.fetchFn(url, { method: 'GET', headers, signal: params.signal })
    if (res.status === 403 || res.status === 429) {
      lastBlockedReason = `HTTP ${res.status}`
      if (params.cookie) return { outcome: { kind: 'blocked', reason: lastBlockedReason }, requestsUsed }
      continue
    }
    if (!res.ok) continue
    const text = await decodeJdResponseText(res)
    const gate = detectJdGate({ url: res.url || url, text })
    if (gate.kind === 'auth') {
      lastAuthReason = gate.reason ?? 'auth_required'
      if (params.cookie) return { outcome: { kind: 'auth', reason: lastAuthReason }, requestsUsed }
      continue
    }
    if (gate.kind === 'risk') {
      lastBlockedReason = gate.reason ?? 'risk_handler'
      if (params.cookie) return { outcome: { kind: 'blocked', reason: lastBlockedReason }, requestsUsed }
      continue
    }
    const parsed = text.trim() ? unwrapJdJsonp(text) : null
    if (parsed) return { outcome: { kind: 'ok', payload: parsed }, requestsUsed }
  }
  if (lastAuthReason) return { outcome: { kind: 'auth', reason: lastAuthReason }, requestsUsed }
  return { outcome: lastBlockedReason ? { kind: 'blocked', reason: lastBlockedReason } : { kind: 'empty' }, requestsUsed }
}

/** 采集京东商品评价：Tier 1 优先 club/api.m 轻量抓取，受限模式走隔离浏览器被动抓包。 */
export async function fetchJdProductReviews(options: JdFetchOptions): Promise<CollectResult> {
  if (options.signal.aborted) throw collectorError('CANCELLED', '任务已取消')
  if (isDeadEcommerceUrl(options.url)) throw collectorError('EMPTY_RESULT', '该京东商品链接已失效或已下架（404）')
  const cooldownUntil = getJdCooldownUntil()
  if (cooldownUntil) {
    throw collectorError('PLATFORM_BLOCKED', `京东评价处于防风控冷却期（预计解封：${cooldownUntil}），请稍后再试或使用「评价文本导入」`)
  }
  const skuId = extractJdSkuId(options.url)
  if (!skuId) throw collectorError('INVALID_ARGUMENT', '无法从京东链接识别商品 SKU ID')

  const mode: EcommerceCollectMode = options.mode ?? 'safe_probe'
  const sortMode: CommentSortMode = options.sortMode ?? 'hot'
  const reviewFilter: ReviewFilter = options.reviewFilter ?? 'all_hot'
  const includeReplies = options.includeReplies ?? true
  const maxComments = Math.max(1, Math.floor(options.maxComments ?? 60))
  const maxPages = Math.min(MAX_HTTP_PAGES, Math.max(1, Math.floor(options.maxParentPages ?? 2)))
  const fetchFn = options.fetchFn ?? fetch
  const hasCookie = Boolean(options.cookie?.trim())

  const canonicalUrl = canonicalJdUrl(skuId, options.url)

  if (mode === 'guarded_comments') {
    const captureFn = options.browserCaptureFn ?? captureJdReviewsInBrowser
    const cap =
      options.maxParentPages !== undefined
        ? Math.min(25, Math.max(1, Math.floor(options.maxParentPages), maxComments < 50_000 ? Math.ceil(maxComments / 10) + 1 : 25))
        : Math.min(25, maxComments >= 50_000 ? 25 : Math.max(2, Math.ceil(maxComments / 10) + 1))
    let res: JdBrowserCaptureResult
    try {
      res = await captureFn({
        url: canonicalUrl, skuId, maxPages: cap, maxComments, cookie: options.cookie, profileDir: options.profileDir,
        sortMode, reviewFilter, signal: options.signal, onRisk: () => recordJdRiskCooldown(),
        ...(options.interactive !== undefined ? { interactive: options.interactive } : {}),
        ...(options.onStatus ? { onStatus: options.onStatus } : {}),
        ...(options.onProgress ? { onProgress: options.onProgress } : {})
      })
    } catch (err) {
      if (err && typeof err === 'object' && 'code' in err && err.code === 'PLATFORM_BLOCKED') recordJdRiskCooldown()
      throw err
    }

    const comments: CollectedComment[] = []
    const seen = new Set<string>()
    const warnings: string[] = []
    let content: CollectedContent = {
      platform: 'jd', contentId: skuId, url: canonicalUrl, title: res.title ?? `京东商品 ${skuId}`,
      author: null, publishedAt: null, raw: { tags: [], ...(res.title ? { desc: res.title } : {}) }
    }
    res.payloads.forEach((payload, pageIndex) => {
      const parsed = parseJdCommentPayload(payload, skuId, { url: canonicalUrl, title: res.title, pageIndex })
      content = mergeJdContent(content, parsed.content, skuId)
      mergeComments(comments, seen, parsed.comments, maxComments, includeReplies)
    })
    if (comments.length === 0 && res.domComments.length > 0) {
      mergeComments(comments, seen, res.domComments, maxComments, includeReplies)
      warnings.push('jd_dom_fallback')
    }
    if (!content.author && (options.fetchFn || process.env.NODE_ENV !== 'test')) {
      const probed = await probeJdProductMeta(skuId, fetchFn, options.signal).catch(() => null)
      if (probed && (probed.title || probed.author)) {
        content = mergeJdContent(content, {
          ...content, title: probed.title ?? content.title, author: probed.author ?? null,
          ...(probed.authorUid ? { authorUid: probed.authorUid } : {})
        }, skuId)
      }
    }
    if (res.riskTriggered) {
      recordJdRiskCooldown()
      if (comments.length === 0) {
        throw collectorError('PLATFORM_BLOCKED', `京东触发风控保护（${res.riskReason || 'risk_handler'}），已进入 2 小时冷却`)
      }
      warnings.push('jd_risk_cooldown')
    }
    const totalFetched = countComments(comments)
    options.onProgress?.(totalFetched)
    if (totalFetched === 0) warnings.push('jd_comments_empty')
    if (res.defaultGoodNote) warnings.push(`jd_default_good:${res.defaultGoodNote}`)
    return {
      content, comments, totalFetched, warnings,
      fetchStats: buildStats(sortMode, res.pagesCaptured, cap, Math.max(1, res.pagesCaptured), cap, comments)
    }
  }

  const sortType = mapJdSortType(sortMode)
  const score = mapJdScore(reviewFilter)
  const comments: CollectedComment[] = []
  const seen = new Set<string>()
  const warnings: string[] = []
  let content: CollectedContent = {
    platform: 'jd', contentId: skuId, url: canonicalUrl, title: `京东商品 ${skuId}`,
    author: null, publishedAt: null, raw: { tags: [] }
  }
  let parentPagesFetched = 0
  let totalRequestsUsed = 0

  for (let page = 0; page < maxPages; page += 1) {
    if (options.signal.aborted) throw collectorError('CANCELLED', '任务已取消')
    if (comments.length >= maxComments) break

    const { outcome, requestsUsed } = await fetchJdHttpPage({
      skuId, score, sortType, page, cookie: options.cookie?.trim() || undefined, fetchFn, signal: options.signal
    })
    totalRequestsUsed += requestsUsed

    if (outcome.kind === 'blocked' || outcome.kind === 'auth' || outcome.kind === 'empty') {
      if (hasCookie && outcome.kind === 'blocked') {
        recordJdRiskCooldown()
        if (comments.length > 0) { warnings.push('jd_risk_cooldown'); break }
        throw collectorError('PLATFORM_BLOCKED', `京东评价接口触发风控（${outcome.reason}），已进入 2 小时冷却保护`)
      }
      if (comments.length === 0) {
        totalRequestsUsed += 1
        const probed = await probeJdProductMeta(skuId, fetchFn, options.signal)
        if (probed.title || probed.author) {
          content = mergeJdContent(content, {
            ...content,
            title: probed.title ?? content.title,
            author: probed.author ?? null,
            ...(probed.authorUid ? { authorUid: probed.authorUid } : {}),
            raw: {
              tags: [],
              ...(probed.title ? { desc: probed.title } : {}),
              ...(probed.brandName ? { brandName: probed.brandName } : {})
            }
          }, skuId)
        }
        warnings.push('jd_auth_or_paste_required')
      }
      break
    }

    parentPagesFetched += 1
    const parsed = parseJdCommentPayload(outcome.payload, skuId, { url: canonicalUrl, pageIndex: page })
    content = mergeJdContent(content, parsed.content, skuId)
    const added = mergeComments(comments, seen, parsed.comments, maxComments, includeReplies)
    options.onProgress?.(countComments(comments))
    if (added === 0 || comments.length >= maxComments) break
    if (page + 1 < maxPages) await jitterDelay(1_500, 2_600, options.signal)
  }

  const totalFetched = countComments(comments)
  if (totalFetched === 0 && !warnings.includes('jd_auth_or_paste_required')) warnings.push('jd_comments_empty')
  return {
    content, comments, totalFetched, warnings,
    fetchStats: buildStats(sortMode, parentPagesFetched, maxPages, totalRequestsUsed, maxPages * 2, comments)
  }
}
