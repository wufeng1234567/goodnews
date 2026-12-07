import { existsSync } from 'node:fs'
import type { CommentFetchStats, CommentSortMode, XhsCollectMode } from '@goodnews/contracts'
import type { BrowserContext, Page, Response, chromium as PlaywrightChromium } from 'playwright-core'
import type { CollectedComment, CollectedContent } from './types.js'
import { asArray, asRecord, asString, collectorError } from './base.js'
import {
  buildXhsFetchStats,
  countXhsComments,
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

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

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

  const noteId =
    asString(note.note_id) || asString(note.id) || parseXiaohongshuNoteId(sourceUrl) || ''
  if (!noteId) return null

  const user = asRecord(note.user)
  const desc = asString(note.desc)
  const firstLine = desc.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? ''
  const title =
    asString(note.display_title) || asString(note.title) || firstLine || `小红书笔记 ${noteId}`

  return {
    platform: 'xiaohongshu',
    contentId: noteId,
    url: sourceUrl,
    title: title.slice(0, 300),
    author: asString(user.nickname) || asString(user.name) || null,
    publishedAt: toXhsIso(note.time, 'ms') ?? toXhsIso(note.create_time, 's'),
    raw: note
  }
}

function parseCommentRecord(
  raw: Record<string, unknown>,
  depth: number,
  parentId: string | null
): CollectedComment | null {
  const id = asString(raw.id) || asString(raw.comment_id)
  if (!id) return null

  return {
    platformCommentId: id,
    parentPlatformCommentId: parentId,
    text: asString(raw.content),
    likeCount: parseXhsCount(raw.like_count),
    replyCount: parseXhsCount(raw.sub_comment_count ?? raw.reply_count),
    publishedAt: toXhsIso(raw.create_time, 's'),
    depth,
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
        if (Number(record.sub_comment_has_more) === 1) repliesIncomplete = true
        for (const subEntry of asArray(record.sub_comments)) {
          const reply = parseCommentRecord(
            asRecord(subEntry),
            1,
            primary.platformCommentId
          )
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
    if (data.has_more === true || Number(data.has_more) === 1) hasMore.add(page.rootId)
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
  onProgress?: (fetched: number) => void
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

async function openContext(
  chromium: typeof PlaywrightChromium,
  options: XiaohongshuFetchOptions
): Promise<BrowserContext> {
  const channels = ['chrome', 'msedge'] as const
  const launchOptions = {
    headless: process.env.XHS_HEADLESS !== '0',
    viewport: { width: 1280, height: 900 },
    userAgent: DEFAULT_UA,
    args: ['--disable-blink-features=AutomationControlled']
  }

  if (options.profileDir && existsSync(options.profileDir)) {
    for (const channel of channels) {
      try {
        const context = await chromium.launchPersistentContext(options.profileDir, {
          ...launchOptions,
          channel
        })
        await applyAntiDetectStealth(context)
        return context
      } catch {
        // 尝试下一个内核
      }
    }
  }

  if (!options.cookie) {
    throw collectorError(
      'AUTH_REQUIRED',
      '受限评论模式未找到小红书小号登录态，建议直接切回默认免登录正文模式或使用「评价文本导入」'
    )
  }

  for (const channel of channels) {
    try {
      const browser = await chromium.launch({ ...launchOptions, channel })
      const context = await browser.newContext({ userAgent: DEFAULT_UA })
      await context.addCookies(toXhsPlaywrightCookies(options.cookie))
      await applyAntiDetectStealth(context)
      return context
    } catch {
      // 尝试下一个内核
    }
  }

  throw collectorError(
    'CAPABILITY_UNAVAILABLE',
    '未找到可用的 Chrome 或 Edge，无法启动小红书采集浏览器'
  )
}

async function clickNextReplyExpander(page: Page): Promise<boolean> {
  const numbered = page.getByText(/展开\s*\d+\s*条回复/)
  const more = page.getByText(/展开更多回复|查看更多回复/)
  const target =
    (await numbered.count()) > 0
      ? numbered.first()
      : (await more.count()) > 0
        ? more.first()
        : null
  if (!target) return false

  await target.scrollIntoViewIfNeeded().catch(() => undefined)
  const responsePromise = page
    .waitForResponse((response) => response.url().includes('/comment/sub/page'), {
      timeout: 5_000
    })
    .catch(() => null)

  const clicked = await target
    .click({ timeout: 3_000 })
    .then(() => true)
    .catch(() => false)
  if (!clicked) return false

  const response = await responsePromise
  if (!response) {
    await target
      .locator('xpath=..')
      .click({ timeout: 2_000 })
      .catch(() => undefined)
  }
  await page.waitForTimeout(randomInt(1_800, 3_200))
  return true
}

/** 受限保护下最多点击 maxClicks 次展开楼中楼（上限 6 次，间隔 1.8~3.2s），严控接口频次防止触发 300013。 */
async function expandGuardedReplyButtons(
  page: Page,
  signal: AbortSignal,
  isRiskTriggered: () => boolean,
  maxClicks: number
): Promise<number> {
  let clicked = 0
  while (!signal.aborted && !isRiskTriggered() && clicked < maxClicks) {
    if (page.url().includes('website-login/error')) break
    const ok = await clickNextReplyExpander(page)
    if (!ok) break
    clicked += 1
  }
  return clicked
}

async function readNoteFromState(
  page: Page,
  noteId: string | null
): Promise<Record<string, unknown> | null> {
  return page
    .evaluate((targetId) => {
      type NoteLike = {
        note_id?: string
        display_title?: string
        title?: string
        desc?: string
        time?: number
        user?: { nickname?: string }
        __v_isRef?: boolean
        _rawValue?: NoteLike
        _value?: NoteLike
      }
      const scope = globalThis as unknown as {
        __INITIAL_STATE__?: {
          note?: { noteDetailMap?: Record<string, { note?: NoteLike }> }
        }
      }

      const map = scope.__INITIAL_STATE__?.note?.noteDetailMap
      if (!map) return null

      const preferred = targetId ? map[targetId] : undefined
      const entries = preferred ? [preferred, ...Object.values(map)] : Object.values(map)

      for (const entry of entries) {
        const raw = entry?.note
        if (!raw) continue
        const note = raw.__v_isRef ? (raw._rawValue ?? raw._value) : raw
        if (!note) continue
        if (!note.note_id && !note.display_title && !note.desc) continue
        return {
          note_id: note.note_id ?? targetId ?? null,
          display_title: note.display_title ?? null,
          title: note.title ?? null,
          desc: note.desc ?? null,
          time: note.time ?? null,
          user: { nickname: note.user?.nickname ?? null }
        }
      }
      return null
    }, noteId)
    .catch(() => null)
}

export async function fetchXiaohongshuNote(
  options: XiaohongshuFetchOptions
): Promise<XiaohongshuFetchResult> {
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
        sortMode,
        parentPagesFetched: comments.length > 0 ? 1 : 0,
        maxParentPages: 1,
        replyRootsExpanded: 0,
        maxReplyRoots: 0,
        replyRequestsFetched: 0,
        totalRequestsUsed: 1,
        requestBudget: 1,
        comments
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

  // 先尝试零登录提取正文作为基础底座，减少对登录态 /feed 接口依赖
  const publicFallback = await fetchPublicFn(options.url, options.signal).catch(() => null)

  const safeMax = Math.min(
    options.maxComments > 0 ? options.maxComments : GUARDED_MAX_COMMENTS,
    GUARDED_MAX_COMMENTS
  )
  const scrollCap = Math.min(
    GUARDED_MAX_SCROLL_LOOPS,
    Math.max(1, Math.floor(options.maxParentPages ?? GUARDED_MAX_SCROLL_LOOPS))
  )
  const replyClickCap = options.includeReplies
    ? Math.min(
        GUARDED_MAX_REPLY_CLICKS,
        Math.max(0, Math.floor(options.maxReplyRoots ?? GUARDED_MAX_REPLY_CLICKS))
      )
    : 0

  const { chromium } = await import('playwright-core')
  const context = await openContext(chromium, options)
  const feedPayloads: unknown[] = []
  const commentPayloads: unknown[] = []
  const subPages: XiaohongshuSubPage[] = []
  let riskTriggered = false
  let riskReason = ''

  const collect = (response: Response) => {
    const url = response.url()
    const isFeed = url.includes(FEED_ENDPOINT)
    const isComment = COMMENT_ENDPOINTS.some((endpoint) => url.includes(endpoint))
    const isSubComment = SUB_COMMENT_ENDPOINTS.some((endpoint) => url.includes(endpoint))
    if (!isFeed && !isComment && !isSubComment) return

    void response
      .json()
      .then((payload: unknown) => {
        const risk = isXiaohongshuRiskPayload(payload)
        if (risk.blocked) {
          riskTriggered = true
          riskReason = risk.message || '小红书触发 300013 风控拦截'
          recordXiaohongshuRiskCooldown(riskReason)
          return
        }
        if (isFeed) {
          feedPayloads.push(payload)
          return
        }
        if (isSubComment) {
          let rootId = ''
          try {
            rootId = new URL(url).searchParams.get('root_comment_id') ?? ''
          } catch {
            rootId = ''
          }
          subPages.push({ rootId, payload })
          return
        }
        commentPayloads.push(payload)
      })
      .catch(() => undefined)
  }

  const closeOnAbort = () => {
    void context.close().catch(() => undefined)
  }
  options.signal.addEventListener('abort', closeOnAbort, { once: true })

  try {
    const page: Page = context.pages()[0] ?? (await context.newPage())
    page.on('response', collect)

    await page.goto(options.url, { waitUntil: 'domcontentloaded', timeout: 45_000 })

    for (let attempt = 0; attempt < 16 && feedPayloads.length === 0 && !riskTriggered; attempt += 1) {
      if (options.signal.aborted) throw collectorError('CANCELLED', '任务已取消')
      await page.waitForTimeout(400)
    }

    const currentUrl = page.url().toLowerCase()
    if (LOGIN_MARKERS.some((marker) => currentUrl.includes(marker))) {
      if (currentUrl.includes('captcha') || currentUrl.includes('verify') || currentUrl.includes('error')) {
        recordXiaohongshuRiskCooldown('页面跳转安全校验/验证码')
        throw collectorError(
          'PLATFORM_BLOCKED',
          '小红书弹出安全验证，已立即熔断停机并冷却 6 小时保护账号；请勿强行重试'
        )
      }
      throw collectorError(
        'AUTH_REQUIRED',
        '小红书登录态已失效或未登录，建议切回免登录正文模式或使用「评价文本导入」'
      )
    }

    let loops = 0
    let lastCount = -1
    let idleRounds = 0

    while (
      !options.signal.aborted &&
      !riskTriggered &&
      loops < scrollCap &&
      !page.url().includes('website-login/error')
    ) {
      const parsed = parseXiaohongshuComments(
        commentPayloads,
        safeMax,
        options.includeReplies
      )
      options.onProgress?.(parsed.totalFetched)
      if (parsed.totalFetched >= safeMax) break

      if (parsed.totalFetched === lastCount) idleRounds += 1
      else {
        idleRounds = 0
        lastCount = parsed.totalFetched
      }
      if (idleRounds >= 3) break

      const pageResponse = page
        .waitForResponse(
          (response) => response.url().includes('/api/sns/web/v2/comment/page'),
          { timeout: 2_500 }
        )
        .catch(() => null)
      await page.mouse.wheel(0, randomInt(550, 900))
      await pageResponse
      await page.waitForTimeout(randomInt(2_200, 4_000))

      loops += 1
    }

    if (options.signal.aborted) throw collectorError('CANCELLED', '任务已取消')

    let expandedClicks = 0
    if (options.includeReplies && replyClickCap > 0 && !riskTriggered) {
      expandedClicks = await expandGuardedReplyButtons(
        page,
        options.signal,
        () => riskTriggered,
        replyClickCap
      )
      await page.waitForTimeout(1_200)
    }

    const stateNote = await readNoteFromState(page, parseXiaohongshuNoteId(options.url))
    if (stateNote) feedPayloads.push({ data: { note: stateNote } })

    const content = parseXiaohongshuContent(feedPayloads, options.url) ?? publicFallback?.content ?? null
    const parsed = parseXiaohongshuComments(
      commentPayloads,
      safeMax,
      options.includeReplies
    )

    if (options.includeReplies && subPages.length > 0) {
      const subParsed = parseXiaohongshuSubComments(subPages)
      const merged = mergeSubComments(parsed.comments, subParsed.replies, safeMax)
      parsed.totalFetched = countXhsComments(parsed.comments)
      if (merged.truncated) parsed.truncated = true
      options.onProgress?.(parsed.totalFetched)
    }
    const sortedComments = sortXhsCommentsForMode(parsed.comments, sortMode)

    if (riskTriggered && parsed.totalFetched === 0) {
      throw collectorError(
        'PLATFORM_BLOCKED',
        `小红书触发风控保护（${riskReason || '300013'}），已立即停机并进入 6 小时冷却`
      )
    }

    const repliesIncomplete =
      options.includeReplies &&
      parsed.comments.some((comment) => comment.replyCount > comment.replies.length)
    const subCommentsBlocked = riskTriggered || page.url().includes('website-login/error')

    if (!content && parsed.totalFetched === 0) {
      throw collectorError(
        'EMPTY_RESULT',
        '没有从页面捕获到小红书笔记数据，可能被风控拦截或链接缺少 xsec_token'
      )
    }

    const warnings: string[] = []
    if (!content) warnings.push('xiaohongshu_detail_unavailable')
    if (riskTriggered) warnings.push('xiaohongshu_risk_cooldown')
    if (subCommentsBlocked) warnings.push('xiaohongshu_sub_comments_blocked')
    if (parsed.repliesIncomplete || repliesIncomplete) warnings.push('xiaohongshu_replies_partial')
    if (parsed.truncated || options.maxComments > GUARDED_MAX_COMMENTS) warnings.push('xiaohongshu_truncated')
    if (parsed.totalFetched === 0) warnings.push('xiaohongshu_comments_empty')

    return {
      content:
        content ??
        {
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
        sortMode,
        parentPagesFetched: commentPayloads.length,
        maxParentPages: scrollCap,
        replyRootsExpanded: expandedClicks,
        maxReplyRoots: replyClickCap,
        replyRequestsFetched: subPages.length,
        totalRequestsUsed: Math.max(1, 1 + commentPayloads.length + subPages.length),
        requestBudget: 1 + scrollCap + replyClickCap,
        comments: sortedComments
      })
    }
  } catch (error) {
    if (options.signal.aborted) throw collectorError('CANCELLED', '任务已取消')
    if (error && typeof error === 'object' && 'code' in error) throw error
    throw collectorError(
      'PLATFORM_BLOCKED',
      `小红书页面加载失败：${error instanceof Error ? error.message : '未知错误'}`
    )
  } finally {
    options.signal.removeEventListener('abort', closeOnAbort)
    await context.close().catch(() => undefined)
  }
}
