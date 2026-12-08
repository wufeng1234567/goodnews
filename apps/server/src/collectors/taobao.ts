import { createHash } from 'node:crypto'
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
  captureTaobaoReviewsInBrowser,
  cleanTaobaoTitle,
  unwrapTaobaoJsonp,
  type TaobaoBrowserCaptureOptions,
  type TaobaoBrowserCaptureResult
} from './taobao-browser.js'
import type { CollectedComment, CollectedContent, CollectResult } from './types.js'
import { isDeadEcommerceUrl } from './url.js'

const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const MTOP_ENDPOINT = 'https://h5api.m.taobao.com/h5/mtop.taobao.rate.detaillist.get/6.0/'
const TAOBAO_APP_KEY = '12574478'
const TAOBAO_COOLDOWN_MS = 6 * 60 * 60 * 1000
const MAX_HTTP_PAGES = 5
const MIN_VALID_EPOCH_MS = 946_684_800_000
const MAX_VALID_EPOCH_MS = 8.64e15

const PLACEHOLDER_APPEND_RE = /^(?:此用户)?(?:未填写追评|系统默认|默认追评|用户未填写)/
const RISK_RET_RE = /RGV587|USER_VALIDATE|FAIL_SYS_ACCESS_DENIED|x5sec/i
const TOKEN_RET_RE = /FAIL_SYS_TOKEN_EMPTY|FAIL_SYS_TOKEN_EXOIRED|FAIL_SYS_TOKEN_EXPIRED|TOKEN_EMPTY|TOKEN_EXOIRED|TOKEN_EXPIRED/i

let taobaoCooldownUntilMs = 0

export function getTaobaoCooldownUntil(): string | null {
  if (taobaoCooldownUntilMs <= Date.now()) { taobaoCooldownUntilMs = 0; return null }
  return new Date(taobaoCooldownUntilMs).toISOString()
}

export function resetTaobaoCooldownForTest(): void { taobaoCooldownUntilMs = 0 }
export function recordTaobaoRiskCooldown(): void { taobaoCooldownUntilMs = Date.now() + TAOBAO_COOLDOWN_MS }

export type TaobaoFetchOptions = {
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
  browserCaptureFn?: (opts: TaobaoBrowserCaptureOptions) => Promise<TaobaoBrowserCaptureResult>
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

/** 提取淘宝/天猫商品 ID：支持 ?id=、itemId=、item_id=、a.m.taobao.com/i<id>.htm */
export function extractTaobaoItemId(input: string): string | null {
  const trimmed = input.trim()
  if (!trimmed) return null
  try {
    const parsed = new URL(trimmed)
    for (const key of ['id', 'itemId', 'item_id']) {
      const val = parsed.searchParams.get(key)?.trim()
      if (val && /^\d{5,}$/.test(val)) return val
    }
    const mobileMatch = parsed.pathname.match(/\/i(\d{5,})\.htm/i)
    if (mobileMatch?.[1]) return mobileMatch[1]
  } catch { /* fallback regex */ }
  const q = trimmed.match(/(?:[?&#]|^)(?:id|itemId|item_id)=(\d{5,})/i)
  if (q?.[1]) return q[1]
  return trimmed.match(/a\.m\.taobao\.com\/i(\d{5,})\.htm/i)?.[1] ?? null
}

/** 计算淘宝 MTOP MD5 签名：md5(`${token}&${timestampMs}&${appKey}&${dataJson}`) */
export function signTaobaoMtop(
  token: string,
  timestampMs: string,
  dataJson: string,
  appKey = TAOBAO_APP_KEY
): string {
  return createHash('md5').update(`${token}&${timestampMs}&${appKey}&${dataJson}`).digest('hex')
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

export function canonicalTaobaoUrl(itemId: string, sourceUrl?: string): string {
  if (sourceUrl && /tmall\.hk/i.test(sourceUrl)) return `https://detail.tmall.hk/hk/item.htm?id=${itemId}`
  if (sourceUrl && /tmall\.com/i.test(sourceUrl)) return `https://detail.tmall.com/item.htm?id=${itemId}`
  return `https://item.taobao.com/item.htm?id=${itemId}`
}

function parseTaobaoDate(value: unknown): string | null {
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
  const d = new Date(text.replace(/[年./]/g, '-').replace(/月/g, '-').replace(/日/g, '').trim())
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

type TaobaoBuyerInfo = {
  authorName: string | null
  authorUid: string | null
  authorAvatar: string | null
  ipLocation: string | null
  sku: string
  vipLevel: string
}

function normalizeTaobaoAvatar(raw: unknown): string | null {
  const text = asString(raw).trim()
  if (!text) return null
  return text.startsWith('//') ? `https:${text}` : text
}

function extractTaobaoBuyerInfo(rec: Record<string, unknown>, sku: string): TaobaoBuyerInfo {
  const authorName =
    (
      asString(rec.userNick) ||
      asString(rec.displayUserNick) ||
      asString(rec.nick) ||
      asString(rec.buyerNick)
    ).trim() || null
  const rawUid = rec.userId ?? rec.auctionUserId ?? rec.buyerId ?? rec.encryptedUserId
  const authorUid =
    rawUid !== undefined && rawUid !== null && String(rawUid).trim() ? String(rawUid).trim() : null
  const userInfo = asRecord(rec.userInfo)
  const authorAvatar = normalizeTaobaoAvatar(rec.headPicUrl ?? rec.headPic ?? rec.avatar ?? userInfo.headPicUrl ?? userInfo.avatar)
  const ipLocation = normalizeIpLocation(rec.ipLocation ?? rec.userAddress)
  const rawVip = rec.vipLevel ?? userInfo.vipLevel ?? rec.tamllSweetLevel ?? rec.tmallSweetLevel
  const vipLevel =
    typeof rawVip === 'number' && Number.isFinite(rawVip)
      ? String(rawVip)
      : asString(rawVip).trim()
  return { authorName, authorUid, authorAvatar, ipLocation, sku, vipLevel }
}

function extractTaobaoImages(rec: Record<string, unknown>): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const field of [rec.feedPicPathList, rec.pics, rec.images, rec.picList]) {
    for (const entry of asArray(field)) {
      let url = ''
      if (typeof entry === 'string') {
        url = entry.trim()
      } else {
        const obj = asRecord(entry)
        url = (asString(obj.url) || asString(obj.picUrl) || asString(obj.thumbnail) || asString(obj.path)).trim()
      }
      if (!url) continue
      if (url.startsWith('//')) url = `https:${url}`
      if (!/^https?:\/\//i.test(url) || seen.has(url)) continue
      seen.add(url)
      out.push(url)
      if (out.length >= 12) return out
    }
  }
  return out
}

function extractAppendChild(
  rec: Record<string, unknown>,
  rootId: string,
  buyer: TaobaoBuyerInfo
): CollectedComment | null {
  const raw = rec.appendedFeed ?? rec.appendComment
  if (!raw) return null
  let obj: Record<string, unknown> = {}
  let directText = ''
  if (typeof raw === 'string') {
    const t = raw.trim()
    if (!t) return null
    if (t.startsWith('{')) { try { obj = asRecord(JSON.parse(t)) } catch { directText = t } }
    else directText = t
  } else {
    obj = asRecord(raw)
  }

  const appendText = (
    asString(obj.appendedFeedback) || asString(obj.appendContent) ||
    asString(obj.content) || asString(obj.feedback) || asString(obj.text) || directText
  ).trim()
  const appendImages = extractTaobaoImages(obj)
  if ((!appendText || PLACEHOLDER_APPEND_RE.test(appendText)) && appendImages.length === 0) return null

  let days =
    parseIntLike(obj.intervalDay) || parseIntLike(obj.intervalDays) ||
    parseIntLike(obj.days) || parseIntLike(obj.afterDays)
  if (!days) {
    const m = (asString(obj.intervalDayText) || asString(obj.dayText)).match(/(\d+)\s*天/)
    if (m?.[1]) days = Number(m[1])
  }
  const meta: CommentAuthorMeta = {
    ...(buyer.sku ? { sku: buyer.sku } : {}),
    ...(buyer.vipLevel ? { vipLevel: buyer.vipLevel } : {}),
    isAppend: true
  }
  return {
    platformCommentId: `${rootId}:append`,
    parentPlatformCommentId: rootId,
    text: `[${days > 0 ? `${days}天后追评` : '买家追评'}] ${appendText || '（买家晒图追评）'}`,
    likeCount: parseIntLike(obj.likeCount ?? obj.useful),
    replyCount: 0,
    publishedAt: parseTaobaoDate(obj.feedbackDate ?? obj.gmtCreate ?? obj.replyDate ?? obj.date),
    depth: 2,
    authorName: buyer.authorName,
    authorUid: buyer.authorUid,
    ...(buyer.authorAvatar ? { authorAvatar: buyer.authorAvatar } : {}),
    ipLocation: buyer.ipLocation,
    authorMeta: meta,
    ...(appendImages.length > 0 ? { images: appendImages } : {}),
    replies: []
  }
}

function extractSellerReplies(
  rec: Record<string, unknown>,
  rootId: string,
  shopName: string | null
): CollectedComment[] {
  const list: Array<{ text: string; publishedAt: string | null; likeCount: number }> = []
  const seen = new Set<string>()
  const push = (entry: unknown) => {
    if (!entry) return
    if (typeof entry === 'string') {
      const text = entry.trim()
      if (text && !seen.has(text)) { seen.add(text); list.push({ text, publishedAt: null, likeCount: 0 }) }
      return
    }
    const obj = asRecord(entry)
    const text = (asString(obj.content) || asString(obj.replyContent) || asString(obj.feedback) || asString(obj.text)).trim()
    if (!text || seen.has(text)) return
    seen.add(text)
    list.push({
      text,
      publishedAt: parseTaobaoDate(obj.gmtCreate ?? obj.replyDate ?? obj.date ?? obj.createTime),
      likeCount: parseIntLike(obj.likeCount ?? obj.useful)
    })
  }
  push(rec.reply)
  push(rec.sellerReply)
  for (const sub of asArray(rec.subComments)) push(sub)
  for (const sub of asArray(rec.replyList)) push(sub)

  return list.map((item, idx) => ({
    platformCommentId: `${rootId}:reply-${idx}`,
    parentPlatformCommentId: rootId,
    text: `[商家回复] ${item.text}`,
    likeCount: item.likeCount,
    replyCount: 0,
    publishedAt: item.publishedAt,
    depth: 2,
    authorName: shopName || '商家',
    authorMeta: { isSellerReply: true },
    replies: []
  }))
}

function extractImpressTags(data: Record<string, unknown>, rateDetail: Record<string, unknown>): string[] {
  const raw = [...asArray(data.impress), ...asArray(data.rateTags), ...asArray(asRecord(rateDetail.tags).impress)]
  const out: string[] = []
  const seen = new Set<string>()
  for (const entry of raw) {
    let label = ''
    if (typeof entry === 'string') label = entry.trim()
    else {
      const obj = asRecord(entry)
      const name = (asString(obj.title) || asString(obj.word) || asString(obj.name)).trim()
      const count = parseIntLike(obj.count)
      if (name) label = count > 0 ? `${name}(${count})` : name
    }
    if (label && !seen.has(label)) { seen.add(label); out.push(label) }
  }
  return out
}

/** 解析淘宝/天猫评价负载（兼容 MTOP v6.0 data.rateList 与 JSONP v4.0 rateDetail.rateList） */
export function parseTaobaoRatePayload(
  payload: unknown,
  itemId: string,
  meta?: { url?: string; title?: string; pageIndex?: number }
): { content: CollectedContent; comments: CollectedComment[]; total?: number; hasNext?: boolean } {
  const root = asRecord(typeof payload === 'string' ? (unwrapTaobaoJsonp(payload) ?? {}) : payload)
  const data = asRecord(root.data)
  const rateDetail = asRecord(root.rateDetail)
  const v6 = asArray(data.rateList)
  const rawList = v6.length > 0 ? v6 : asArray(rateDetail.rateList)

  let inferredTitle = asString(data.auctionTitle).trim() || asString(data.itemTitle).trim() || asString(rateDetail.itemTitle).trim()
  const shopName = asString(data.shopName).trim() || asString(rateDetail.shopName).trim() || null
  const sellerUidRaw = data.sellerId ?? rateDetail.sellerId
  const sellerUid =
    sellerUidRaw !== undefined && sellerUidRaw !== null && String(sellerUidRaw).trim()
      ? String(sellerUidRaw).trim()
      : null
  const comments: CollectedComment[] = []
  const seen = new Set<string>()
  const pageTag = meta?.pageIndex && meta.pageIndex > 0 ? `p${meta.pageIndex}-` : ''

  rawList.forEach((item, idx) => {
    const rec = asRecord(item)
    if (!inferredTitle) inferredTitle = asString(rec.auctionTitle).trim() || asString(rec.itemTitle).trim()
    const rawId = rec.id ?? rec.rateId ?? rec.feedId
    const rootId = rawId !== undefined && rawId !== null && String(rawId).trim() ? String(rawId).trim() : `${itemId}:${pageTag}rate-${idx}`
    if (seen.has(rootId)) return

    const bodyText = (asString(rec.feedback) || asString(rec.rateContent) || asString(rec.content)).trim()
    const images = extractTaobaoImages(rec)
    const sku = (asString(rec.skuValueStr) || asString(rec.auctionSku) || asString(rec.skuMapText)).trim()
    const buyer = extractTaobaoBuyerInfo(rec, sku)
    const appendChild = extractAppendChild(rec, rootId, buyer)
    const replyChildren = extractSellerReplies(rec, rootId, shopName)
    if (!bodyText && images.length === 0 && !appendChild && replyChildren.length === 0) return

    seen.add(rootId)
    const replies = [...(appendChild ? [appendChild] : []), ...replyChildren]
    const interact = asRecord(rec.interactInfo)
    const likeCount = parseIntLike(interact.likeCount) || parseIntLike(rec.useful) || parseIntLike(rec.likeCount)
    const rawReplyCount = parseIntLike(interact.replyCount) || parseIntLike(rec.replyCount) || parseIntLike(rec.commentCount)
    const rootMeta: CommentAuthorMeta = {
      ...(sku ? { sku } : {}),
      ...(buyer.vipLevel ? { vipLevel: buyer.vipLevel } : {})
    }

    comments.push({
      platformCommentId: rootId,
      parentPlatformCommentId: null,
      text: `${sku ? `[规格: ${sku}] ` : ''}${bodyText || '（主评为空）'}`,
      likeCount,
      replyCount: Math.max(rawReplyCount, replies.length),
      publishedAt: parseTaobaoDate(rec.feedbackDate ?? rec.rateDate ?? rec.gmtCreate),
      depth: 1,
      authorName: buyer.authorName,
      authorUid: buyer.authorUid,
      ...(buyer.authorAvatar ? { authorAvatar: buyer.authorAvatar } : {}),
      ipLocation: buyer.ipLocation,
      ...(Object.keys(rootMeta).length > 0 ? { authorMeta: rootMeta } : {}),
      ...(images.length > 0 ? { images } : {}),
      replies
    })
  })

  const tags = extractImpressTags(data, rateDetail)
  const cleanMetaTitle = meta?.title ? cleanTaobaoTitle(meta.title) : undefined
  const resolvedTitle = (inferredTitle || cleanMetaTitle || '').trim()
  const total = parseIntLike(data.total ?? data.totalCount) || parseIntLike(asRecord(rateDetail.rateCount).total) || undefined

  let hasNext: boolean | undefined
  if (typeof data.hasNext === 'boolean') hasNext = data.hasNext
  else if (typeof data.hasMore === 'boolean') hasNext = data.hasMore
  else {
    const pag = asRecord(rateDetail.paginator)
    const p = parseIntLike(pag.page)
    const last = parseIntLike(pag.lastPage)
    if (p > 0 && last > 0) hasNext = p < last
  }

  return {
    content: {
      platform: 'taobao',
      contentId: itemId,
      url: canonicalTaobaoUrl(itemId, meta?.url),
      title: resolvedTitle || `淘宝/天猫商品 ${itemId}`,
      author: shopName,
      ...(sellerUid ? { authorUid: sellerUid } : {}),
      publishedAt: null,
      raw: { tags, ...(resolvedTitle ? { desc: resolvedTitle } : {}) }
    },
    comments,
    ...(total !== undefined ? { total } : {}),
    ...(hasNext !== undefined ? { hasNext } : {})
  }
}

function parseCookieMap(cookie: string | undefined): Map<string, string> {
  const map = new Map<string, string>()
  for (const part of (cookie ?? '').split(';')) {
    const idx = part.indexOf('=')
    if (idx <= 0) continue
    const k = part.slice(0, idx).trim()
    const v = part.slice(idx + 1).trim()
    if (k && v) map.set(k, v)
  }
  return map
}

function absorbSetCookies(headers: Headers, cookieMap: Map<string, string>): void {
  const list =
    typeof headers.getSetCookie === 'function'
      ? headers.getSetCookie()
      : headers.get('set-cookie')
        ? [headers.get('set-cookie')!]
        : []
  for (const h of list) {
    for (const m of h.matchAll(/(_m_h5_tk(?:_enc)?)=([^;,\s]+)/g)) {
      if (m[1] && m[2]) cookieMap.set(m[1], m[2])
    }
  }
}

const countComments = (comments: CollectedComment[]): number =>
  comments.reduce((sum, c) => sum + 1 + c.replies.length, 0)

function buildStats(
  sortMode: CommentSortMode, parentPagesFetched: number, maxParentPages: number,
  totalRequestsUsed: number, requestBudget: number, comments: CollectedComment[]
): CommentFetchStats {
  return {
    sortMode, parentPagesFetched, maxParentPages, replyRootsExpanded: 0, maxReplyRoots: 0,
    replyRequestsFetched: 0, totalRequestsUsed, requestBudget,
    parentCommentsCount: comments.length,
    replyCommentsCount: comments.reduce((sum, item) => sum + item.replies.length, 0)
  }
}

function makeDefaultContent(itemId: string, url: string, title?: string): CollectedContent {
  return {
    platform: 'taobao', contentId: itemId, url, title: title ?? `淘宝/天猫商品 ${itemId}`,
    author: null, publishedAt: null, raw: { tags: [], ...(title ? { desc: title } : {}) }
  }
}

async function decodeTaobaoResponseText(res: Response): Promise<string> {
  const ct = res.headers.get('content-type')?.toLowerCase() ?? ''
  if (ct.includes('gbk') || ct.includes('gb2312') || ct.includes('gb18030')) {
    try { return new TextDecoder('gb18030').decode(await res.arrayBuffer()) } catch { /* fallback */ }
  }
  return res.text()
}

async function probeTaobaoTitle(url: string, fetchFn: typeof fetch, signal: AbortSignal): Promise<string | undefined> {
  try {
    const res = await fetchFn(url, {
      method: 'GET',
      redirect: 'follow',
      headers: { 'user-agent': DESKTOP_UA, accept: 'text/html,*/*;q=0.8', 'accept-language': 'zh-CN,zh;q=0.9' },
      signal
    })
    if (!res.ok) return undefined
    const head = (await decodeTaobaoResponseText(res)).slice(0, 48_000)
    const raw =
      head.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1]?.trim() ||
      head.match(/property=["']og:title["'][^>]*content=["']([^"']+)["']/i)?.[1]?.trim() ||
      ''
    return cleanTaobaoTitle(raw)
  } catch {
    return undefined
  }
}

function mergeTaobaoContent(base: CollectedContent, incoming: CollectedContent, itemId: string): CollectedContent {
  const isPlaceholder = (t: string | null | undefined) => !t?.trim() || new RegExp(`^淘宝/天猫商品\\s+${itemId}$`).test(t.trim())
  const nextTitle = !isPlaceholder(incoming.title) ? incoming.title : base.title
  const baseRaw = asRecord(base.raw)
  const incRaw = asRecord(incoming.raw)
  const mergedTags = Array.from(new Set([...asArray(baseRaw.tags).map(String), ...asArray(incRaw.tags).map(String)].filter(Boolean)))
  const nextDesc = asString(incRaw.desc).trim() || asString(baseRaw.desc).trim() || (!isPlaceholder(nextTitle) ? nextTitle : '')
  return {
    ...base,
    title: nextTitle,
    author: incoming.author ?? base.author ?? null,
    ...((incoming.authorUid ?? base.authorUid) ? { authorUid: incoming.authorUid ?? base.authorUid } : {}),
    raw: { tags: mergedTags, ...(nextDesc ? { desc: nextDesc } : {}) }
  }
}

function mergeComments(
  target: CollectedComment[], seen: Set<string>, incoming: CollectedComment[],
  maxComments: number, includeReplies: boolean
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

/** 采集淘宝/天猫商品评价：默认无 Cookie 轻量探测；有 Cookie 走 MTOP v6.0；受限模式走隔离浏览器被动抓包。 */
export async function fetchTaobaoProductReviews(options: TaobaoFetchOptions): Promise<CollectResult> {
  if (options.signal.aborted) throw collectorError('CANCELLED', '任务已取消')
  if (isDeadEcommerceUrl(options.url)) {
    throw collectorError('EMPTY_RESULT', '该淘宝/天猫链接已失效或已下架（商品百科 404）')
  }
  const cooldownUntil = getTaobaoCooldownUntil()
  if (cooldownUntil) {
    throw collectorError('PLATFORM_BLOCKED', `淘宝评价处于防风控冷却期（预计解封：${cooldownUntil}），请稍后再试或使用「评价文本导入」`)
  }
  const itemId = extractTaobaoItemId(options.url)
  if (!itemId) throw collectorError('INVALID_ARGUMENT', '无法从淘宝/天猫链接识别商品 ID')

  const mode: EcommerceCollectMode = options.mode ?? 'safe_probe'
  const sortMode: CommentSortMode = options.sortMode ?? 'hot'
  const reviewFilter: ReviewFilter = options.reviewFilter ?? 'all_hot'
  const includeReplies = options.includeReplies ?? true
  const maxComments = Math.max(1, Math.floor(options.maxComments ?? 60))
  const maxPages = Math.min(MAX_HTTP_PAGES, Math.max(1, Math.floor(options.maxParentPages ?? 2)))
  const fetchFn = options.fetchFn ?? fetch

  const canonicalUrl = canonicalTaobaoUrl(itemId, options.url)

  if (!options.cookie?.trim() && mode !== 'guarded_comments') {
    const probed = await probeTaobaoTitle(canonicalUrl, fetchFn, options.signal)
    options.onProgress?.(0)
    return {
      content: makeDefaultContent(itemId, canonicalUrl, probed),
      comments: [],
      totalFetched: 0,
      warnings: ['taobao_auth_or_paste_required'],
      fetchStats: buildStats(sortMode, 0, 1, 1, 1, [])
    }
  }

  if (mode === 'guarded_comments') {
    const captureFn = options.browserCaptureFn ?? captureTaobaoReviewsInBrowser
    const cap =
      options.maxParentPages !== undefined
        ? Math.min(20, Math.max(1, Math.floor(options.maxParentPages), maxComments < 50_000 ? Math.ceil(maxComments / 20) + 1 : 20))
        : Math.min(20, maxComments >= 50_000 ? 20 : Math.max(2, Math.ceil(maxComments / 20) + 1))
    let res: TaobaoBrowserCaptureResult
    try {
      res = await captureFn({
        url: canonicalUrl, itemId, maxPages: cap, maxComments, cookie: options.cookie, profileDir: options.profileDir,
        sortMode, reviewFilter, signal: options.signal, onRisk: () => recordTaobaoRiskCooldown(),
        ...(options.interactive !== undefined ? { interactive: options.interactive } : {}),
        ...(options.onStatus ? { onStatus: options.onStatus } : {}),
        ...(options.onProgress ? { onProgress: options.onProgress } : {})
      })
    } catch (err) {
      if (err && typeof err === 'object' && 'code' in err && err.code === 'PLATFORM_BLOCKED') recordTaobaoRiskCooldown()
      throw err
    }

    const comments: CollectedComment[] = []
    const seen = new Set<string>()
    const cleanedBrowserTitle = res.title ? cleanTaobaoTitle(res.title) : undefined
    let content = makeDefaultContent(itemId, canonicalUrl, cleanedBrowserTitle)
    res.payloads.forEach((payload, pageIndex) => {
      const parsed = parseTaobaoRatePayload(payload, itemId, { url: canonicalUrl, title: cleanedBrowserTitle, pageIndex })
      content = mergeTaobaoContent(content, parsed.content, itemId)
      mergeComments(comments, seen, parsed.comments, maxComments, includeReplies)
    })
    if (res.riskTriggered) {
      recordTaobaoRiskCooldown()
      if (comments.length === 0) {
        throw collectorError('PLATFORM_BLOCKED', `淘宝触发风控校验（${res.riskReason || 'RGV587'}），已进入 6 小时冷却保护`)
      }
    }
    const totalFetched = countComments(comments)
    options.onProgress?.(totalFetched)
    const warnings = [
      ...(res.riskTriggered ? ['taobao_risk_cooldown'] : []),
      ...(totalFetched === 0 ? ['taobao_comments_empty'] : [])
    ]
    return {
      content, comments, totalFetched, warnings,
      fetchStats: buildStats(sortMode, res.pagesCaptured, cap, Math.max(1, res.pagesCaptured), cap, comments)
    }
  }

  const cookieMap = parseCookieMap(options.cookie)
  const comments: CollectedComment[] = []
  const seen = new Set<string>()
  const warnings: string[] = []
  let content = makeDefaultContent(itemId, canonicalUrl)
  let parentPagesFetched = 0
  let totalRequestsUsed = 0

  const requestPage = async (pageNo: number, allowRetry: boolean): Promise<Record<string, unknown>> => {
    const dataJson = JSON.stringify({
      auctionNumId: itemId, pageNo: String(pageNo), pageSize: '20',
      rateType: reviewFilter === 'negative' ? '-1' : '',
      orderType: sortMode === 'latest' ? 'feedbackdate' : '',
      filter: reviewFilter === 'append' ? 'append' : reviewFilter === 'with_media' ? 'pic' : ''
    })
    const t = String(Date.now())
    const token = (cookieMap.get('_m_h5_tk') ?? '').split('_')[0] ?? ''
    const params = new URLSearchParams({
      jsv: '2.7.2', appKey: TAOBAO_APP_KEY, t, sign: signTaobaoMtop(token, t, dataJson, TAOBAO_APP_KEY),
      api: 'mtop.taobao.rate.detaillist.get', v: '6.0', type: 'originaljson', dataType: 'json', data: dataJson
    })
    totalRequestsUsed += 1
    const res = await fetchFn(`${MTOP_ENDPOINT}?${params.toString()}`, {
      method: 'GET',
      headers: {
        'user-agent': DESKTOP_UA, referer: canonicalUrl, accept: 'application/json, text/plain, */*',
        'accept-language': 'zh-CN,zh;q=0.9',
        cookie: Array.from(cookieMap.entries()).map(([k, v]) => `${k}=${v}`).join('; ')
      },
      signal: options.signal
    })
    absorbSetCookies(res.headers, cookieMap)
    const bodyText = await res.text()
    if (RISK_RET_RE.test(bodyText) || res.status === 429) {
      throw collectorError('PLATFORM_BLOCKED', '淘宝 MTOP 接口返回风控拦截（RGV587/x5sec）')
    }
    if (!res.ok) throw collectorError('NETWORK_TIMEOUT', `淘宝 MTOP 接口返回 HTTP ${res.status}`)
    const parsedJson = unwrapTaobaoJsonp(bodyText)
    if (!parsedJson) throw collectorError('PLATFORM_BLOCKED', '淘宝 MTOP 接口返回非 JSON 响应，可能触发风控')

    const payload = asRecord(parsedJson)
    const retText = asArray(payload.ret).map(String).join(' | ')
    if (RISK_RET_RE.test(retText)) throw collectorError('PLATFORM_BLOCKED', `淘宝 MTOP 风控拦截：${retText}`)
    if (TOKEN_RET_RE.test(retText)) {
      if (allowRetry) return requestPage(pageNo, false)
      throw collectorError('AUTH_REQUIRED', `淘宝 MTOP Token 刷新后仍失效：${retText}`)
    }
    return payload
  }

  for (let pageNo = 1; pageNo <= maxPages; pageNo += 1) {
    if (options.signal.aborted) throw collectorError('CANCELLED', '任务已取消')
    if (comments.length >= maxComments) break
    let payload: Record<string, unknown>
    try {
      payload = await requestPage(pageNo, true)
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'PLATFORM_BLOCKED') {
        recordTaobaoRiskCooldown()
        if (comments.length > 0) { warnings.push('taobao_risk_cooldown'); break }
      }
      throw error
    }
    parentPagesFetched += 1
    const parsed = parseTaobaoRatePayload(payload, itemId, { url: canonicalUrl, pageIndex: pageNo - 1 })
    content = mergeTaobaoContent(content, parsed.content, itemId)
    const added = mergeComments(comments, seen, parsed.comments, maxComments, includeReplies)
    options.onProgress?.(countComments(comments))
    if (added === 0 || parsed.hasNext === false || comments.length >= maxComments) break
    if (pageNo < maxPages) await jitterDelay(2_600, 4_200, options.signal)
  }

  const totalFetched = countComments(comments)
  if (totalFetched === 0 && !warnings.includes('taobao_comments_empty')) warnings.push('taobao_comments_empty')
  return {
    content, comments, totalFetched, warnings,
    fetchStats: buildStats(sortMode, parentPagesFetched, maxPages, totalRequestsUsed, maxPages + 1, comments)
  }
}
