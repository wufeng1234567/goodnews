import { existsSync } from 'node:fs'
import type { BrowserContext, Page, Response, chromium as PlaywrightChromium } from 'playwright-core'
import type { CollectedComment, CollectedContent } from './types.js'
import { asArray, asRecord, asString, collectorError } from './base.js'

const NOTE_PATTERNS = [/\/explore\/([0-9a-zA-Z]+)/, /\/discovery\/item\/([0-9a-zA-Z]+)/]
const FEED_ENDPOINT = '/api/sns/web/v1/feed'
const COMMENT_ENDPOINTS = ['/api/sns/web/v2/comment/page', '/api/sns/web/v1/comment/page']
const LOGIN_MARKERS = ['/login', 'website-login', 'passport', 'captcha', 'verify']

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

export function isXiaohongshuUrl(input: string): boolean {
  return /https?:\/\/(?:www\.)?xiaohongshu\.com\//i.test(input) || /xhslink\.com/i.test(input)
}

export function parseXiaohongshuNoteId(input: string): string | null {
  for (const pattern of NOTE_PATTERNS) {
    const match = input.match(pattern)
    if (match?.[1]) return match[1]
  }
  return null
}

export function parseXiaohongshuXsecToken(input: string): string | null {
  try {
    return new URL(input).searchParams.get('xsec_token')
  } catch {
    return null
  }
}

function parseCount(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  const text = String(value ?? '').trim()
  if (!text) return 0
  const wan = text.match(/^([\d.]+)\s*(?:万|w)/i)
  if (wan?.[1]) return Math.round(Number(wan[1]) * 10_000) || 0
  const numeric = Number(text.replace(/[,+\s]/g, ''))
  return Number.isFinite(numeric) ? numeric : 0
}

function toIso(value: unknown, unit: 'ms' | 's'): string | null {
  const numeric = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(numeric) || numeric <= 0) return null
  const ms = unit === 'ms' ? numeric : numeric * 1000
  if (ms < 1_000_000_000_000) return null
  return new Date(ms).toISOString()
}

function findNoteCard(payloads: unknown[]): Record<string, unknown> | null {
  for (const payload of payloads) {
    const data = asRecord(asRecord(payload).data)
    for (const item of asArray(data.items)) {
      const card = asRecord(asRecord(item).note_card)
      if (Object.keys(card).length > 0) return card
    }
    const note = asRecord(data.note)
    if (Object.keys(note).length > 0) return note
  }
  return null
}

export function parseXiaohongshuContent(payloads: unknown[], sourceUrl: string): CollectedContent | null {
  const note = findNoteCard(payloads)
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
    publishedAt: toIso(note.time, 'ms') ?? toIso(note.create_time, 's'),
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
    likeCount: parseCount(raw.like_count),
    replyCount: parseCount(raw.sub_comment_count ?? raw.reply_count),
    publishedAt: toIso(raw.create_time, 's'),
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

export type XiaohongshuFetchOptions = {
  url: string
  maxComments: number
  includeReplies: boolean
  signal: AbortSignal
  cookie?: string
  profileDir?: string
  onProgress?: (fetched: number) => void
}

export type XiaohongshuFetchResult = {
  content: CollectedContent
  comments: CollectedComment[]
  totalFetched: number
  warnings: string[]
}

function toPlaywrightCookies(header: string) {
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

async function openContext(
  chromium: typeof PlaywrightChromium,
  options: XiaohongshuFetchOptions
): Promise<BrowserContext> {
  const channels = ['chrome', 'msedge'] as const
  const launchOptions = {
    headless: process.env.XHS_HEADLESS !== '0',
    viewport: { width: 1280, height: 900 },
    userAgent: DEFAULT_UA
  }

  if (options.profileDir && existsSync(options.profileDir)) {
    for (const channel of channels) {
      try {
        return await chromium.launchPersistentContext(options.profileDir, {
          ...launchOptions,
          channel
        })
      } catch {
        // 尝试下一个内核
      }
    }
  }

  if (!options.cookie) {
    throw collectorError(
      'AUTH_REQUIRED',
      '未找到小红书登录态，请先在设置页完成小红书登录后再采集'
    )
  }

  for (const channel of channels) {
    try {
      const browser = await chromium.launch({ ...launchOptions, channel })
      const context = await browser.newContext()
      await context.addCookies(toPlaywrightCookies(options.cookie))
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

function countComments(comments: CollectedComment[]): number {
  return comments.reduce((sum, comment) => sum + 1 + comment.replies.length, 0)
}

/**
 * 小红书笔记详情现在由 SSR 注入到 __INITIAL_STATE__.note.noteDetailMap，
 * 不再每次都走 /api/sns/web/v1/feed。这里只读取页面内存中的 JSON 状态，
 * 不做任何 DOM 文本提取。
 */
async function readNoteFromState(page: Page): Promise<Record<string, unknown> | null> {
  return page
    .evaluate(() => {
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

      for (const entry of Object.values(map)) {
        const raw = entry?.note
        if (!raw) continue
        const note = raw.__v_isRef ? (raw._rawValue ?? raw._value) : raw
        if (!note) continue
        return {
          note_id: note.note_id ?? null,
          display_title: note.display_title ?? null,
          title: note.title ?? null,
          desc: note.desc ?? null,
          time: note.time ?? null,
          user: { nickname: note.user?.nickname ?? null }
        }
      }
      return null
    })
    .catch(() => null)
}

export async function fetchXiaohongshuNote(
  options: XiaohongshuFetchOptions
): Promise<XiaohongshuFetchResult> {
  if (options.signal.aborted) throw collectorError('CANCELLED', '任务已取消')

  const { chromium } = await import('playwright-core')
  const context = await openContext(chromium, options)
  const feedPayloads: unknown[] = []
  const commentPayloads: unknown[] = []

  const collect = (response: Response) => {
    const url = response.url()
    const isFeed = url.includes(FEED_ENDPOINT)
    const isComment = COMMENT_ENDPOINTS.some((endpoint) => url.includes(endpoint))
    if (!isFeed && !isComment) return

    void response
      .json()
      .then((payload: unknown) => {
        if (isFeed) feedPayloads.push(payload)
        else commentPayloads.push(payload)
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

    for (let attempt = 0; attempt < 20 && feedPayloads.length === 0; attempt += 1) {
      if (options.signal.aborted) throw collectorError('CANCELLED', '任务已取消')
      await page.waitForTimeout(500)
    }

    const currentUrl = page.url().toLowerCase()
    if (LOGIN_MARKERS.some((marker) => currentUrl.includes(marker))) {
      throw collectorError(
        'AUTH_REQUIRED',
        '小红书登录态已失效或未登录，请先在设置页重新登录后再采集'
      )
    }

    const maxLoops =
      options.maxComments <= 100 ? 14 : Math.min(500, 14 + Math.floor(options.maxComments / 5))
    let loops = 0
    let lastCount = -1
    let idleRounds = 0

    while (!options.signal.aborted && loops < maxLoops) {
      const parsed = parseXiaohongshuComments(
        commentPayloads,
        options.maxComments,
        options.includeReplies
      )
      options.onProgress?.(parsed.totalFetched)
      if (parsed.totalFetched >= options.maxComments) break

      if (parsed.totalFetched === lastCount) idleRounds += 1
      else {
        idleRounds = 0
        lastCount = parsed.totalFetched
      }
      if (idleRounds >= 4) break

      await page.mouse.wheel(0, 900)
      await page.waitForTimeout(800)
      loops += 1
    }

    if (options.signal.aborted) throw collectorError('CANCELLED', '任务已取消')
    await page.waitForTimeout(1_200)

    const stateNote = await readNoteFromState(page)
    if (stateNote) feedPayloads.push({ data: { note: stateNote } })

    const content = parseXiaohongshuContent(feedPayloads, options.url)
    const parsed = parseXiaohongshuComments(
      commentPayloads,
      options.maxComments,
      options.includeReplies
    )

    if (!content && parsed.totalFetched === 0) {
      throw collectorError(
        'EMPTY_RESULT',
        '没有从页面 API 捕获到小红书笔记数据，可能被风控拦截或链接缺少 xsec_token，请重新复制完整分享链接'
      )
    }

    const warnings: string[] = []
    if (!content) warnings.push('xiaohongshu_detail_unavailable')
    if (parsed.repliesIncomplete) warnings.push('xiaohongshu_replies_partial')
    if (parsed.truncated) warnings.push('xiaohongshu_truncated')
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
      comments: parsed.comments,
      totalFetched: parsed.totalFetched || countComments(parsed.comments),
      warnings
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
