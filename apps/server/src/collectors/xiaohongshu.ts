import { existsSync } from 'node:fs'
import type { CommentFetchStats, CommentSortMode, XhsCollectMode } from '@goodnews/contracts'
import type { Browser, BrowserContext, Page, Response, chromium as PlaywrightChromium } from 'playwright-core'
import { buildPlaywrightFallbackOptions, findBrowserExecutable, launchNativeBrowserCdp } from '../infra/net/native-browser.js'
import type { CollectedComment, CollectedContent } from './types.js'
import { asArray, asRecord, asString, collectorError } from './base.js'
import {
  acquireBrowserProfileLock,
  prepareInteractiveProfileDir,
  waitForHumanGateClear,
  type BrowserGateState,
  type BrowserStageEvent
} from './browser-human-gate.js'
import {
  expandGuardedReplyButtons,
  extractRenderedXhsDomComments,
  readNoteFromState
} from './xiaohongshu-dom.js'
import {
  buildXhsFetchStats,
  countXhsComments,
  extractXhsCommentAuthor,
  extractXhsNoteIdFromAnyUrl,
  fetchXiaohongshuPublicNote,
  findXhsNoteCard,
  formatXhsCooldownTip,
  getXiaohongshuRiskState,
  isXiaohongshuRiskPayload,
  parseXhsCount,
  recordXiaohongshuRiskCooldown,
  sortXhsCommentsForMode,
  toXhsIso,
  toXhsPlaywrightCookies
} from './xiaohongshu-public.js'

const FEED_ENDPOINT = '/api/sns/web/v1/feed'
const COMMENT_ENDPOINTS = ['/api/sns/web/v2/comment/page', '/api/sns/web/v1/comment/page']
const SUB_COMMENT_ENDPOINTS = [
  '/api/sns/web/v2/comment/sub/page',
  '/api/sns/web/v1/comment/sub/page'
]
const LOGIN_MARKERS = ['/login', 'website-login', 'passport', 'captcha', 'verify']

const GUARDED_MAX_COMMENTS = 60
const GUARDED_MAX_SCROLL_LOOPS = 6
const GUARDED_MAX_REPLY_CLICKS = 6

export function isXiaohongshuUrl(input: string): boolean {
  return (
    /https?:\/\/(?:www\.)?(?:xiaohongshu|rednote)\.com\//i.test(input) ||
    /xhslink\.(?:com|cn)/i.test(input)
  )
}

export function parseXiaohongshuNoteId(input: string): string | null {
  return extractXhsNoteIdFromAnyUrl(input)
}

export function parseXiaohongshuXsecToken(input: string): string | null {
  try {
    return new URL(input).searchParams.get('xsec_token')
  } catch {
    return null
  }
}

function randomInt(min: number, max: number): number {
  return min + Math.floor(Math.random() * Math.max(1, max - min + 1))
}

export function parseXiaohongshuContent(payloads: unknown[], sourceUrl: string): CollectedContent | null {
  const note = findXhsNoteCard(payloads)
  if (!note) return null
  const noteId = asString(note.note_id) || asString(note.noteId) || asString(note.id) || parseXiaohongshuNoteId(sourceUrl) || ''
  if (!noteId) return null

  const user = asRecord(note.user)
  const desc = asString(note.desc)
  const firstLine = desc.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? ''
  const title = asString(note.display_title) || asString(note.displayTitle) || asString(note.title) || firstLine || `小红书笔记 ${noteId}`
  const authorUid = asString(user.user_id).trim() || asString(user.userId).trim() || asString(user.userid).trim() || null

  const tags = asArray(note.tagList ?? note.tag_list).map((t) => asString(asRecord(t).name).trim()).filter(Boolean)
  const images = asArray(note.imageList ?? note.image_list)
    .map((img) => {
      const rec = asRecord(img)
      return asString(rec.urlDefault) || asString(rec.url_default) || asString(rec.urlPre) || asString(rec.url_pre) || asString(rec.url)
    })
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

  return {
    platform: 'xiaohongshu',
    contentId: noteId,
    url: sourceUrl,
    title: title.slice(0, 300),
    author: asString(user.nickname) || asString(user.name) || null,
    ...(authorUid ? { authorUid } : {}),
    publishedAt:
      toXhsIso(note.time, 'auto') ??
      toXhsIso(note.create_time ?? note.createTime ?? note.lastUpdateTime, 'auto'),
    raw: {
      ...note,
      ...(tags.length > 0 ? { tags } : {}),
      ...(images.length > 0 ? { images } : {}),
      ...(Object.keys(metrics).length > 0 ? { metrics } : {})
    }
  }
}

function parseCommentRecord(
  raw: Record<string, unknown>,
  depth: number,
  parentId: string | null
): CollectedComment | null {
  const id = asString(raw.id) || asString(raw.comment_id) || asString(raw.commentId)
  if (!id) return null

  const images = Array.from(
    new Set(
      asArray(raw.pictures)
        .map((pic) => {
          const r = asRecord(pic)
          let url = (asString(r.url_default) || asString(r.url_pre) || asString(r.url)).trim()
          if (url.startsWith('//')) url = `https:${url}`
          return /^https?:\/\//i.test(url) ? url : ''
        })
        .filter(Boolean)
    )
  ).slice(0, 12)

  return {
    platformCommentId: id,
    parentPlatformCommentId: parentId,
    text: asString(raw.content),
    likeCount: parseXhsCount(raw.like_count ?? raw.likeCount),
    replyCount: parseXhsCount(raw.sub_comment_count ?? raw.subCommentCount ?? raw.reply_count ?? raw.replyCount),
    publishedAt: toXhsIso(raw.create_time ?? raw.createTime, 'auto'),
    depth,
    ...extractXhsCommentAuthor(raw),
    ...(images.length > 0 ? { images } : {}),
    replies: []
  }
}

export type XiaohongshuCommentsResult = {
  comments: CollectedComment[]
  totalFetched: number
  truncated: boolean
  repliesIncomplete: boolean
}

export function parseXiaohongshuComments(
  payloads: unknown[],
  maxComments: number,
  includeReplies: boolean
): XiaohongshuCommentsResult {
  const roots: CollectedComment[] = []
  const seen = new Set<string>()
  let total = 0
  let truncated = false
  let repliesIncomplete = false

  for (const payload of payloads) {
    const data = asRecord(asRecord(payload).data)
    for (const entry of asArray(data.comments)) {
      const record = asRecord(entry)
      const primary = parseCommentRecord(record, 0, null)
      if (!primary || seen.has(primary.platformCommentId)) continue
      if (total >= maxComments) {
        truncated = true
        break
      }

      seen.add(primary.platformCommentId)
      total += 1

      if (includeReplies) {
        if (Number(record.sub_comment_has_more ?? record.subCommentHasMore) === 1 || record.subCommentHasMore === true) {
          repliesIncomplete = true
        }
        for (const subEntry of asArray(record.sub_comments ?? record.subComments)) {
          const reply = parseCommentRecord(asRecord(subEntry), 1, primary.platformCommentId)
          if (!reply || seen.has(reply.platformCommentId)) continue
          if (total >= maxComments) {
            truncated = true
            break
          }
          seen.add(reply.platformCommentId)
          total += 1
          primary.replies.push(reply)
        }
      }

      roots.push(primary)
    }
  }

  return { comments: roots, totalFetched: total, truncated, repliesIncomplete }
}

export type XiaohongshuSubPage = { rootId: string; payload: unknown }

/** 按 root_comment_id 归并楼中楼分页结果，并记录是否仍有未展开分页。 */
export function parseXiaohongshuSubComments(pages: XiaohongshuSubPage[]): {
  replies: Map<string, CollectedComment[]>
  hasMore: Set<string>
} {
  const replies = new Map<string, CollectedComment[]>()
  const hasMore = new Set<string>()

  for (const page of pages) {
    if (!page.rootId) continue
    const data = asRecord(asRecord(page.payload).data)
    const list = replies.get(page.rootId) ?? []
    const seen = new Set(list.map((item) => item.platformCommentId))

    for (const entry of asArray(data.comments)) {
      const reply = parseCommentRecord(asRecord(entry), 1, page.rootId)
      if (!reply || seen.has(reply.platformCommentId)) continue
      seen.add(reply.platformCommentId)
      list.push(reply)
    }

    replies.set(page.rootId, list)
    const hasMoreFlag = data.has_more ?? data.hasMore
    if (hasMoreFlag === true || Number(hasMoreFlag) === 1) hasMore.add(page.rootId)
  }

  return { replies, hasMore }
}

function mergeSubComments(
  roots: CollectedComment[],
  extra: Map<string, CollectedComment[]>,
  maxComments: number
): { merged: number; truncated: boolean } {
  const byId = new Map(roots.map((root) => [root.platformCommentId, root]))
  let total = countXhsComments(roots)
  let merged = 0
  let truncated = false

  for (const [rootId, replies] of extra) {
    const root = byId.get(rootId)
    if (!root) continue
    const seen = new Set(root.replies.map((reply) => reply.platformCommentId))
    for (const reply of replies) {
      if (seen.has(reply.platformCommentId)) continue
      if (maxComments > 0 && total >= maxComments) {
        truncated = true
        break
      }
      seen.add(reply.platformCommentId)
      root.replies.push(reply)
      merged += 1
      total += 1
    }
  }

  return { merged, truncated }
}

function mergeDomComments(
  roots: CollectedComment[],
  domComments: CollectedComment[],
  maxComments: number,
  includeReplies: boolean
): void {
  if (domComments.length === 0) return
  const byId = new Map(roots.map((r) => [r.platformCommentId, r]))
  const byAuthorText = new Map(
    roots.map((r) => [`${r.authorName ?? ''}::${r.text.trim()}`, r])
  )
  let total = countXhsComments(roots)

  for (const domItem of domComments) {
    const normText = domItem.text.trim()
    if (!normText) continue
    const existing =
      byId.get(domItem.platformCommentId) ??
      (domItem.platformCommentId.startsWith('dom-root-')
        ? byAuthorText.get(`${domItem.authorName ?? ''}::${normText}`)
        : undefined)
    if (existing) {
      existing.likeCount = Math.max(existing.likeCount, domItem.likeCount)
      existing.replyCount = Math.max(existing.replyCount, domItem.replyCount)
      existing.authorName = existing.authorName ?? domItem.authorName ?? null
      existing.authorUid = existing.authorUid ?? domItem.authorUid ?? null
      existing.authorAvatar = existing.authorAvatar ?? domItem.authorAvatar ?? null
      existing.authorUrl = existing.authorUrl ?? domItem.authorUrl ?? null
      existing.ipLocation = existing.ipLocation ?? domItem.ipLocation ?? null
      if (!existing.authorMeta && domItem.authorMeta) existing.authorMeta = domItem.authorMeta
      if (includeReplies) {
        const seenSubIds = new Set(existing.replies.map((r) => r.platformCommentId))
        const seenSubAuthorText = new Set(existing.replies.map((r) => `${r.authorName ?? ''}::${r.text.trim()}`))
        for (const sub of domItem.replies) {
          if (total >= maxComments) break
          const subKey = `${sub.authorName ?? ''}::${sub.text.trim()}`
          if (seenSubIds.has(sub.platformCommentId) || (sub.platformCommentId.includes('-sub-') && seenSubAuthorText.has(subKey))) {
            continue
          }
          seenSubIds.add(sub.platformCommentId)
          seenSubAuthorText.add(subKey)
          existing.replies.push({ ...sub, parentPlatformCommentId: existing.platformCommentId })
          total += 1
        }
      }
      continue
    }

    if (total >= maxComments) break
    const keptReplies: CollectedComment[] = []
    total += 1
    if (includeReplies) {
      for (const sub of domItem.replies) {
        if (total >= maxComments) break
        keptReplies.push(sub)
        total += 1
      }
    }
    const added: CollectedComment = { ...domItem, replies: keptReplies }
    byId.set(added.platformCommentId, added)
    byAuthorText.set(`${added.authorName ?? ''}::${normText}`, added)
    roots.push(added)
  }
}

export type XiaohongshuFetchOptions = {
  url: string
  maxComments: number
  includeReplies: boolean
  signal: AbortSignal
  mode?: XhsCollectMode
  sortMode?: CommentSortMode
  maxParentPages?: number
  maxReplyRoots?: number
  cookie?: string
  profileDir?: string
  interactive?: boolean
  onProgress?: (fetched: number) => void
  onStatus?: (event: BrowserStageEvent) => void
  fetchPublicNoteFn?: typeof fetchXiaohongshuPublicNote
}

export type XiaohongshuFetchResult = {
  content: CollectedContent
  comments: CollectedComment[]
  totalFetched: number
  warnings: string[]
  fetchStats: CommentFetchStats
}

async function applyAntiDetectStealth(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    try {
      Object.defineProperty(navigator, 'webdriver', { get: () => undefined })
    } catch {
      // 忽略只读环境
    }
  })
}

async function inspectXhsPageGate(page: Page, interactive?: boolean): Promise<BrowserGateState> {
  const currentUrl = page.url().toLowerCase()
  if (currentUrl.includes('captcha') || currentUrl.includes('verify') || currentUrl.includes('website-login/error')) {
    return { kind: 'risk', reason: '小红书弹出安全校验，请在浏览器窗口完成后继续' }
  }
  if (LOGIN_MARKERS.some((marker) => currentUrl.includes(marker))) {
    return { kind: 'auth', reason: '请在浏览器窗口扫码或登录小红书账号' }
  }
  if (!interactive) return { kind: 'ok' }
  const hasModal = await page
    .evaluate(() => {
      const doc = (globalThis as unknown as { document?: { querySelector: (s: string) => unknown } }).document
      return doc
        ? Boolean(
            doc.querySelector('.login-container, .login-modal, [class*="login-mask"] .qrcode-img, [class*="captcha-container"]')
          )
        : false
    })
    .catch(() => false)
  return hasModal === true ? { kind: 'auth', reason: '检测到小红书登录弹窗，请在浏览器窗口扫码登录' } : { kind: 'ok' }
}

async function openContext(
  chromium: typeof PlaywrightChromium,
  options: XiaohongshuFetchOptions
): Promise<{ context: BrowserContext; browser: Browser | null; close: () => Promise<void> }> {
  const channels = ['chrome', 'msedge'] as const
  const headless = options.interactive ? false : process.env.XHS_HEADLESS !== '0'
  const persistentDir = options.interactive
    ? prepareInteractiveProfileDir(options.profileDir)
    : options.profileDir && existsSync(options.profileDir)
      ? options.profileDir
      : undefined

  if (options.interactive && persistentDir && process.env.NODE_ENV !== 'test' && typeof chromium.connectOverCDP === 'function' && findBrowserExecutable()) {
    try {
      const session = await launchNativeBrowserCdp(chromium, { profileDir: persistentDir, windowSize: '1280,900', headless: false, useProxy: false })
      return { context: session.context, browser: session.browser, close: session.close }
    } catch { /* 回退到 Playwright 内核通道 */ }
  }

  const launchOptions = buildPlaywrightFallbackOptions({ headless, windowSize: { width: 1280, height: 900 }, profileMode: Boolean(persistentDir) })
  if (persistentDir) {
    for (const channel of channels) {
      try {
        const context = await chromium.launchPersistentContext(persistentDir, { ...launchOptions, channel })
        await applyAntiDetectStealth(context)
        return { context, browser: null, close: async () => { await context.close().catch(() => undefined) } }
      } catch { /* 尝试下一个内核 */ }
    }
    if (options.interactive && !options.cookie) {
      throw collectorError('CAPABILITY_UNAVAILABLE', '未能启动 Chrome/Edge 持久化窗口，请关闭占用目录的其他采集窗口后重试')
    }
  }

  if (!options.cookie && !options.interactive) {
    throw collectorError('AUTH_REQUIRED', '受限评论模式未找到小红书小号登录态，建议直接切回默认免登录正文模式或使用「评价文本导入」')
  }

  for (const channel of channels) {
    try {
      const browser = await chromium.launch({ ...launchOptions, channel })
      const context = await browser.newContext(headless ? { viewport: { width: 1280, height: 900 } } : { viewport: null })
      if (options.cookie) await context.addCookies(toXhsPlaywrightCookies(options.cookie))
      await applyAntiDetectStealth(context)
      return { context, browser, close: async () => { await context.close().catch(() => undefined); await browser.close().catch(() => undefined) } }
    } catch { /* 尝试下一个内核 */ }
  }
  throw collectorError('CAPABILITY_UNAVAILABLE', '未找到可用的 Chrome 或 Edge，无法启动小红书采集浏览器')
}

export async function fetchXiaohongshuNote(options: XiaohongshuFetchOptions): Promise<XiaohongshuFetchResult> {
  if (options.signal.aborted) throw collectorError('CANCELLED', '任务已取消')
  const mode: XhsCollectMode = options.mode ?? 'safe_note_only'
  const sortMode: CommentSortMode = options.sortMode ?? 'hot'
  const fetchPublicFn = options.fetchPublicNoteFn ?? fetchXiaohongshuPublicNote

  // 默认模式：完全免登录提取公开 HTML __INITIAL_STATE__，绝不启动 Playwright、绝不接触用户账号 Cookie
  if (mode === 'safe_note_only') {
    const publicNote = await fetchPublicFn(options.url, options.signal)
    const comments = sortXhsCommentsForMode(publicNote.initialComments, sortMode)
    const totalFetched = countXhsComments(comments)
    options.onProgress?.(totalFetched)
    return {
      content: publicNote.content,
      comments,
      totalFetched,
      warnings: ['xiaohongshu_zero_login_note_only'],
      fetchStats: buildXhsFetchStats({
        sortMode, parentPagesFetched: comments.length > 0 ? 1 : 0, maxParentPages: 1,
        replyRootsExpanded: 0, maxReplyRoots: 0, replyRequestsFetched: 0,
        totalRequestsUsed: 1, requestBudget: 1, comments
      })
    }
  }

  // 受限评论模式：先检查是否处于 6 小时风控熔断冷却期
  const existingRisk = getXiaohongshuRiskState()
  if (existingRisk.cooling && existingRisk.cooldownUntil) {
    throw collectorError(
      'PLATFORM_BLOCKED',
      `小红书已触发风控冷却保护（预计解封：${formatXhsCooldownTip(existingRisk.cooldownUntil)}），已禁止继续自动化采集以保护账号；请改用「评价文本导入」`
    )
  }

  if (!options.interactive && !options.cookie && !(options.profileDir && existsSync(options.profileDir))) {
    throw collectorError(
      'AUTH_REQUIRED',
      '受限评论模式未找到小红书小号登录态，建议直接切回默认免登录正文模式或使用「评价文本导入」'
    )
  }

  // 先尝试零登录提取正文作为基础底座，减少对登录态 /feed 接口依赖
  const publicFallback = await fetchPublicFn(options.url, options.signal).catch(() => null)
  const safeMax = Math.min(options.maxComments > 0 ? options.maxComments : GUARDED_MAX_COMMENTS, GUARDED_MAX_COMMENTS)
  const scrollCap = Math.min(GUARDED_MAX_SCROLL_LOOPS, Math.max(1, Math.floor(options.maxParentPages ?? GUARDED_MAX_SCROLL_LOOPS)))
  const replyClickCap = options.includeReplies
    ? Math.min(GUARDED_MAX_REPLY_CLICKS, Math.max(0, Math.floor(options.maxReplyRoots ?? GUARDED_MAX_REPLY_CLICKS)))
    : 0

  const releaseLock = options.interactive
    ? await acquireBrowserProfileLock(options.profileDir ?? 'xhs-interactive', options.signal)
    : null
  let context: BrowserContext | null = null
  let closeSession: (() => Promise<void>) | null = null
  let gateWaiting = false
  const feedPayloads: unknown[] = []
  const commentPayloads: unknown[] = []
  const subPages: XiaohongshuSubPage[] = []
  const pendingParses: Promise<void>[] = []
  let riskTriggered = false
  let riskReason = ''

  const collect = (response: Response) => {
    const url = response.url()
    const isFeed = url.includes(FEED_ENDPOINT)
    const isComment = COMMENT_ENDPOINTS.some((ep) => url.includes(ep))
    const isSubComment = SUB_COMMENT_ENDPOINTS.some((ep) => url.includes(ep))
    if (!isFeed && !isComment && !isSubComment) return

    const task = response
      .json()
      .then((payload: unknown) => {
        if (options.interactive && gateWaiting) return
        const risk = isXiaohongshuRiskPayload(payload)
        if (risk.blocked) {
          riskTriggered = true
          riskReason = risk.message || '小红书触发 300013 风控拦截'
          if (!options.interactive) recordXiaohongshuRiskCooldown(riskReason)
          return
        }
        if (isFeed) { feedPayloads.push(payload); return }
        if (isSubComment) {
          let rootId = ''
          try { rootId = new URL(url).searchParams.get('root_comment_id') ?? '' } catch { rootId = '' }
          subPages.push({ rootId, payload })
          return
        }
        commentPayloads.push(payload)
      })
      .catch(() => undefined)
    pendingParses.push(task)
  }

  const closeAll = async () => {
    if (closeSession) {
      await closeSession().catch(() => undefined)
      closeSession = null
      return
    }
    await context?.close().catch(() => undefined)
  }
  const closeOnAbort = () => { void closeAll() }

  try {
    const { chromium } = await import('playwright-core')
    const opened = await openContext(chromium, options)
    context = opened.context
    closeSession = opened.close
    options.signal.addEventListener('abort', closeOnAbort, { once: true })

    const page: Page = context.pages()[0] ?? (await context.newPage())
    page.on('response', collect)
    const openAndWaitFeed = async () => {
      await page.goto(options.url, { waitUntil: 'domcontentloaded', timeout: 45_000 })
      for (let attempt = 0; attempt < 16 && feedPayloads.length === 0 && !riskTriggered; attempt += 1) {
        if (options.signal.aborted) throw collectorError('CANCELLED', '任务已取消')
        if (LOGIN_MARKERS.some((marker) => page.url().toLowerCase().includes(marker))) break
        await page.waitForTimeout(400)
      }
    }
    options.onStatus?.({ message: '正在打开小红书笔记页…' })
    await openAndWaitFeed()

    let gate = await inspectXhsPageGate(page, options.interactive)
    if (gate.kind !== 'ok') {
      if (options.interactive) {
        gateWaiting = true
        try {
          await waitForHumanGateClear({
            page, initialState: gate, inspect: () => inspectXhsPageGate(page, true),
            signal: options.signal, onStatus: options.onStatus
          })
        } finally { gateWaiting = false }
        riskTriggered = false; riskReason = ''; feedPayloads.length = 0; commentPayloads.length = 0; subPages.length = 0
        await openAndWaitFeed()
        gate = await inspectXhsPageGate(page, true)
      }
      if (gate.kind === 'risk') {
        recordXiaohongshuRiskCooldown('页面跳转安全校验/验证码')
        throw collectorError('PLATFORM_BLOCKED', '小红书弹出安全验证，已立即熔断停机并冷却 6 小时保护账号；请勿强行重试')
      }
      if (gate.kind === 'auth') {
        throw collectorError('AUTH_REQUIRED', '小红书登录态已失效或未登录，建议切回免登录正文模式或使用「评价文本导入」')
      }
    } else if (options.interactive && riskTriggered) { riskTriggered = false; riskReason = '' }
    options.onStatus?.({ message: '正在滑动并抓取小红书评论…', needsHuman: false })

    let loops = 0
    let lastCount = -1
    let idleRounds = 0

    while (!options.signal.aborted && !riskTriggered && loops < scrollCap && !page.url().includes('website-login/error')) {
      const parsed = parseXiaohongshuComments(commentPayloads, safeMax, options.includeReplies)
      options.onProgress?.(parsed.totalFetched)
      if (parsed.totalFetched >= safeMax) break

      if (parsed.totalFetched === lastCount) idleRounds += 1
      else { idleRounds = 0; lastCount = parsed.totalFetched }
      if (idleRounds >= 3) break

      const pageResponse = page
        .waitForResponse((res) => COMMENT_ENDPOINTS.some((ep) => res.url().includes(ep)), { timeout: 2_500 })
        .catch(() => null)
      await page.mouse.wheel(0, randomInt(550, 900))
      await pageResponse
      await page.waitForTimeout(randomInt(2_200, 4_000))
      loops += 1
    }

    if (options.signal.aborted) throw collectorError('CANCELLED', '任务已取消')

    let expandedClicks = 0
    if (options.includeReplies && replyClickCap > 0 && !riskTriggered) {
      expandedClicks = await expandGuardedReplyButtons(page, options.signal, () => riskTriggered, replyClickCap)
      await page.waitForTimeout(1_200)
    }

    await Promise.allSettled(pendingParses)
    const stateNote = await readNoteFromState(page, parseXiaohongshuNoteId(options.url))
    if (stateNote) feedPayloads.push({ data: { note: stateNote } })

    const content = parseXiaohongshuContent(feedPayloads, options.url) ?? publicFallback?.content ?? null
    const parsed = parseXiaohongshuComments(commentPayloads, safeMax, options.includeReplies)

    if (options.includeReplies && subPages.length > 0) {
      const subParsed = parseXiaohongshuSubComments(subPages)
      const merged = mergeSubComments(parsed.comments, subParsed.replies, safeMax)
      parsed.totalFetched = countXhsComments(parsed.comments)
      if (merged.truncated) parsed.truncated = true
      options.onProgress?.(parsed.totalFetched)
    }
    if (!riskTriggered) {
      const domComments = await extractRenderedXhsDomComments(page)
      mergeDomComments(parsed.comments, domComments, safeMax, options.includeReplies)
      parsed.totalFetched = countXhsComments(parsed.comments)
    }
    const sortedComments = sortXhsCommentsForMode(parsed.comments, sortMode)

    if (riskTriggered && parsed.totalFetched === 0) {
      recordXiaohongshuRiskCooldown(riskReason || '300013')
      throw collectorError('PLATFORM_BLOCKED', `小红书触发风控保护（${riskReason || '300013'}），已立即停机并进入 6 小时冷却`)
    }

    const repliesIncomplete = options.includeReplies && parsed.comments.some((c) => c.replyCount > c.replies.length)
    const subCommentsBlocked =
      options.includeReplies && (riskTriggered || page.url().includes('website-login/error'))
    if (!content && parsed.totalFetched === 0) {
      throw collectorError('EMPTY_RESULT', '没有从页面捕获到小红书笔记数据，可能被风控拦截或链接缺少 xsec_token')
    }

    const warnings: string[] = []
    if (!content) warnings.push('xiaohongshu_detail_unavailable')
    if (riskTriggered) warnings.push('xiaohongshu_risk_cooldown')
    if (subCommentsBlocked) warnings.push('xiaohongshu_sub_comments_blocked')
    if (parsed.repliesIncomplete || repliesIncomplete) warnings.push('xiaohongshu_replies_partial')
    if (parsed.truncated || options.maxComments > GUARDED_MAX_COMMENTS) warnings.push('xiaohongshu_truncated')
    if (parsed.totalFetched === 0) warnings.push('xiaohongshu_comments_empty')

    return {
      content: content ?? {
        platform: 'xiaohongshu',
        contentId: parseXiaohongshuNoteId(options.url) ?? 'unknown',
        url: options.url,
        title: '小红书笔记（详情接口未返回）',
        author: null,
        publishedAt: null,
        raw: {}
      },
      comments: sortedComments,
      totalFetched: parsed.totalFetched || countXhsComments(sortedComments),
      warnings,
      fetchStats: buildXhsFetchStats({
        sortMode, parentPagesFetched: commentPayloads.length, maxParentPages: scrollCap,
        replyRootsExpanded: expandedClicks, maxReplyRoots: replyClickCap, replyRequestsFetched: subPages.length,
        totalRequestsUsed: Math.max(1, 1 + commentPayloads.length + subPages.length),
        requestBudget: 1 + scrollCap + replyClickCap, comments: sortedComments
      })
    }
  } catch (error) {
    if (options.signal.aborted) throw collectorError('CANCELLED', '任务已取消')
    if (error && typeof error === 'object' && 'code' in error) throw error
    throw collectorError('PLATFORM_BLOCKED', `小红书页面加载失败：${error instanceof Error ? error.message : '未知错误'}`)
  } finally {
    options.signal.removeEventListener('abort', closeOnAbort)
    await closeAll()
    releaseLock?.()
  }
}
