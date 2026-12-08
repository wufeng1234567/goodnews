import type { CommentAuthorMeta, CommentFetchStats, CommentSortMode } from '@goodnews/contracts'
import { fetch } from 'undici'
import type { CollectedComment, CollectedContent } from './types.js'
import { asArray, asRecord, asString, collectorError, normalizeIpLocation, unixToIso } from './base.js'
import { fetchDouyinCommentsViaBrowser } from './douyin-browser.js'

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const MOBILE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1'
const API = 'https://www.douyin.com'
const COMMENT_ENDPOINT = '/aweme/v1/web/comment/list/'
const REPLY_ENDPOINT = '/aweme/v1/web/comment/list/reply/'
const TTWID_REGISTER_URL = 'https://www.douyin.com/ttwid/union/register/'
const DOUYIN_COOLDOWN_MS = 15 * 60 * 1000
const SHARE_URL = /https?:\/\/(?:v\.douyin\.com|www\.douyin\.com|www\.iesdouyin\.com)\/[^\s]+/i

let douyinRiskCooldownUntilMs = 0

export function getDouyinCooldownUntil(): string | null {
  if (douyinRiskCooldownUntilMs <= Date.now()) {
    douyinRiskCooldownUntilMs = 0
    return null
  }
  return new Date(douyinRiskCooldownUntilMs).toISOString()
}

export function resetDouyinCooldownForTest(): void { douyinRiskCooldownUntilMs = 0 }
function recordDouyinRiskCooldown(): void { douyinRiskCooldownUntilMs = Date.now() + DOUYIN_COOLDOWN_MS }

async function jitterDelay(minMs: number, maxMs: number, signal: AbortSignal): Promise<void> {
  if (process.env.NODE_ENV === 'test' || signal.aborted) return
  const wait = minMs + Math.floor(Math.random() * Math.max(1, maxMs - minMs))
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, wait)
    signal.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
  })
}

export function parseDouyinUrl(input: string): string | null { return input.match(SHARE_URL)?.[0] ?? null }

export function extractAwemeId(url: string): string | null {
  const trimmed = url.trim()
  if (/^\d{6,}$/.test(trimmed)) return trimmed
  const direct = trimmed.match(/\/(?:video|note|slides|aweme\/detail)\/(\d{6,})/)
  if (direct?.[1]) return direct[1]
  // 精选页/发现页/接口链接通过查询参数携带视频 ID：?modal_id=7706972902813420838
  try {
    const parsed = new URL(trimmed)
    const qid =
      parsed.searchParams.get('modal_id') ??
      parsed.searchParams.get('aweme_id') ??
      parsed.searchParams.get('item_id')
    return qid && /^\d{6,}$/.test(qid) ? qid : null
  } catch { return null }
}

export async function resolveDouyinUrl(url: string, signal: AbortSignal): Promise<string> {
  try {
    const host = new URL(url).hostname.toLowerCase()
    const isShortOrShareHost =
      host === 'v.douyin.com' ||
      host.endsWith('.v.douyin.com') ||
      host === 'iesdouyin.com' ||
      host.endsWith('.iesdouyin.com')
    if (!isShortOrShareHost) return url
  } catch {
    return url
  }
  try {
    const res = await fetch(url, { redirect: 'follow', headers: { 'user-agent': MOBILE_UA }, signal })
    return res.url || url
  } catch { return url }
}

function cookieMap(cookie: string | undefined): Map<string, string> {
  const map = new Map<string, string>()
  for (const part of (cookie ?? '').split(';')) {
    const idx = part.indexOf('=')
    if (idx > 0) map.set(part.slice(0, idx).trim(), part.slice(idx + 1).trim())
  }
  return map
}

function mergeCookie(cookie: string | undefined, extra: string): string {
  const map = cookieMap(cookie)
  const [key, value] = extra.split('=')
  if (key && value && !map.has(key)) map.set(key, value)
  return Array.from(map.entries()).map(([k, v]) => `${k}=${v}`).join('; ')
}

function hasSession(cookie: string | undefined): boolean { return cookieMap(cookie).has('sessionid') }

export async function ensureTtwid(cookie: string | undefined, signal: AbortSignal): Promise<string> {
  const existing = cookieMap(cookie).get('ttwid')
  if (existing) return existing
  const res = await fetch(TTWID_REGISTER_URL, {
    method: 'POST',
    headers: { 'user-agent': UA, 'content-type': 'application/json' },
    body: JSON.stringify({ region: 'cn', aid: 6383, needFid: false, service: 'www.douyin.com', union: true }),
    signal
  })
  if (!res.ok) throw collectorError('NETWORK_TIMEOUT', `抖音 ttwid 注册失败：HTTP ${res.status}`)
  for (const item of res.headers.getSetCookie?.() ?? []) {
    const match = item.match(/ttwid=([^;]+)/)
    if (match?.[1]) return match[1]
  }
  throw collectorError('PLATFORM_BLOCKED', '抖音未返回 ttwid，可能被风控，请稍后重试')
}

const STATIC_BASE_PARAMS: Record<string, string> = {
  device_platform: 'webapp', aid: '6383', channel: 'channel_pc_web', pc_client_type: '1',
  version_code: '190500', version_name: '19.5.0', cookie_enabled: 'true', browser_language: 'zh-CN',
  browser_platform: 'Win32', browser_name: 'Chrome', browser_version: '131.0.0.0', browser_online: 'true',
  engine_name: 'Blink', engine_version: '131.0.0.0', os_name: 'Windows', os_version: '10',
  platform: 'PC', downlink: '10', effective_type: '4g', round_trip_time: '50', webid: ''
}

function baseParams(cookie: string | undefined): Record<string, string> {
  const map = cookieMap(cookie)
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789='
  const msToken = Array.from({ length: 120 }, () => chars[Math.floor(Math.random() * 63)]).join('')
  const fp = map.get('s_v_web_id') ?? ''
  return {
    ...STATIC_BASE_PARAMS,
    screen_width: map.get('dy_swidth') ?? '2560', screen_height: map.get('dy_sheight') ?? '1440',
    cpu_core_num: map.get('device_web_cpu_core') ?? '16', device_memory: map.get('device_web_memory_size') ?? '8',
    verifyFp: fp, fp, msToken, uifid: map.get('UIFID') ?? ''
  }
}

async function getJson(
  path: string, params: Record<string, string>, referer: string, cookie: string | undefined, signal: AbortSignal
): Promise<Record<string, unknown>> {
  const url = `${API}${path}?${new URLSearchParams(params).toString()}`
  const res = await fetch(url, {
    headers: {
      'user-agent': UA, referer, accept: 'application/json, text/plain, */*', 'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
      'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty', ...(cookie ? { cookie } : {})
    },
    signal
  })
  if (res.status === 429) { recordDouyinRiskCooldown(); throw collectorError('RATE_LIMITED', '抖音请求过于频繁，已进入 15 分钟冷却保护') }
  if (res.status === 403) { recordDouyinRiskCooldown(); throw collectorError('PLATFORM_BLOCKED', '抖音风控拦截（403），已进入 15 分钟冷却保护') }
  if (!res.ok) throw collectorError('NETWORK_TIMEOUT', `抖音接口返回 HTTP ${res.status}`)

  const text = await res.text()
  if (!text) throw collectorError('EMPTY_RESULT', '抖音评论接口返回空响应体；ttwid 可能失效或被风控')
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { throw collectorError('PLATFORM_BLOCKED', '抖音返回了非 JSON 响应，可能触发风控，请稍后重试') }
  const payload = asRecord(parsed)
  if (payload.status_code !== undefined && payload.status_code !== 0 && payload.status_code !== null) {
    throw collectorError('PLATFORM_BLOCKED', `抖音接口返回 ${String(payload.status_code)}：${asString(payload.status_msg, '未知错误')}`)
  }
  return payload
}

function parseCount(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value !== 'string') return 0
  const text = value.trim()
  if (!text) return 0
  if (text.endsWith('万')) return Math.round(Number.parseFloat(text) * 10_000)
  if (text.endsWith('亿')) return Math.round(Number.parseFloat(text) * 100_000_000)
  const parsed = Number(text)
  return Number.isFinite(parsed) ? parsed : 0
}

function extractDouyinCommentUser(comment: Record<string, unknown>): Pick<
  CollectedComment,
  'authorName' | 'authorUid' | 'authorAvatar' | 'authorUrl' | 'ipLocation' | 'authorMeta'
> {
  const user = asRecord(comment.user)
  const authorName = asString(user.nickname).trim() || null
  const uid =
    typeof user.uid === 'number' && Number.isFinite(user.uid)
      ? String(user.uid)
      : asString(user.uid).trim()
  const secUid = asString(user.sec_uid).trim()
  const uniqueId = asString(user.unique_id).trim() || asString(user.short_id).trim()
  const authorUid = uid || secUid || uniqueId || null
  const avatarUrls = asArray(asRecord(user.avatar_thumb).url_list)
  const authorAvatar = asString(avatarUrls[0]).trim() || null
  const authorUrl = secUid ? `https://www.douyin.com/user/${secUid}` : null
  const ipLocation = normalizeIpLocation(comment.ip_label)
  const labelText = asString(comment.label_text).trim()

  const meta: CommentAuthorMeta = {}
  if (secUid) meta.secUid = secUid
  if (uniqueId) meta.uniqueId = uniqueId
  if (labelText) meta.label = labelText
  if (labelText === '作者') meta.isAuthor = true

  return {
    authorName,
    authorUid,
    authorAvatar,
    authorUrl,
    ipLocation,
    ...(Object.keys(meta).length > 0 ? { authorMeta: meta } : {})
  }
}

export function parseDouyinComment(raw: unknown, parentId: string | null = null): CollectedComment {
  const comment = asRecord(raw)
  const rawId = comment.cid
  const cid = rawId === undefined || rawId === null ? '' : String(rawId)
  const inlineReplies: CollectedComment[] = []
  if (!parentId && cid && Array.isArray(comment.reply_comment)) {
    const seen = new Set<string>()
    for (const subRaw of comment.reply_comment) {
      const sub = parseDouyinComment(subRaw, cid)
      if (!sub.platformCommentId || seen.has(sub.platformCommentId)) continue
      seen.add(sub.platformCommentId)
      inlineReplies.push(sub)
    }
  }
  const images = Array.from(
    new Set(
      asArray(comment.image_list)
        .map((img) => {
          const rec = asRecord(img)
          const orig = asString(asArray(asRecord(rec.origin_url).url_list)[0]).trim()
          const med = asString(asArray(asRecord(rec.medium_url).url_list)[0]).trim()
          const thumb = asString(asArray(asRecord(rec.thumb_url).url_list)[0]).trim()
          const picked = orig || med || thumb
          return /^https?:\/\//i.test(picked) ? picked : ''
        })
        .filter(Boolean)
    )
  ).slice(0, 12)
  return {
    platformCommentId: cid,
    parentPlatformCommentId: parentId,
    text: asString(comment.text),
    likeCount: parseCount(comment.digg_count),
    replyCount: parseCount(comment.reply_comment_total),
    publishedAt: unixToIso(comment.create_time),
    depth: parentId ? 2 : 1,
    ...extractDouyinCommentUser(comment),
    ...(images.length > 0 ? { images } : {}),
    replies: inlineReplies
  }
}

export type DouyinCommentsResult = {
  comments: CollectedComment[]; totalFetched: number; warnings: string[]
  nextCursor: string | null; fetchStats: CommentFetchStats; contentMeta?: DouyinShareMeta
}

export type DouyinCommentsOptions = {
  awemeId: string; maxComments: number; includeReplies: boolean; cookie?: string; signal: AbortSignal
  cursor?: string; sortMode?: CommentSortMode; maxParentPages?: number; maxReplyRoots?: number
  maxReplyPagesPerRoot?: number; maxTotalRequests?: number; profileDir?: string
  enableBrowserFallback?: boolean; browserFallbackFn?: typeof fetchDouyinCommentsViaBrowser
  onProgress?: (fetched: number, nextCursor: string | null) => void
}

async function fetchReplies(
  awemeId: string, rootId: string, limit: number, maxPages: number, cookie: string, signal: AbortSignal
): Promise<{ replies: CollectedComment[]; requestsUsed: number }> {
  const out: CollectedComment[] = []
  const seen = new Set<string>()
  let cursor = '0'
  let requestsUsed = 0

  while (out.length < limit && requestsUsed < maxPages) {
    const params = { ...baseParams(cookie), item_id: awemeId, comment_id: rootId, cursor, count: '50', item_type: '0', a_bogus: '1' }
    requestsUsed += 1
    const payload = await getJson(REPLY_ENDPOINT, params, `https://www.douyin.com/video/${awemeId}`, cookie, signal)
    const rawComments = asArray(payload.comments)
    if (rawComments.length === 0) break
    for (const raw of rawComments) {
      if (out.length >= limit) break
      const reply = parseDouyinComment(raw, rootId)
      if (reply.platformCommentId && !seen.has(reply.platformCommentId)) { seen.add(reply.platformCommentId); out.push(reply) }
    }
    if (!payload.has_more) break
    const next = String(payload.cursor ?? '')
    if (!next || next === cursor) break
    cursor = next
    if (out.length < limit && requestsUsed < maxPages) await jitterDelay(400, 700, signal)
  }
  return { replies: out, requestsUsed }
}

function mergeReplyList(target: CollectedComment[], incoming: CollectedComment[], sortHot: boolean): void {
  const seen = new Set(target.map((r) => r.platformCommentId))
  for (const r of incoming) {
    if (!r.platformCommentId || seen.has(r.platformCommentId)) continue
    seen.add(r.platformCommentId)
    target.push(r)
  }
  if (sortHot && target.length > 1) target.sort((a, b) => b.likeCount - a.likeCount)
}

function mergeBrowserFallbackComments(
  comments: CollectedComment[], incoming: CollectedComment[], maxComments: number, sortHot: boolean
): void {
  const byId = new Map(comments.map((c) => [c.platformCommentId, c]))
  for (const item of incoming) {
    const existing = byId.get(item.platformCommentId)
    if (existing) {
      existing.likeCount = Math.max(existing.likeCount, item.likeCount)
      existing.replyCount = Math.max(existing.replyCount, item.replyCount)
      mergeReplyList(existing.replies, item.replies, sortHot)
      continue
    }
    if (comments.length >= maxComments) continue
    byId.set(item.platformCommentId, item)
    comments.push(item)
  }
  if (sortHot) {
    comments.sort((a, b) => b.likeCount + b.replyCount * 2 - (a.likeCount + a.replyCount * 2))
    for (const c of comments) if (c.replies.length > 1) c.replies.sort((a, b) => b.likeCount - a.likeCount)
  }
}

export async function fetchDouyinComments(options: DouyinCommentsOptions): Promise<DouyinCommentsResult> {
  const activeCooldown = getDouyinCooldownUntil()
  if (activeCooldown) {
    const mins = Math.max(1, Math.ceil((new Date(activeCooldown).getTime() - Date.now()) / 60_000))
    throw collectorError('RATE_LIMITED', `抖音评论接口正处于防风控冷却期（约剩 ${mins} 分钟），请稍后再试或使用评价文本导入`)
  }

  const sortMode: CommentSortMode = options.sortMode ?? 'hot'
  const parentPageCap = options.maxParentPages !== undefined
    ? Math.max(1, Math.floor(options.maxParentPages))
    : options.maxComments <= 500 ? Math.max(1, Math.min(25, Math.ceil(Math.max(1, options.maxComments) / 50))) : Math.max(1, Math.ceil(options.maxComments / 50))
  const replyRootsCap = options.includeReplies ? Math.max(0, Math.min(30, Math.floor(options.maxReplyRoots ?? 5))) : 0
  const replyPagesPerRootCap = Math.max(1, Math.min(5, Math.floor(options.maxReplyPagesPerRoot ?? 1)))
  const hasExplicitRequestBudget = options.maxTotalRequests !== undefined
  const requestBudget = hasExplicitRequestBudget
    ? Math.max(1, Math.floor(options.maxTotalRequests!))
    : parentPageCap + (options.includeReplies ? replyRootsCap * replyPagesPerRootCap : 0)

  const ttwid = await ensureTtwid(options.cookie, options.signal)
  const cookie = mergeCookie(options.cookie, `ttwid=${ttwid}`)
  const withSession = hasSession(options.cookie)
  const canBrowserFallback = Boolean(
    !withSession && (options.browserFallbackFn || (process.env.NODE_ENV !== 'test' && options.enableBrowserFallback))
  )

  const comments: CollectedComment[] = []
  const warnings: string[] = withSession ? [] : ['douyin_guest_mode']
  const seen = new Set<string>()
  let cursor = options.cursor ?? '0'
  let nextCursorOut: string | null = null
  let parentPagesFetched = 0
  let replyRootsExpanded = 0
  let replyRequestsFetched = 0
  let totalRequestsUsed = 0
  let rateLimited = false
  let hasMorePages = false
  let httpBlockedError: unknown = null

  while (comments.length < options.maxComments && parentPagesFetched < parentPageCap && totalRequestsUsed < requestBudget) {
    let payload: Record<string, unknown>
    try {
      const params = { ...baseParams(cookie), aweme_id: options.awemeId, cursor, count: '50', item_type: '0', a_bogus: '1' }
      totalRequestsUsed += 1
      payload = await getJson(COMMENT_ENDPOINT, params, `https://www.douyin.com/video/${options.awemeId}`, cookie, options.signal)
    } catch (err) {
      if (comments.length > 0 && err && typeof err === 'object' && 'code' in err) {
        rateLimited = true
        if (!warnings.includes('douyin_rate_limited')) warnings.push('douyin_rate_limited')
        nextCursorOut = cursor
        break
      }
      if (canBrowserFallback && comments.length === 0 && !getDouyinCooldownUntil()) { httpBlockedError = err; break }
      throw err
    }

    parentPagesFetched += 1
    const rawComments = asArray(payload.comments)
    if (rawComments.length === 0) {
      if (parseCount(payload.total) > 0) {
        const blockedErr = collectorError('PLATFORM_BLOCKED', '抖音返回 0 条评论但平台声明有评论，已触发冷却保护')
        if (canBrowserFallback && comments.length === 0) { httpBlockedError = blockedErr; break }
        recordDouyinRiskCooldown()
        if (comments.length > 0) {
          rateLimited = true
          if (!warnings.includes('douyin_rate_limited')) warnings.push('douyin_rate_limited')
          nextCursorOut = cursor
          break
        }
        throw blockedErr
      }
      nextCursorOut = null
      break
    }

    let pageFullyConsumed = true
    for (const raw of rawComments) {
      if (comments.length >= options.maxComments) { pageFullyConsumed = false; break }
      const comment = parseDouyinComment(raw)
      if (!comment.platformCommentId || seen.has(comment.platformCommentId)) continue
      if (!options.includeReplies) comment.replies = []
      seen.add(comment.platformCommentId)
      comments.push(comment)
    }

    options.onProgress?.(comments.length, String(payload.cursor ?? '') || null)
    if (!pageFullyConsumed) { nextCursorOut = cursor; hasMorePages = true; break }
    const next = String(payload.cursor ?? '')
    if (!payload.has_more || !next || next === cursor) { nextCursorOut = null; hasMorePages = false; break }
    cursor = next; nextCursorOut = next; hasMorePages = true
    if (comments.length < options.maxComments && parentPagesFetched < parentPageCap && totalRequestsUsed < requestBudget) {
      await jitterDelay(550, 950, options.signal)
    }
  }

  if (
    hasMorePages && !rateLimited && comments.length < options.maxComments &&
    parentPagesFetched < parentPageCap && totalRequestsUsed >= requestBudget &&
    hasExplicitRequestBudget && !warnings.includes('request_budget_reached')
  ) {
    warnings.push('request_budget_reached')
  }

  if (sortMode !== 'latest') comments.sort((a, b) => b.likeCount + b.replyCount * 2 - (a.likeCount + a.replyCount * 2))

  let browserContentMeta: DouyinShareMeta | undefined
  const withReplies = comments.filter((c) => c.replyCount > 0)
  const httpHasReplies = comments.some((c) => c.replies.length > 0)
  const needReplyRoots = options.includeReplies && replyRootsCap > 0 && withReplies.length > 0 && !httpHasReplies
  const needBrowserFallback =
    !rateLimited &&
    canBrowserFallback &&
    (Boolean(httpBlockedError) || comments.length === 0 || needReplyRoots)

  if (needBrowserFallback) {
    try {
      const fallbackFn = options.browserFallbackFn ?? fetchDouyinCommentsViaBrowser
      const effectiveReplyRoots = options.includeReplies ? replyRootsCap : 0
      const browserRes = await fallbackFn({
        awemeId: options.awemeId, maxComments: options.maxComments, includeReplies: options.includeReplies,
        signal: options.signal, sortMode, maxReplyRoots: effectiveReplyRoots, maxReplyPagesPerRoot: replyPagesPerRootCap,
        ...(options.cookie ? { cookie: options.cookie } : {}),
        ...(options.cookie && options.profileDir ? { profileDir: options.profileDir } : {}),
        onRiskTriggered: () => recordDouyinRiskCooldown()
      })
      mergeBrowserFallbackComments(comments, browserRes.comments, options.maxComments, sortMode !== 'latest')
      replyRootsExpanded += browserRes.replyRootsExpanded
      replyRequestsFetched += browserRes.replyRequestsFetched
      totalRequestsUsed += browserRes.requestsUsed
      if (browserRes.contentMeta) browserContentMeta = browserRes.contentMeta
      if (!warnings.includes('douyin_browser_assisted')) warnings.push('douyin_browser_assisted')
      for (const w of browserRes.warnings) if (!warnings.includes(w)) warnings.push(w)
    } catch (err) {
      const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : ''
      if (code === 'PLATFORM_BLOCKED' || code === 'RATE_LIMITED') { recordDouyinRiskCooldown(); throw err }
      if (code === 'CANCELLED') throw err
      if (comments.length > 0) {
        if (options.includeReplies && withReplies.length > 0 && !warnings.includes('douyin_replies_need_login')) {
          warnings.push('douyin_replies_need_login')
        }
      } else if (httpBlockedError) { recordDouyinRiskCooldown(); throw httpBlockedError }
      else throw err
    }
  } else if (options.includeReplies && !rateLimited && replyRootsCap > 0 && withReplies.length > 0) {
    if (!withSession) {
      if (!warnings.includes('douyin_replies_need_login')) warnings.push('douyin_replies_need_login')
    } else {
      for (const comment of withReplies.slice(0, replyRootsCap)) {
        if (options.signal.aborted || rateLimited || getDouyinCooldownUntil()) break
        const remainingRequests = requestBudget - totalRequestsUsed
        if (remainingRequests <= 0) {
          if (hasExplicitRequestBudget && !warnings.includes('request_budget_reached')) warnings.push('request_budget_reached')
          break
        }
        const maxPagesForRoot = Math.min(replyPagesPerRootCap, remainingRequests)
        try {
          const res = await fetchReplies(options.awemeId, comment.platformCommentId, maxPagesForRoot * 50, maxPagesForRoot, cookie, options.signal)
          totalRequestsUsed += res.requestsUsed; replyRequestsFetched += res.requestsUsed
          if (res.requestsUsed > 0) replyRootsExpanded += 1
          mergeReplyList(comment.replies, res.replies, sortMode !== 'latest')
        } catch (err) {
          totalRequestsUsed += 1
          const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : ''
          if (code === 'CANCELLED') throw err
          if (code === 'RATE_LIMITED' || code === 'PLATFORM_BLOCKED' || getDouyinCooldownUntil()) {
            rateLimited = true
            if (!warnings.includes('douyin_rate_limited')) warnings.push('douyin_rate_limited')
            break
          }
          if (!warnings.includes('douyin_replies_failed')) warnings.push('douyin_replies_failed')
        }
      }
    }
  }

  const replyCommentsCount = comments.reduce((sum, item) => sum + item.replies.length, 0)
  return {
    comments, totalFetched: comments.length + replyCommentsCount, warnings, nextCursor: nextCursorOut,
    fetchStats: {
      sortMode, parentPagesFetched, maxParentPages: parentPageCap, replyRootsExpanded,
      maxReplyRoots: replyRootsCap, replyRequestsFetched, totalRequestsUsed, requestBudget,
      parentCommentsCount: comments.length, replyCommentsCount
    },
    ...(browserContentMeta ? { contentMeta: browserContentMeta } : {})
  }
}

export type DouyinShareMeta = {
  title: string; author: string | null; authorUid?: string | null; authorSecUid?: string | null
  publishedAt: string | null
  stats?: { likes?: number; comments?: number; collects?: number; shares?: number }; coverUrl?: string | null
}

const GENERIC_DOUYIN_TITLE_RE = /^(?:在?抖音.*记录美好生活|抖音|验证码|安全验证)/i

export function findAwemeMeta(value: unknown, awemeId: string, depth = 0): DouyinShareMeta | null {
  if (!value || typeof value !== 'object' || depth > 12) return null
  if (Array.isArray(value)) {
    for (const child of value) { const found = findAwemeMeta(child, awemeId, depth + 1); if (found) return found }
    return null
  }
  const rec = value as Record<string, unknown>
  const desc =
    (typeof rec.desc === 'string' ? rec.desc.trim() : '') ||
    (typeof rec.preview_title === 'string' ? rec.preview_title.trim() : '') ||
    (typeof rec.item_title === 'string' ? rec.item_title.trim() : '')
  const rawItemId = rec.aweme_id ?? rec.awemeId
  const itemAwemeId =
    typeof rawItemId === 'number' && Number.isFinite(rawItemId)
      ? String(rawItemId)
      : asString(rawItemId).trim()
  const authorRec = asRecord(rec.author)
  const nickname = asString(authorRec.nickname).trim() || null
  const authorSecUid = asString(authorRec.sec_uid).trim() || null
  const authorUid =
    asString(authorRec.uid).trim() ||
    asString(authorRec.unique_id).trim() ||
    asString(authorRec.short_id).trim() ||
    authorSecUid ||
    null
  const s = asRecord(rec.statistics)
  const hasStats = s.digg_count !== undefined || s.comment_count !== undefined || s.collect_count !== undefined || s.share_count !== undefined

  const title = desc || (itemAwemeId === awemeId && nickname ? `${nickname} 的抖音作品` : '')
  const idMatches = itemAwemeId ? itemAwemeId === awemeId : Boolean(nickname || hasStats)
  if (title && idMatches) {
    const coverList = asArray(asRecord(asRecord(rec.video).cover).url_list)
    const imgCoverList = asArray(asRecord(asArray(rec.images)[0]).url_list)
    const coverUrl = asString(coverList[0]) || asString(imgCoverList[0]) || null
    return {
      title,
      author: nickname,
      ...(authorUid ? { authorUid } : {}),
      ...(authorSecUid ? { authorSecUid } : {}),
      publishedAt: unixToIso(rec.create_time),
      ...(hasStats ? {
        stats: {
          ...(s.digg_count !== undefined ? { likes: parseCount(s.digg_count) } : {}),
          ...(s.comment_count !== undefined ? { comments: parseCount(s.comment_count) } : {}),
          ...(s.collect_count !== undefined ? { collects: parseCount(s.collect_count) } : {}),
          ...(s.share_count !== undefined ? { shares: parseCount(s.share_count) } : {})
        }
      } : {}),
      ...(coverUrl ? { coverUrl } : {})
    }
  }
  for (const child of Object.values(rec)) { const found = findAwemeMeta(child, awemeId, depth + 1); if (found) return found }
  return null
}

/**
 * 解析抖音移动端分享页 `window._ROUTER_DATA` 注入结构，免登录提取完整标题、作者、时间与互动统计。
 */
export function parseDouyinRouterDataHtml(html: string, awemeId: string): DouyinShareMeta | null {
  const marker = html.match(/window\._ROUTER_DATA\s*=\s*/i)
  if (!marker || marker.index === undefined) return null
  const tail = html.slice(marker.index + marker[0].length)
  const endIdx = tail.search(/<\/script>/i)
  const rawJson = (endIdx >= 0 ? tail.slice(0, endIdx) : tail).trim().replace(/;+\s*$/, '')
  if (!rawJson) return null
  try { return findAwemeMeta(JSON.parse(rawJson) as unknown, awemeId) } catch { return null }
}

async function fetchIesdouyinSharePage(
  path: string,
  awemeId: string,
  ttwid: string,
  signal: AbortSignal
): Promise<DouyinShareMeta | null> {
  try {
    // 分享页仅携带匿名访客 ttwid，绝不发送用户登录 sessionid
    const mobileRes = await fetch(`https://www.iesdouyin.com${path}`, {
      headers: {
        'user-agent': MOBILE_UA,
        accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
        'accept-language': 'zh-CN,zh;q=0.9',
        ...(ttwid ? { cookie: `ttwid=${ttwid}` } : {})
      },
      signal
    })
    return mobileRes.ok ? parseDouyinRouterDataHtml(await mobileRes.text(), awemeId) : null
  } catch {
    return null
  }
}

/**
 * 优先使用匿名访客 `ttwid` 请求移动端分享页 `_ROUTER_DATA` 提取完整详情（零账号风险），失败时回退 Web `RENDER_DATA` / `<title>`。
 */
export async function fetchDouyinShareMeta(awemeId: string, signal: AbortSignal, cookie?: string): Promise<DouyinShareMeta | null> {
  const existingTtwid = cookieMap(cookie).get('ttwid') ?? ''
  let guestTtwid = existingTtwid || (await ensureTtwid(undefined, signal).catch(() => ''))

  const first = await fetchIesdouyinSharePage(`/share/video/${awemeId}/`, awemeId, guestTtwid, signal)
  if (first) return first

  // 若复用了旧 ttwid 未下发 videoInfoRes，强制注册新匿名 ttwid 再重试一次
  if (existingTtwid) {
    const freshTtwid = await ensureTtwid(undefined, signal).catch(() => '')
    if (freshTtwid && freshTtwid !== existingTtwid) {
      guestTtwid = freshTtwid
      const retried = await fetchIesdouyinSharePage(`/share/video/${awemeId}/`, awemeId, guestTtwid, signal)
      if (retried) return retried
    }
  }

  // 图文作品兜底分享页
  const slides = await fetchIesdouyinSharePage(`/share/slides/${awemeId}/`, awemeId, guestTtwid, signal)
  if (slides) return slides

  // 第二优先级：桌面分享页 RENDER_DATA / <title> 兜底（同样只发送匿名 ttwid，绝不携带用户登录 Cookie）
  try {
    const res = await fetch(`https://www.douyin.com/video/${awemeId}`, {
      headers: { 'user-agent': UA, accept: 'text/html', ...(guestTtwid ? { cookie: `ttwid=${guestTtwid}` } : {}) }, signal
    })
    if (!res.ok) return null
    const html = await res.text()
    const renderData = html.match(/id="RENDER_DATA"[^>]*>([^<]+)</i)?.[1]
    if (renderData) {
      try { const found = findAwemeMeta(JSON.parse(decodeURIComponent(renderData)) as unknown, awemeId); if (found) return found } catch { /* 继续尝试 title */ }
    }
    const rawTitle = html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1]?.trim()
    if (!rawTitle) return null
    const title = rawTitle.replace(/\s*[-–—]\s*抖音.*$/i, '').trim()
    return title && !GENERIC_DOUYIN_TITLE_RE.test(title) ? { title, author: null, publishedAt: null } : null
  } catch { return null }
}

export async function fetchDouyinShareTitle(awemeId: string, signal: AbortSignal, cookie?: string): Promise<{ title: string; author: string | null } | null> {
  const meta = await fetchDouyinShareMeta(awemeId, signal, cookie)
  return meta ? { title: meta.title, author: meta.author } : null
}

export async function fetchDouyinContent(cookie?: string): Promise<CollectedContent> {
  const detail = hasSession(cookie)
    ? '抖音详情需要浏览器登录态中的 secsdk localStorage 密钥，Cookie 导入不包含该密钥；当前仅支持免登录详情元数据与评论采集'
    : '抖音详情需要登录态（含 secsdk 密钥）；当前仅支持免登录移动分享页元数据与一级评论采集'
  throw collectorError('AUTH_REQUIRED', detail)
}
