import type {
  BilibiliCreatorFeedResult,
  BilibiliCreatorVideoItem,
  CommentFetchStats,
  CommentSortMode
} from '@goodnews/contracts'
import { fetch } from 'undici'
import type { CollectedComment, CollectedContent } from './types.js'
import { asArray, asNumber, asRecord, asString, collectorError, unixToIso } from './base.js'
import {
  encodeWbiParams,
  ensureBilibiliGuestBuvid,
  getBilibiliWbiKeys
} from './bilibili-wbi.js'

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const API = 'https://api.bilibili.com'

export type BilibiliTarget = { bvid?: string; aid?: number }

export function parseBilibiliUrl(input: string): BilibiliTarget | null {
  let hostname = ''
  try {
    hostname = new URL(input).hostname.toLowerCase()
  } catch {
    return null
  }
  if (!/(^|\.)bilibili\.com$/.test(hostname)) return null

  const bvMatch = input.match(/\/video\/(BV[0-9A-Za-z]{10})/)
  if (bvMatch?.[1]) return { bvid: bvMatch[1] }

  const avMatch = input.match(/\/video\/av(\d+)/i)
  if (avMatch?.[1]) return { aid: Number(avMatch[1]) }

  return null
}

/** 识别 B 站 UP 主主页链接（`https://space.bilibili.com/123456`）。 */
export function parseBilibiliSpaceUrl(input: string): { mid: string } | null {
  try {
    const u = new URL(input.trim())
    const host = u.hostname.toLowerCase()
    if (host !== 'space.bilibili.com') return null
    const match = u.pathname.match(/^\/(\d+)(?:\/|$)/)
    return match?.[1] ? { mid: match[1] } : null
  } catch {
    return null
  }
}

async function jitterDelay(minMs: number, maxMs: number, signal: AbortSignal): Promise<void> {
  if (process.env.NODE_ENV === 'test' || signal.aborted) return
  const wait = minMs + Math.floor(Math.random() * Math.max(1, maxMs - minMs))
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, wait)
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        resolve()
      },
      { once: true }
    )
  })
}

async function getJson(
  url: string,
  signal: AbortSignal,
  cookie?: string,
  referer = 'https://www.bilibili.com/'
): Promise<Record<string, unknown>> {
  const headers: Record<string, string> = {
    'user-agent': UA,
    referer,
    accept: 'application/json, text/plain, */*',
    'accept-language': 'zh-CN,zh;q=0.9'
  }
  if (cookie) headers.cookie = cookie

  const response = await fetch(url, { headers, signal })

  if (response.status === 412) {
    throw collectorError(
      'PLATFORM_BLOCKED',
      'Bilibili 风控拦截（HTTP 412），已立即停机保护，请稍后重试'
    )
  }
  if (!response.ok) {
    throw collectorError('NETWORK_TIMEOUT', `Bilibili 接口返回 HTTP ${response.status}`)
  }

  const payload = asRecord(await response.json())
  const code = asNumber(payload.code, -1)
  if (code === -412 || code === -352) {
    throw collectorError(
      'PLATFORM_BLOCKED',
      `Bilibili 风控拦截（${code}），已停止请求避免触发频繁风控`
    )
  }
  if (code !== 0) {
    throw collectorError(
      'EMPTY_RESULT',
      `Bilibili 接口错误 (${code})：${asString(payload.message, '未知错误')}`
    )
  }
  return asRecord(payload.data)
}

export async function fetchBilibiliVideo(
  target: BilibiliTarget,
  signal: AbortSignal,
  cookie?: string
): Promise<CollectedContent & { aid: number }> {
  const effectiveCookie = await ensureBilibiliGuestBuvid(signal, cookie)
  const query = target.bvid ? `bvid=${encodeURIComponent(target.bvid)}` : `aid=${target.aid ?? 0}`
  const data = await getJson(`${API}/x/web-interface/view?${query}`, signal, effectiveCookie)

  const aid = asNumber(data.aid)
  const bvid = asString(data.bvid)
  if (!aid || !bvid) {
    throw collectorError('EMPTY_RESULT', '未获取到视频信息，请确认链接有效')
  }

  const owner = asRecord(data.owner)
  return {
    platform: 'bilibili',
    contentId: bvid,
    url: `https://www.bilibili.com/video/${bvid}`,
    title: asString(data.title, '未命名视频'),
    author: asString(owner.name, '') || null,
    publishedAt: unixToIso(data.pubdate),
    raw: data,
    aid
  }
}

export type ParsedCommentPage = {
  comments: CollectedComment[]
  next: string | null
  isEnd: boolean
}

export function parseCommentPage(payload: unknown): ParsedCommentPage {
  const data = asRecord(payload)
  const replies = asArray(data.replies)
  const cursor = asRecord(data.cursor)

  const comments: CollectedComment[] = replies.map((item) => {
    const reply = asRecord(item)

    return {
      platformCommentId: String(asNumber(reply.rpid)),
      parentPlatformCommentId: null,
      text: asString(asRecord(reply.content).message),
      likeCount: asNumber(reply.like),
      replyCount: asNumber(reply.rcount),
      publishedAt: unixToIso(reply.ctime),
      depth: 1,
      replies: []
    }
  })

  const paginationReply = asRecord(cursor.pagination_reply)
  const nextOffset = asString(paginationReply.next_offset).trim()
  const nextValue = cursor.next
  const next =
    nextValue !== undefined && nextValue !== null && nextValue !== 0
      ? String(nextValue)
      : nextOffset || null

  return {
    comments,
    next,
    isEnd: Boolean(cursor.is_end) || next === null
  }
}

export function parseReplyPage(payload: unknown, rootId: string): CollectedComment[] {
  const data = asRecord(payload)
  return asArray(data.replies).map((item) => {
    const reply = asRecord(item)
    return {
      platformCommentId: String(asNumber(reply.rpid)),
      parentPlatformCommentId: rootId,
      text: asString(asRecord(reply.content).message),
      likeCount: asNumber(reply.like),
      replyCount: asNumber(reply.rcount),
      publishedAt: unixToIso(reply.ctime),
      depth: 2,
      replies: []
    }
  })
}

export type FetchCommentsOptions = {
  aid: number
  maxComments: number
  includeReplies: boolean
  signal: AbortSignal
  cookie?: string
  sortMode?: CommentSortMode
  maxParentPages?: number
  maxReplyRoots?: number
  maxReplyPagesPerRoot?: number
  maxTotalRequests?: number
  onProgress?: (fetched: number) => void
}

function isBlockedError(err: unknown): boolean {
  return (
    Boolean(err && typeof err === 'object' && 'code' in err && err.code === 'PLATFORM_BLOCKED') ||
    (err instanceof Error && /-(?:412|352)|412/.test(err.message))
  )
}

export async function fetchBilibiliComments(options: FetchCommentsOptions): Promise<{
  comments: CollectedComment[]
  totalFetched: number
  warnings: string[]
  fetchStats: CommentFetchStats
}> {
  const warnings: string[] = []
  const collected: CollectedComment[] = []
  const seenRoots = new Set<string>()
  const sortMode: CommentSortMode = options.sortMode ?? 'hot'
  const apiMode = sortMode === 'latest' ? 2 : 3
  const parentPageCap =
    options.maxParentPages !== undefined
      ? Math.max(1, Math.floor(options.maxParentPages))
      : options.maxComments <= 500
        ? Math.max(1, Math.min(25, Math.ceil(Math.max(1, options.maxComments) / 20)))
        : Math.max(1, Math.ceil(options.maxComments / 20))
  const replyRootsCap = options.includeReplies
    ? Math.max(0, Math.min(30, Math.floor(options.maxReplyRoots ?? 5)))
    : 0
  const replyPagesPerRootCap = Math.max(1, Math.min(5, Math.floor(options.maxReplyPagesPerRoot ?? 1)))
  const hasExplicitRequestBudget = options.maxTotalRequests !== undefined
  const requestBudget = hasExplicitRequestBudget
    ? Math.max(1, Math.floor(options.maxTotalRequests!))
    : parentPageCap + (options.includeReplies ? replyRootsCap * replyPagesPerRootCap : 0)

  const effectiveCookie = await ensureBilibiliGuestBuvid(options.signal, options.cookie)
  const wbiKeys = await getBilibiliWbiKeys(options.signal, effectiveCookie)
  let useWbi = Boolean(wbiKeys)
  let cursor: string | null = null
  let rateLimited = false
  let reachedEnd = false
  let parentPagesFetched = 0
  let replyRootsExpanded = 0
  let replyRequestsFetched = 0
  let totalRequestsUsed = 0

  while (
    collected.length < options.maxComments &&
    parentPagesFetched < parentPageCap &&
    totalRequestsUsed < requestBudget
  ) {
    let rawPage: Record<string, unknown>
    try {
      if (useWbi && wbiKeys) {
        const params: Record<string, string | number> = {
          type: 1,
          oid: options.aid,
          mode: apiMode,
          ps: 20
        }
        if (cursor !== null) {
          if (/^\d+$/.test(cursor)) params.next = cursor
          else params.pagination_str = JSON.stringify({ offset: cursor })
        }
        const signed = encodeWbiParams(params, wbiKeys.imgKey, wbiKeys.subKey)
        try {
          totalRequestsUsed += 1
          rawPage = await getJson(`${API}/x/v2/reply/wbi/main?${signed}`, options.signal, effectiveCookie)
        } catch (wbiErr) {
          if (isBlockedError(wbiErr)) throw wbiErr
          // 首个 WBI 接口非风控错误时回退经典接口
          useWbi = false
          const next = cursor === null ? '' : `&next=${encodeURIComponent(cursor)}`
          totalRequestsUsed += 1
          rawPage = await getJson(
            `${API}/x/v2/reply/main?type=1&oid=${options.aid}&mode=${apiMode}&ps=20${next}`,
            options.signal,
            effectiveCookie
          )
        }
      } else {
        const next = cursor === null ? '' : `&next=${encodeURIComponent(cursor)}`
        totalRequestsUsed += 1
        rawPage = await getJson(
          `${API}/x/v2/reply/main?type=1&oid=${options.aid}&mode=${apiMode}&ps=20${next}`,
          options.signal,
          effectiveCookie
        )
      }
    } catch (err) {
      if (isBlockedError(err) && collected.length > 0) {
        rateLimited = true
        warnings.push('bilibili_rate_limited')
        break
      }
      throw err
    }

    parentPagesFetched += 1
    const page = parseCommentPage(rawPage)
    for (const comment of page.comments) {
      if (collected.length >= options.maxComments) break
      if (seenRoots.has(comment.platformCommentId)) continue
      seenRoots.add(comment.platformCommentId)
      collected.push(comment)
    }

    options.onProgress?.(collected.length)

    if (page.isEnd || page.comments.length === 0) {
      reachedEnd = true
      break
    }
    cursor = page.next
    if (cursor === null) {
      reachedEnd = true
      break
    }
    if (
      collected.length < options.maxComments &&
      parentPagesFetched < parentPageCap &&
      totalRequestsUsed < requestBudget
    ) {
      await jitterDelay(350, 650, options.signal)
    }
  }

  if (
    !reachedEnd &&
    !rateLimited &&
    collected.length < options.maxComments &&
    parentPagesFetched < parentPageCap &&
    totalRequestsUsed >= requestBudget &&
    hasExplicitRequestBudget &&
    !warnings.includes('request_budget_reached')
  ) {
    warnings.push('request_budget_reached')
  }

  if (options.includeReplies && replyRootsCap > 0 && !rateLimited) {
    const withReplies = collected.filter((comment) => comment.replyCount > 0)
    const candidates =
      sortMode === 'hot'
        ? [...withReplies].sort(
            (a, b) => b.likeCount * 2 + b.replyCount * 3 - (a.likeCount * 2 + a.replyCount * 3)
          )
        : withReplies
    const selectedRoots = candidates.slice(0, replyRootsCap)
    const replySort = sortMode === 'hot' ? 2 : 0

    for (const comment of selectedRoots) {
      if (options.signal.aborted || rateLimited) break
      if (totalRequestsUsed >= requestBudget) {
        if (hasExplicitRequestBudget && !warnings.includes('request_budget_reached')) {
          warnings.push('request_budget_reached')
        }
        break
      }

      const seenReplies = new Set<string>()
      let expandedThisRoot = false

      for (let pn = 1; pn <= replyPagesPerRootCap; pn += 1) {
        if (options.signal.aborted || rateLimited) break
        if (totalRequestsUsed >= requestBudget) {
          if (hasExplicitRequestBudget && !warnings.includes('request_budget_reached')) {
            warnings.push('request_budget_reached')
          }
          break
        }
        await jitterDelay(350, 650, options.signal)
        try {
          totalRequestsUsed += 1
          const url = `${API}/x/v2/reply/reply?type=1&oid=${options.aid}&root=${comment.platformCommentId}&ps=20&pn=${pn}&sort=${replySort}`
          const batch = parseReplyPage(
            await getJson(url, options.signal, effectiveCookie),
            comment.platformCommentId
          )
          replyRequestsFetched += 1
          expandedThisRoot = true

          for (const reply of batch) {
            if (seenReplies.has(reply.platformCommentId)) continue
            seenReplies.add(reply.platformCommentId)
            comment.replies.push(reply)
          }

          if (batch.length < 20 || comment.replies.length >= comment.replyCount) break
        } catch (err) {
          if (isBlockedError(err)) {
            rateLimited = true
            if (!warnings.includes('bilibili_rate_limited')) warnings.push('bilibili_rate_limited')
            break
          }
          warnings.push(`楼中楼获取失败：${comment.platformCommentId}`)
          break
        }
      }

      if (expandedThisRoot) replyRootsExpanded += 1
    }
  }

  const replyCommentsCount = collected.reduce((sum, item) => sum + item.replies.length, 0)
  const fetchStats: CommentFetchStats = {
    sortMode,
    parentPagesFetched,
    maxParentPages: parentPageCap,
    replyRootsExpanded,
    maxReplyRoots: replyRootsCap,
    replyRequestsFetched,
    totalRequestsUsed,
    requestBudget,
    parentCommentsCount: collected.length,
    replyCommentsCount
  }

  return {
    comments: collected,
    totalFetched: collected.length + replyCommentsCount,
    warnings,
    fetchStats
  }
}

/**
 * 免登录获取指定 B 站 UP 主近期投稿视频列表（依赖 WBI 签名与匿名 `buvid3` 访客指纹）。
 */
export async function fetchBilibiliCreatorVideos(
  mid: string,
  options: { limit?: number; keyword?: string; signal: AbortSignal; cookie?: string }
): Promise<BilibiliCreatorFeedResult> {
  const cleanMid = mid.trim()
  const profileUrl = `https://space.bilibili.com/${cleanMid}`
  const limit = Math.min(30, Math.max(1, options.limit ?? 15))
  const fetchStrategy: 'wbi_guest' | 'wbi_cookie' = options.cookie ? 'wbi_cookie' : 'wbi_guest'
  const effectiveCookie = await ensureBilibiliGuestBuvid(options.signal, options.cookie)
  const wbiKeys = await getBilibiliWbiKeys(options.signal, effectiveCookie)

  if (!wbiKeys) {
    return {
      ok: false,
      mid: cleanMid,
      author: null,
      profileUrl,
      total: 0,
      items: [],
      fetchStrategy,
      warnings: ['bilibili_wbi_keys_unavailable'],
      error: '暂时无法获取 B 站 WBI 匿名签名密钥，请稍后重试'
    }
  }

  const params: Record<string, string | number> = {
    mid: cleanMid,
    ps: limit,
    tid: 0,
    pn: 1,
    order: 'pubdate',
    platform: 'web',
    web_location: 1550101
  }
  if (options.keyword?.trim()) {
    params.keyword = options.keyword.trim()
  }

  const signedQuery = encodeWbiParams(params, wbiKeys.imgKey, wbiKeys.subKey)
  const referer = `${profileUrl}/video`

  try {
    const data = await getJson(
      `${API}/x/space/wbi/arc/search?${signedQuery}`,
      options.signal,
      effectiveCookie,
      referer
    )
    const list = asRecord(data.list)
    const page = asRecord(data.page)
    const vlist = asArray(list.vlist)

    const items: BilibiliCreatorVideoItem[] = []
    let author: string | null = null

    for (const raw of vlist) {
      const rec = asRecord(raw)
      const bvid = asString(rec.bvid).trim()
      if (!bvid) continue
      const rawAuthor = asString(rec.author).trim()
      if (!author && rawAuthor) author = rawAuthor
      const rawPic = asString(rec.pic).trim()
      const pic = rawPic.startsWith('//') ? `https:${rawPic}` : rawPic || null

      items.push({
        bvid,
        ...(asNumber(rec.aid) > 0 ? { aid: asNumber(rec.aid) } : {}),
        title: asString(rec.title, '未命名视频').replace(/<[^>]+>/g, ''),
        description: asString(rec.description).trim(),
        url: `https://www.bilibili.com/video/${bvid}`,
        pic,
        publishedAt: unixToIso(rec.created),
        duration: asString(rec.length).trim() || null,
        playCount: asNumber(rec.play),
        commentCount: asNumber(rec.comment)
      })
    }

    return {
      ok: true,
      mid: cleanMid,
      author,
      profileUrl,
      total: asNumber(page.count, items.length),
      items,
      fetchStrategy,
      warnings: []
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : '获取 UP 主投稿失败'
    return {
      ok: false,
      mid: cleanMid,
      author: null,
      profileUrl,
      total: 0,
      items: [],
      fetchStrategy,
      warnings: isBlockedError(err) ? ['bilibili_rate_limited'] : [],
      error: message
    }
  }
}
