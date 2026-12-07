import type { CommentFetchStats, CommentSortMode } from '@goodnews/contracts'
import { fetch } from 'undici'
import type { CollectedComment, CollectedContent } from './types.js'
import { asArray, asRecord, asString, collectorError, unixToIso } from './base.js'

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1'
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

export function resetDouyinCooldownForTest(): void {
  douyinRiskCooldownUntilMs = 0
}

function recordDouyinRiskCooldown(): void {
  douyinRiskCooldownUntilMs = Date.now() + DOUYIN_COOLDOWN_MS
}

async function jitterDelay(minMs: number, maxMs: number, signal: AbortSignal): Promise<void> {
  if (process.env.NODE_ENV === 'test' || signal.aborted) return
  const wait = minMs + Math.floor(Math.random() * Math.max(1, maxMs - minMs))
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, wait)
    signal.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
  })
}

export function parseDouyinUrl(input: string): string | null {
  const match = input.match(SHARE_URL)
  return match?.[0] ?? null
}

export function extractAwemeId(url: string): string | null {
  const direct = url.match(/\/(?:video|note)\/(\d{6,})/)
  if (direct?.[1]) return direct[1]

  // 精选页/发现页通过查询参数携带视频 ID：?modal_id=7706972902813420838
  try {
    const modal = new URL(url).searchParams.get('modal_id')
    if (modal && /^\d{6,}$/.test(modal)) return modal
  } catch {
    return null
  }
  return null
}

export async function resolveDouyinUrl(url: string, signal: AbortSignal): Promise<string> {
  if (!/(?:v\.douyin\.com|iesdouyin\.com)/i.test(url)) return url
  try {
    const response = await fetch(url, {
      redirect: 'follow',
      headers: { 'user-agent': MOBILE_UA },
      signal
    })
    return response.url || url
  } catch {
    return url
  }
}

function cookieMap(cookie: string | undefined): Map<string, string> {
  const map = new Map<string, string>()
  for (const part of (cookie ?? '').split(';')) {
    const index = part.indexOf('=')
    if (index <= 0) continue
    map.set(part.slice(0, index).trim(), part.slice(index + 1).trim())
  }
  return map
}

function mergeCookie(cookie: string | undefined, extra: string): string {
  const map = cookieMap(cookie)
  const [key, value] = extra.split('=')
  if (key && value && !map.has(key)) map.set(key, value)
  return Array.from(map.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ')
}

function hasSession(cookie: string | undefined): boolean {
  return cookieMap(cookie).has('sessionid')
}

export async function ensureTtwid(
  cookie: string | undefined,
  signal: AbortSignal
): Promise<string> {
  const existing = cookieMap(cookie).get('ttwid')
  if (existing) return existing

  const response = await fetch(TTWID_REGISTER_URL, {
    method: 'POST',
    headers: { 'user-agent': UA, 'content-type': 'application/json' },
    body: JSON.stringify({
      region: 'cn',
      aid: 6383,
      needFid: false,
      service: 'www.douyin.com',
      union: true
    }),
    signal
  })

  if (!response.ok) {
    throw collectorError('NETWORK_TIMEOUT', `抖音 ttwid 注册失败：HTTP ${response.status}`)
  }

  const cookies = response.headers.getSetCookie?.() ?? []
  for (const item of cookies) {
    const match = item.match(/ttwid=([^;]+)/)
    if (match?.[1]) return match[1]
  }

  throw collectorError('PLATFORM_BLOCKED', '抖音未返回 ttwid，可能被风控，请稍后重试')
}

const STATIC_BASE_PARAMS: Record<string, string> = {
  device_platform: 'webapp', aid: '6383', channel: 'channel_pc_web', pc_client_type: '1',
  version_code: '190500', version_name: '19.5.0', cookie_enabled: 'true',
  browser_language: 'zh-CN', browser_platform: 'Win32', browser_name: 'Chrome',
  browser_version: '131.0.0.0', browser_online: 'true', engine_name: 'Blink',
  engine_version: '131.0.0.0', os_name: 'Windows', os_version: '10', platform: 'PC',
  downlink: '10', effective_type: '4g', round_trip_time: '50', webid: ''
}

function baseParams(cookie: string | undefined): Record<string, string> {
  const map = cookieMap(cookie)
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789='
  const msToken = Array.from({ length: 120 }, () => chars[Math.floor(Math.random() * 63)]).join('')
  const fp = map.get('s_v_web_id') ?? ''
  return {
    ...STATIC_BASE_PARAMS,
    screen_width: map.get('dy_swidth') ?? '2560',
    screen_height: map.get('dy_sheight') ?? '1440',
    cpu_core_num: map.get('device_web_cpu_core') ?? '16',
    device_memory: map.get('device_web_memory_size') ?? '8',
    verifyFp: fp,
    fp,
    msToken,
    uifid: map.get('UIFID') ?? ''
  }
}

async function getJson(
  path: string,
  params: Record<string, string>,
  referer: string,
  cookie: string | undefined,
  signal: AbortSignal
): Promise<Record<string, unknown>> {
  const url = `${API}${path}?${new URLSearchParams(params).toString()}`
  const headers: Record<string, string> = {
    'user-agent': UA,
    referer,
    accept: 'application/json, text/plain, */*',
    'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
    'sec-fetch-site': 'same-origin',
    'sec-fetch-mode': 'cors',
    'sec-fetch-dest': 'empty'
  }
  if (cookie) headers.cookie = cookie

  const response = await fetch(url, { headers, signal })
  if (response.status === 429) {
    recordDouyinRiskCooldown()
    throw collectorError('RATE_LIMITED', '抖音请求过于频繁，已进入 15 分钟冷却保护')
  }
  if (response.status === 403) {
    recordDouyinRiskCooldown()
    throw collectorError('PLATFORM_BLOCKED', '抖音风控拦截（403），已进入 15 分钟冷却保护')
  }
  if (!response.ok) {
    throw collectorError('NETWORK_TIMEOUT', `抖音接口返回 HTTP ${response.status}`)
  }

  const text = await response.text()
  if (!text) {
    throw collectorError('EMPTY_RESULT', '抖音评论接口返回空响应体；ttwid 可能失效或被风控')
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw collectorError('PLATFORM_BLOCKED', '抖音返回了非 JSON 响应，可能触发风控，请稍后重试')
  }
  const payload = asRecord(parsed)
  const statusCode = payload.status_code
  if (statusCode !== undefined && statusCode !== 0 && statusCode !== null) {
    throw collectorError(
      'PLATFORM_BLOCKED',
      `抖音接口返回 ${String(statusCode)}：${asString(payload.status_msg, '未知错误')}`
    )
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

export function parseDouyinComment(raw: unknown, parentId: string | null = null): CollectedComment {
  const comment = asRecord(raw)
  const rawId = comment.cid
  return {
    platformCommentId: rawId === undefined || rawId === null ? '' : String(rawId),
    parentPlatformCommentId: parentId,
    text: asString(comment.text),
    likeCount: parseCount(comment.digg_count),
    replyCount: parseCount(comment.reply_comment_total),
    publishedAt: unixToIso(comment.create_time),
    depth: parentId ? 2 : 1,
    replies: []
  }
}

export type DouyinCommentsResult = {
  comments: CollectedComment[]
  totalFetched: number
  warnings: string[]
  nextCursor: string | null
  fetchStats: CommentFetchStats
}

export type DouyinCommentsOptions = {
  awemeId: string
  maxComments: number
  includeReplies: boolean
  cookie?: string
  signal: AbortSignal
  cursor?: string
  sortMode?: CommentSortMode
  maxParentPages?: number
  maxReplyRoots?: number
  maxReplyPagesPerRoot?: number
  maxTotalRequests?: number
  onProgress?: (fetched: number, nextCursor: string | null) => void
}

async function fetchReplies(
  awemeId: string,
  rootId: string,
  limit: number,
  maxPages: number,
  cookie: string,
  signal: AbortSignal
): Promise<{ replies: CollectedComment[]; requestsUsed: number }> {
  const out: CollectedComment[] = []
  const seen = new Set<string>()
  let cursor = '0'
  let requestsUsed = 0

  while (out.length < limit && requestsUsed < maxPages) {
    const params = {
      ...baseParams(cookie),
      item_id: awemeId,
      comment_id: rootId,
      cursor,
      count: '50',
      item_type: '0',
      a_bogus: '1'
    }
    requestsUsed += 1
    const payload = await getJson(
      REPLY_ENDPOINT,
      params,
      `https://www.douyin.com/video/${awemeId}`,
      cookie,
      signal
    )
    const rawComments = asArray(payload.comments)
    if (rawComments.length === 0) break

    for (const raw of rawComments) {
      if (out.length >= limit) break
      const reply = parseDouyinComment(raw, rootId)
      if (reply.platformCommentId && !seen.has(reply.platformCommentId)) {
        seen.add(reply.platformCommentId)
        out.push(reply)
      }
    }

    if (!payload.has_more) break
    const next = String(payload.cursor ?? '')
    if (!next || next === cursor) break
    cursor = next
    if (out.length < limit && requestsUsed < maxPages) {
      await jitterDelay(400, 700, signal)
    }
  }

  return { replies: out, requestsUsed }
}

export async function fetchDouyinComments(
  options: DouyinCommentsOptions
): Promise<DouyinCommentsResult> {
  const activeCooldown = getDouyinCooldownUntil()
  if (activeCooldown) {
    const mins = Math.max(1, Math.ceil((new Date(activeCooldown).getTime() - Date.now()) / 60_000))
    throw collectorError(
      'RATE_LIMITED',
      `抖音评论接口正处于防风控冷却期（约剩 ${mins} 分钟），请稍后再试或使用评价文本导入`
    )
  }

  const sortMode: CommentSortMode = options.sortMode ?? 'hot'
  const parentPageCap =
    options.maxParentPages !== undefined
      ? Math.max(1, Math.floor(options.maxParentPages))
      : options.maxComments <= 500
        ? Math.max(1, Math.min(25, Math.ceil(Math.max(1, options.maxComments) / 50)))
        : Math.max(1, Math.ceil(options.maxComments / 50))
  const replyRootsCap = options.includeReplies
    ? Math.max(0, Math.min(30, Math.floor(options.maxReplyRoots ?? 5)))
    : 0
  const replyPagesPerRootCap = Math.max(1, Math.min(5, Math.floor(options.maxReplyPagesPerRoot ?? 1)))
  const hasExplicitRequestBudget = options.maxTotalRequests !== undefined
  const requestBudget = hasExplicitRequestBudget
    ? Math.max(1, Math.floor(options.maxTotalRequests!))
    : parentPageCap + (options.includeReplies ? replyRootsCap * replyPagesPerRootCap : 0)

  const ttwid = await ensureTtwid(options.cookie, options.signal)
  const cookie = mergeCookie(options.cookie, `ttwid=${ttwid}`)
  const withSession = hasSession(options.cookie)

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

  const buildResult = (nextCursor: string | null): DouyinCommentsResult => {
    const replyCommentsCount = comments.reduce((sum, item) => sum + item.replies.length, 0)
    const totalFetched = comments.length + replyCommentsCount
    return {
      comments,
      totalFetched,
      warnings,
      nextCursor,
      fetchStats: {
        sortMode,
        parentPagesFetched,
        maxParentPages: parentPageCap,
        replyRootsExpanded,
        maxReplyRoots: replyRootsCap,
        replyRequestsFetched,
        totalRequestsUsed,
        requestBudget,
        parentCommentsCount: comments.length,
        replyCommentsCount
      }
    }
  }

  while (
    comments.length < options.maxComments &&
    parentPagesFetched < parentPageCap &&
    totalRequestsUsed < requestBudget
  ) {
    let payload: Record<string, unknown>
    try {
      const params = {
        ...baseParams(cookie),
        aweme_id: options.awemeId,
        cursor,
        count: '50',
        item_type: '0',
        a_bogus: '1'
      }
      totalRequestsUsed += 1
      payload = await getJson(
        COMMENT_ENDPOINT,
        params,
        `https://www.douyin.com/video/${options.awemeId}`,
        cookie,
        options.signal
      )
    } catch (err) {
      if (comments.length > 0 && err && typeof err === 'object' && 'code' in err) {
        rateLimited = true
        if (!warnings.includes('douyin_rate_limited')) warnings.push('douyin_rate_limited')
        nextCursorOut = cursor
        break
      }
      throw err
    }

    parentPagesFetched += 1
    const rawComments = asArray(payload.comments)
    if (rawComments.length === 0) {
      if (parseCount(payload.total) > 0) {
        recordDouyinRiskCooldown()
        if (comments.length > 0) {
          rateLimited = true
          if (!warnings.includes('douyin_rate_limited')) warnings.push('douyin_rate_limited')
          nextCursorOut = cursor
          break
        }
        throw collectorError('PLATFORM_BLOCKED', '抖音返回 0 条评论但平台声明有评论，已触发冷却保护')
      }
      nextCursorOut = null
      break
    }

    let pageFullyConsumed = true
    for (const raw of rawComments) {
      if (comments.length >= options.maxComments) {
        pageFullyConsumed = false
        break
      }
      const comment = parseDouyinComment(raw)
      if (!comment.platformCommentId || seen.has(comment.platformCommentId)) continue
      seen.add(comment.platformCommentId)
      comments.push(comment)
    }

    options.onProgress?.(comments.length, String(payload.cursor ?? '') || null)

    if (!pageFullyConsumed) {
      nextCursorOut = cursor
      hasMorePages = true
      break
    }

    const hasMore = Boolean(payload.has_more)
    const next = String(payload.cursor ?? '')
    if (!hasMore || !next || next === cursor) {
      nextCursorOut = null
      hasMorePages = false
      break
    }
    cursor = next
    nextCursorOut = next
    hasMorePages = true
    if (
      comments.length < options.maxComments &&
      parentPagesFetched < parentPageCap &&
      totalRequestsUsed < requestBudget
    ) {
      await jitterDelay(550, 950, options.signal)
    }
  }

  if (
    hasMorePages &&
    !rateLimited &&
    comments.length < options.maxComments &&
    parentPagesFetched < parentPageCap &&
    totalRequestsUsed >= requestBudget &&
    hasExplicitRequestBudget &&
    !warnings.includes('request_budget_reached')
  ) {
    warnings.push('request_budget_reached')
  }

  if (sortMode !== 'latest') {
    comments.sort((a, b) => b.likeCount + b.replyCount * 2 - (a.likeCount + a.replyCount * 2))
  }

  if (options.includeReplies && replyRootsCap > 0 && !rateLimited) {
    const withReplies = comments.filter((comment) => comment.replyCount > 0)
    if (withReplies.length > 0 && !withSession) {
      if (!warnings.includes('douyin_replies_need_login')) {
        warnings.push('douyin_replies_need_login')
      }
    } else if (withReplies.length > 0) {
      const selectedRoots = withReplies.slice(0, replyRootsCap)
      for (const comment of selectedRoots) {
        if (options.signal.aborted) break
        const remainingRequests = requestBudget - totalRequestsUsed
        if (remainingRequests <= 0) {
          if (hasExplicitRequestBudget && !warnings.includes('request_budget_reached')) {
            warnings.push('request_budget_reached')
          }
          break
        }
        const maxPagesForRoot = Math.min(replyPagesPerRootCap, remainingRequests)
        try {
          const res = await fetchReplies(
            options.awemeId,
            comment.platformCommentId,
            maxPagesForRoot * 50,
            maxPagesForRoot,
            cookie,
            options.signal
          )
          totalRequestsUsed += res.requestsUsed
          replyRequestsFetched += res.requestsUsed
          if (res.requestsUsed > 0) replyRootsExpanded += 1
          comment.replies =
            sortMode !== 'latest'
              ? [...res.replies].sort((a, b) => b.likeCount - a.likeCount)
              : res.replies
        } catch {
          totalRequestsUsed += 1
          if (!warnings.includes('douyin_replies_failed')) {
            warnings.push('douyin_replies_failed')
          }
        }
      }
    }
  }

  return buildResult(nextCursorOut)
}

export type DouyinShareMeta = {
  title: string
  author: string | null
  publishedAt: string | null
  stats?: { likes?: number; comments?: number; collects?: number; shares?: number }
  coverUrl?: string | null
}

function findAwemeMeta(value: unknown, awemeId: string, depth = 0): DouyinShareMeta | null {
  if (!value || typeof value !== 'object' || depth > 12) return null
  if (Array.isArray(value)) {
    for (const child of value) {
      const found = findAwemeMeta(child, awemeId, depth + 1)
      if (found) return found
    }
    return null
  }

  const record = value as Record<string, unknown>
  const desc = typeof record.desc === 'string' ? record.desc.trim() : ''
  const itemAwemeId = asString(record.aweme_id) || asString(record.awemeId)
  const author = asRecord(record.author)
  const nickname = asString(author.nickname).trim() || null
  const statsRaw = asRecord(record.statistics)
  const hasStats =
    statsRaw.digg_count !== undefined ||
    statsRaw.comment_count !== undefined ||
    statsRaw.collect_count !== undefined ||
    statsRaw.share_count !== undefined

  if (desc && (itemAwemeId === awemeId || itemAwemeId || nickname || hasStats)) {
    const video = asRecord(record.video)
    const coverList = asArray(asRecord(video.cover).url_list)
    const firstImg = asRecord(asArray(record.images)[0])
    const imgCoverList = asArray(firstImg.url_list)
    const coverUrl = asString(coverList[0]) || asString(imgCoverList[0]) || null

    return {
      title: desc,
      author: nickname,
      publishedAt: unixToIso(record.create_time),
      ...(hasStats
        ? {
            stats: {
              ...(statsRaw.digg_count !== undefined ? { likes: parseCount(statsRaw.digg_count) } : {}),
              ...(statsRaw.comment_count !== undefined ? { comments: parseCount(statsRaw.comment_count) } : {}),
              ...(statsRaw.collect_count !== undefined ? { collects: parseCount(statsRaw.collect_count) } : {}),
              ...(statsRaw.share_count !== undefined ? { shares: parseCount(statsRaw.share_count) } : {})
            }
          }
        : {}),
      ...(coverUrl ? { coverUrl } : {})
    }
  }

  for (const child of Object.values(record)) {
    const found = findAwemeMeta(child, awemeId, depth + 1)
    if (found) return found
  }
  return null
}

/**
 * 解析抖音移动端分享页 `window._ROUTER_DATA` 注入结构，免登录提取完整标题、作者、时间与互动统计。
 */
export function parseDouyinRouterDataHtml(html: string, awemeId: string): DouyinShareMeta | null {
  const marker = html.match(/window\._ROUTER_DATA\s*=\s*/i)
  if (!marker || marker.index === undefined) return null

  const start = marker.index + marker[0].length
  const tail = html.slice(start)
  const endIdx = tail.search(/<\/script>/i)
  const rawJson = (endIdx >= 0 ? tail.slice(0, endIdx) : tail).trim().replace(/;+\s*$/, '')
  if (!rawJson) return null

  try {
    const payload = JSON.parse(rawJson) as unknown
    return findAwemeMeta(payload, awemeId)
  } catch {
    return null
  }
}

/**
 * 优先免登录请求移动端分享页 `_ROUTER_DATA` 提取完整详情（零账号风险），失败时回退 Web `RENDER_DATA` / `<title>`。
 */
export async function fetchDouyinShareMeta(
  awemeId: string,
  signal: AbortSignal,
  cookie?: string
): Promise<DouyinShareMeta | null> {
  // 第一优先级：完全免登录请求 iesdouyin 移动分享页，绝不附带用户登录 Cookie
  try {
    const mobileRes = await fetch(`https://www.iesdouyin.com/share/video/${awemeId}`, {
      headers: {
        'user-agent': MOBILE_UA,
        accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
        'accept-language': 'zh-CN,zh;q=0.9'
      },
      signal
    })
    if (mobileRes.ok) {
      const mobileHtml = await mobileRes.text()
      const parsed = parseDouyinRouterDataHtml(mobileHtml, awemeId)
      if (parsed) return parsed
    }
  } catch {
    // 继续尝试桌面页面兜底
  }

  // 第二优先级：桌面分享页 RENDER_DATA / <title> 兜底
  try {
    const response = await fetch(`https://www.douyin.com/video/${awemeId}`, {
      headers: {
        'user-agent': UA,
        accept: 'text/html',
        ...(cookie ? { cookie } : {})
      },
      signal
    })
    if (!response.ok) return null
    const html = await response.text()

    const renderData = html.match(/id="RENDER_DATA"[^>]*>([^<]+)</i)?.[1]
    if (renderData) {
      try {
        const payload = JSON.parse(decodeURIComponent(renderData)) as unknown
        const found = findAwemeMeta(payload, awemeId)
        if (found) return found
      } catch {
        // 继续尝试 title
      }
    }

    const rawTitle = html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1]?.trim()
    if (!rawTitle) return null
    const title = rawTitle.replace(/\s*[-–—]\s*抖音.*$/i, '').trim()
    return title ? { title, author: null, publishedAt: null } : null
  } catch {
    return null
  }
}

export async function fetchDouyinShareTitle(
  awemeId: string,
  signal: AbortSignal,
  cookie?: string
): Promise<{ title: string; author: string | null } | null> {
  const meta = await fetchDouyinShareMeta(awemeId, signal, cookie)
  return meta ? { title: meta.title, author: meta.author } : null
}

export async function fetchDouyinContent(cookie?: string): Promise<CollectedContent> {
  const detail = hasSession(cookie)
    ? '抖音详情需要浏览器登录态中的 secsdk localStorage 密钥，Cookie 导入不包含该密钥；当前仅支持免登录详情元数据与评论采集'
    : '抖音详情需要登录态（含 secsdk 密钥）；当前仅支持免登录移动分享页元数据与一级评论采集'
  throw collectorError('AUTH_REQUIRED', detail)
}
