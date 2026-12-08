import type { CommentAuthorMeta, CommentFetchStats, CommentSortMode } from '@goodnews/contracts'
import { fetch } from 'undici'
import { asArray, asRecord, asString, collectorError, normalizeIpLocation } from './base.js'
import type { CollectedComment, CollectedContent } from './types.js'

const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

export const XHS_RISK_COOLDOWN_MS = 6 * 60 * 60 * 1000

const RISK_TEXT_RE = /访问频次异常|安全验证|滑块|账号异常|请勿频繁操作|环境异常/i
const RISK_CODES = new Set([300013, -100, 300011])
const LOGIN_REDIRECT_MARKERS = ['/login', 'website-login', 'passport']
const RISK_REDIRECT_MARKERS = ['captcha', 'verify', '/404/sec_', 'xhs_sec_server']
const MIN_VALID_EPOCH_MS = 946_684_800_000
const MAX_VALID_EPOCH_MS = 8.64e15

type RiskCooldownState = {
  cooldownUntilMs: number
  lastReason: string | null
}

const riskState: RiskCooldownState = {
  cooldownUntilMs: 0,
  lastReason: null
}

export function getXiaohongshuRiskState(): {
  cooling: boolean
  cooldownUntil: string | null
  lastReason: string | null
} {
  if (riskState.cooldownUntilMs <= Date.now()) {
    riskState.cooldownUntilMs = 0
    return { cooling: false, cooldownUntil: null, lastReason: riskState.lastReason }
  }
  return {
    cooling: true,
    cooldownUntil: new Date(riskState.cooldownUntilMs).toISOString(),
    lastReason: riskState.lastReason
  }
}

export function recordXiaohongshuRiskCooldown(reason: string): {
  cooldownUntil: string
  lastReason: string
} {
  riskState.cooldownUntilMs = Date.now() + XHS_RISK_COOLDOWN_MS
  riskState.lastReason = reason
  return {
    cooldownUntil: new Date(riskState.cooldownUntilMs).toISOString(),
    lastReason: reason
  }
}

export function resetXiaohongshuRiskStateForTest(): void {
  riskState.cooldownUntilMs = 0
  riskState.lastReason = null
}

/** 识别小红书响应中的 300013 / -100 / 频次异常 / 安全验证风控信号，触发即停机熔断。 */
export function isXiaohongshuRiskPayload(payload: unknown): {
  blocked: boolean
  code?: number
  message?: string
} {
  const rec = asRecord(payload)
  const rawCode = rec.code
  const numericCode =
    typeof rawCode === 'number'
      ? rawCode
      : typeof rawCode === 'string' && /^-?\d+$/.test(rawCode.trim())
        ? Number(rawCode.trim())
        : undefined
  const message = asString(rec.msg) || asString(rec.message) || ''

  if (numericCode !== undefined && RISK_CODES.has(numericCode)) {
    return { blocked: true, code: numericCode, message: message || `风控错误码 ${numericCode}` }
  }
  if (RISK_TEXT_RE.test(message)) {
    return {
      blocked: true,
      ...(numericCode !== undefined ? { code: numericCode } : {}),
      message
    }
  }
  if (rec.success === false && RISK_TEXT_RE.test(JSON.stringify(rec))) {
    return {
      blocked: true,
      ...(numericCode !== undefined ? { code: numericCode } : {}),
      message: message || '小红书触发访问风控'
    }
  }
  return { blocked: false }
}

export function parseXhsCount(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  const text = String(value ?? '').trim()
  if (!text) return 0
  const wan = text.match(/^([\d.]+)\s*(?:万|w)/i)
  if (wan?.[1]) return Math.round(Number(wan[1]) * 10_000) || 0
  const thousand = text.match(/^([\d.]+)\s*(?:k|千)/i)
  if (thousand?.[1]) return Math.round(Number(thousand[1]) * 1_000) || 0
  const numeric = Number(text.replace(/[,+\s]/g, ''))
  return Number.isFinite(numeric) ? numeric : 0
}

export function toXhsIso(value: unknown, unit: 'ms' | 's' | 'auto' = 'auto'): string | null {
  const numeric = typeof value === 'number' ? value : Number(String(value ?? '').trim())
  if (!Number.isFinite(numeric) || numeric <= 0) return null
  // 兼容 13 位毫秒与 10 位秒戳，避免 13 位毫秒被误乘 1000 溢出或 10 位秒变 1970 年
  const ms =
    unit === 'ms'
      ? numeric
      : unit === 's'
        ? numeric >= 1e12
          ? numeric
          : numeric * 1000
        : numeric < 1e12
          ? numeric * 1000
          : numeric
  if (ms < MIN_VALID_EPOCH_MS || ms > MAX_VALID_EPOCH_MS) return null
  return new Date(ms).toISOString()
}

export function findXhsNoteCard(payloads: unknown[]): Record<string, unknown> | null {
  for (const payload of payloads) {
    const data = asRecord(asRecord(payload).data)
    for (const item of asArray(data.items)) {
      const rec = asRecord(item)
      const card = asRecord(rec.note_card ?? rec.noteCard)
      if (Object.keys(card).length > 0) return card
    }
    const note = asRecord(data.note)
    if (Object.keys(note).length > 0) return note
  }
  return null
}

export function toXhsPlaywrightCookies(header: string) {
  return header
    .split(';')
    .map((part) => part.trim())
    .map((part) => {
      const index = part.indexOf('=')
      if (index <= 0) return null
      return {
        name: part.slice(0, index).trim(),
        value: part.slice(index + 1).trim(),
        domain: '.xiaohongshu.com',
        path: '/',
        secure: true
      }
    })
    .filter((cookie): cookie is NonNullable<typeof cookie> => Boolean(cookie?.name && cookie.value))
}

function toIsoTime(value: unknown): string | null {
  return toXhsIso(value, 'auto')
}

export function extractXhsNoteIdFromAnyUrl(input: string): string | null {
  const patterns = [
    /\/explore\/([0-9a-zA-Z]+)/,
    /\/discovery\/item\/([0-9a-zA-Z]+)/,
    /\/user\/profile\/[0-9a-zA-Z]+\/([0-9a-zA-Z]+)/
  ]
  for (const p of patterns) {
    const m = input.match(p)
    if (m?.[1]) return m[1]
  }
  return null
}

function unwrapVueRef(value: Record<string, unknown>): Record<string, unknown> {
  if (value.__v_isRef) {
    const inner = asRecord(value._rawValue ?? value._value)
    if (Object.keys(inner).length > 0) return inner
  }
  return value
}

export function extractXhsCommentAuthor(raw: Record<string, unknown>): Pick<
  CollectedComment,
  'authorName' | 'authorUid' | 'authorAvatar' | 'authorUrl' | 'ipLocation' | 'authorMeta'
> {
  const userInfo = asRecord(raw.user_info)
  const userCamel = asRecord(raw.userInfo)
  const userFallback = asRecord(raw.user)
  const user =
    Object.keys(userInfo).length > 0
      ? userInfo
      : Object.keys(userCamel).length > 0
        ? userCamel
        : userFallback

  const authorName = asString(user.nickname).trim() || asString(user.name).trim() || null
  const authorUid =
    asString(user.user_id).trim() ||
    asString(user.userId).trim() ||
    asString(user.userid).trim() ||
    null
  const authorAvatar =
    asString(user.image).trim() ||
    asString(user.images).trim() ||
    asString(user.avatar).trim() ||
    null
  const authorUrl = authorUid ? `https://www.xiaohongshu.com/user/profile/${authorUid}` : null
  const ipLocation = normalizeIpLocation(raw.ip_location ?? raw.ipLocation)

  const showTags = [...asArray(raw.show_tags), ...asArray(raw.showTags)]
    .map((t) => String(t ?? '').trim())
    .filter(Boolean)
  const meta: CommentAuthorMeta = {}
  if (showTags.includes('is_author')) meta.isAuthor = true
  if (showTags.length > 0) meta.tags = showTags.join(',')

  return {
    authorName,
    authorUid,
    authorAvatar,
    authorUrl,
    ipLocation,
    ...(Object.keys(meta).length > 0 ? { authorMeta: meta } : {})
  }
}

export function extractInitialComments(rawComments: unknown): CollectedComment[] {
  const out: CollectedComment[] = []
  const seenRoots = new Set<string>()
  for (const item of asArray(rawComments)) {
    const rec = asRecord(item)
    const id = asString(rec.id) || asString(rec.commentId) || asString(rec.comment_id)
    const content = asString(rec.content)
    if (!id || !content || seenRoots.has(id)) continue
    seenRoots.add(id)

    const replies: CollectedComment[] = []
    const seenSubs = new Set<string>()
    for (const sub of asArray(rec.subComments ?? rec.sub_comments)) {
      const subRec = asRecord(sub)
      const subId = asString(subRec.id) || asString(subRec.commentId) || asString(subRec.comment_id)
      const subText = asString(subRec.content)
      if (!subId || !subText || seenSubs.has(subId)) continue
      seenSubs.add(subId)
      replies.push({
        platformCommentId: subId,
        parentPlatformCommentId: id,
        text: subText,
        likeCount: parseXhsCount(subRec.likeCount ?? subRec.like_count),
        replyCount: 0,
        publishedAt: toIsoTime(subRec.createTime ?? subRec.create_time),
        depth: 1,
        ...extractXhsCommentAuthor(subRec),
        replies: []
      })
    }
    if (replies.length > 1) {
      replies.sort((a, b) => b.likeCount - a.likeCount)
    }

    out.push({
      platformCommentId: id,
      parentPlatformCommentId: null,
      text: content,
      likeCount: parseXhsCount(rec.likeCount ?? rec.like_count),
      replyCount: parseXhsCount(rec.subCommentCount ?? rec.sub_comment_count) || replies.length,
      publishedAt: toIsoTime(rec.createTime ?? rec.create_time),
      depth: 0,
      ...extractXhsCommentAuthor(rec),
      replies
    })
  }
  return out
}

export type XiaohongshuPublicNoteData = {
  content: CollectedContent
  images: string[]
  tags: string[]
  metrics: {
    likes?: number
    collects?: number
    comments?: number
    shares?: number
  }
  initialComments: CollectedComment[]
}

/**
 * 免登录解析小红书页面内嵌 `window.__INITIAL_STATE__`，提取标题、正文、图文、标签、互动数据与首屏评论。
 */
export function parseXiaohongshuInitialStateHtml(
  html: string,
  sourceUrl: string
): XiaohongshuPublicNoteData | null {
  const match = html.match(/window\.__INITIAL_STATE__\s*=\s*([\s\S]*?)<\/script>/i)
  if (!match?.[1]) return null

  const rawJson = match[1]
    .trim()
    .replace(/;+\s*$/, '')
    .replace(/([:,[])\s*undefined(?=\s*[,}\]])/g, '$1null')

  let parsed: unknown
  try {
    parsed = JSON.parse(rawJson)
  } catch {
    return null
  }

  const root = asRecord(parsed)
  const noteModule = asRecord(root.note)
  const detailMap = asRecord(noteModule.noteDetailMap)
  const targetId = extractXhsNoteIdFromAnyUrl(sourceUrl)
  const preferred = targetId ? asRecord(detailMap[targetId]) : {}
  const candidateEntries =
    Object.keys(preferred).length > 0
      ? [preferred, ...Object.values(detailMap)]
      : Object.values(detailMap)

  for (const rawEntry of candidateEntries) {
    const entry = asRecord(rawEntry)
    const note = unwrapVueRef(asRecord(entry.note))
    const noteId = asString(note.noteId) || asString(note.note_id) || targetId || ''
    const titleRaw = asString(note.title) || asString(note.displayTitle) || asString(note.display_title)
    const desc = asString(note.desc).trim()
    if (!noteId && !titleRaw && !desc) continue

    const user = asRecord(note.user)
    const author = asString(user.nickname) || asString(user.name) || null
    const authorUid =
      asString(user.userId).trim() ||
      asString(user.user_id).trim() ||
      asString(user.userid).trim() ||
      null
    const firstLine = desc.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? ''
    const title = (titleRaw || firstLine || `小红书笔记 ${noteId || 'unknown'}`).slice(0, 300)

    const images = asArray(note.imageList ?? note.image_list)
      .map((img) => {
        const rec = asRecord(img)
        return asString(rec.urlDefault) || asString(rec.url_default) || asString(rec.urlPre) || asString(rec.url_pre) || asString(rec.url)
      })
      .filter(Boolean)

    const tags = asArray(note.tagList ?? note.tag_list)
      .map((t) => asString(asRecord(t).name).trim())
      .filter(Boolean)

    const interact = asRecord(note.interactInfo ?? note.interact_info)
    const liked = interact.likedCount ?? interact.liked_count
    const collected = interact.collectedCount ?? interact.collected_count
    const commented = interact.commentCount ?? interact.comment_count
    const shared = interact.shareCount ?? interact.share_count
    const metrics = {
      ...(liked !== undefined ? { likes: parseXhsCount(liked) } : {}),
      ...(collected !== undefined ? { collects: parseXhsCount(collected) } : {}),
      ...(commented !== undefined ? { comments: parseXhsCount(commented) } : {}),
      ...(shared !== undefined ? { shares: parseXhsCount(shared) } : {})
    }

    const initialComments = extractInitialComments(asRecord(entry.comments).list)

    return {
      content: {
        platform: 'xiaohongshu',
        contentId: noteId || 'unknown',
        url: sourceUrl,
        title,
        author,
        ...(authorUid ? { authorUid } : {}),
        publishedAt: toIsoTime(note.time ?? note.create_time ?? note.createTime ?? note.lastUpdateTime),
        raw: {
          noteId,
          title: titleRaw || title,
          desc,
          images,
          tags,
          metrics
        }
      },
      images,
      tags,
      metrics,
      initialComments
    }
  }

  return null
}

/**
 * 零登录获取小红书单篇笔记公开 HTML 并解析正文与互动数据（严禁携带任何用户账号 Cookie，0% 封号风险）。
 */
export async function fetchXiaohongshuPublicNote(
  url: string,
  signal: AbortSignal
): Promise<XiaohongshuPublicNoteData> {
  const response = await fetch(url, {
    redirect: 'follow',
    headers: {
      'user-agent': DESKTOP_UA,
      referer: 'https://www.xiaohongshu.com/',
      accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'accept-language': 'zh-CN,zh;q=0.9'
    },
    signal
  })

  const finalUrl = (response.url || url).toLowerCase()
  if (RISK_REDIRECT_MARKERS.some((marker) => finalUrl.includes(marker))) {
    throw collectorError(
      'PLATFORM_BLOCKED',
      '小红书公开页触发安全验证或风控拦截，免登录模式已立即停止以保护账号安全；请改用「评价文本导入」'
    )
  }
  if (LOGIN_REDIRECT_MARKERS.some((marker) => finalUrl.includes(marker))) {
    throw collectorError(
      'AUTH_REQUIRED',
      '该小红书链接跳转到了登录页（xsec_token 可能失效或需登录访问），免登录模式已自动停止以保护账号安全'
    )
  }

  if (!response.ok) {
    if (response.status === 403 || response.status === 429) {
      throw collectorError('PLATFORM_BLOCKED', `小红书公开页返回风控状态 HTTP ${response.status}，已跳过避免继续请求`)
    }
    if (response.status === 404) {
      throw collectorError('EMPTY_RESULT', '小红书公开页返回 404，笔记可能已删除或链接无效')
    }
    throw collectorError(
      'NETWORK_TIMEOUT',
      `小红书页面请求返回 HTTP ${response.status}，已跳过避免继续请求`
    )
  }

  const html = await response.text()
  const parsed = parseXiaohongshuInitialStateHtml(html, response.url || url)
  if (!parsed) {
    if (RISK_TEXT_RE.test(html)) {
      throw collectorError(
        'PLATFORM_BLOCKED',
        '小红书公开页返回安全/频次提示，已立即停止；评论分析请使用「评价文本导入」'
      )
    }
    throw collectorError(
      'EMPTY_RESULT',
      '未能从公开页面提取到小红书笔记数据（链接可能缺少 xsec_token 或已下架），建议改用「评价文本导入」'
    )
  }

  return parsed
}

export function countXhsComments(comments: CollectedComment[]): number {
  return comments.reduce((sum, comment) => sum + 1 + comment.replies.length, 0)
}

export function sortXhsCommentsForMode(
  comments: CollectedComment[],
  sortMode: CommentSortMode
): CollectedComment[] {
  if (sortMode !== 'hot') return comments
  return [...comments]
    .map((comment) => ({
      ...comment,
      replies: [...comment.replies].sort((a, b) => b.likeCount - a.likeCount)
    }))
    .sort((a, b) => b.likeCount - a.likeCount)
}

export function buildXhsFetchStats(params: {
  sortMode: CommentSortMode
  parentPagesFetched: number
  maxParentPages: number
  replyRootsExpanded: number
  maxReplyRoots: number
  replyRequestsFetched: number
  totalRequestsUsed: number
  requestBudget: number
  comments: CollectedComment[]
}): CommentFetchStats {
  const replyCommentsCount = params.comments.reduce((sum, item) => sum + item.replies.length, 0)
  return {
    sortMode: params.sortMode,
    parentPagesFetched: params.parentPagesFetched,
    maxParentPages: params.maxParentPages,
    replyRootsExpanded: params.replyRootsExpanded,
    maxReplyRoots: params.maxReplyRoots,
    replyRequestsFetched: params.replyRequestsFetched,
    totalRequestsUsed: params.totalRequestsUsed,
    requestBudget: params.requestBudget,
    parentCommentsCount: params.comments.length,
    replyCommentsCount
  }
}

export function formatXhsCooldownTip(cooldownUntil: string): string {
  const d = new Date(cooldownUntil)
  if (Number.isNaN(d.getTime())) return cooldownUntil
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}
