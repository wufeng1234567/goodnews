import { fetch } from 'undici'
import type { CollectedComment, CollectedContent } from './types.js'
import { asArray, asNumber, asRecord, asString, collectorError, unixToIso } from './base.js'

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'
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

async function getJson(
  url: string,
  signal: AbortSignal,
  cookie?: string
): Promise<Record<string, unknown>> {
  const headers: Record<string, string> = {
    'user-agent': UA,
    referer: 'https://www.bilibili.com/',
    accept: 'application/json'
  }
  if (cookie) headers.cookie = cookie

  const response = await fetch(url, { headers, signal })

  if (response.status === 412) {
    throw collectorError(
      'PLATFORM_BLOCKED',
      'Bilibili 风控拦截（HTTP 412），请稍后重试或导入 Cookie'
    )
  }
  if (!response.ok) {
    throw collectorError('NETWORK_TIMEOUT', `Bilibili 接口返回 HTTP ${response.status}`)
  }

  const payload = asRecord(await response.json())
  const code = asNumber(payload.code, -1)
  if (code === -412) {
    throw collectorError('PLATFORM_BLOCKED', 'Bilibili 风控拦截（-412），请稍后重试或导入 Cookie')
  }
  if (code !== 0) {
    throw collectorError(
      'EMPTY_RESULT',
      `Bilibili 接口错误：${asString(payload.message, '未知错误')}`
    )
  }
  return asRecord(payload.data)
}

export async function fetchBilibiliVideo(
  target: BilibiliTarget,
  signal: AbortSignal,
  cookie?: string
): Promise<CollectedContent & { aid: number }> {
  const query = target.bvid ? `bvid=${encodeURIComponent(target.bvid)}` : `aid=${target.aid ?? 0}`
  const data = await getJson(`${API}/x/web-interface/view?${query}`, signal, cookie)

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

  const nextValue = cursor.next
  const next =
    nextValue === undefined || nextValue === null || nextValue === 0 ? null : String(nextValue)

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
  onProgress?: (fetched: number) => void
}

export async function fetchBilibiliComments(options: FetchCommentsOptions): Promise<{
  comments: CollectedComment[]
  totalFetched: number
  warnings: string[]
}> {
  const warnings: string[] = []
  const collected: CollectedComment[] = []
  let cursor: string | null = null

  while (collected.length < options.maxComments) {
    const next = cursor === null ? '' : `&next=${encodeURIComponent(cursor)}`
    const url = `${API}/x/v2/reply/main?type=1&oid=${options.aid}&mode=2&ps=20${next}`
    const page = parseCommentPage(await getJson(url, options.signal, options.cookie))

    for (const comment of page.comments) {
      if (collected.length >= options.maxComments) break
      collected.push(comment)
    }

    options.onProgress?.(collected.length)

    if (page.isEnd || page.comments.length === 0) break
    cursor = page.next
    if (cursor === null) break
  }

  if (options.includeReplies) {
    for (const comment of collected) {
      if (comment.replyCount <= 0) continue
      try {
        const url = `${API}/x/v2/reply/reply?type=1&oid=${options.aid}&root=${comment.platformCommentId}&ps=20&pn=1`
        comment.replies = parseReplyPage(
          await getJson(url, options.signal, options.cookie),
          comment.platformCommentId
        )
      } catch {
        warnings.push(`楼中楼获取失败：${comment.platformCommentId}`)
      }
    }
  }

  return { comments: collected, totalFetched: collected.length, warnings }
}
