import { existsSync } from 'node:fs'
import type { CommentSortMode } from '@goodnews/contracts'
import type { Browser, BrowserContext, Page, Response } from 'playwright-core'
import { buildPlaywrightFallbackOptions } from '../infra/net/native-browser.js'
import { asArray, asRecord, asString, collectorError } from './base.js'
import { findAwemeMeta, parseDouyinComment, type DouyinShareMeta } from './douyin.js'
import type { CollectedComment } from './types.js'

const COMMENT_LIST_PATH = '/aweme/v1/web/comment/list/'
const COMMENT_REPLY_PATH = '/aweme/v1/web/comment/list/reply/'
const AWEME_DETAIL_PATH = '/aweme/v1/web/aweme/detail/'
const EVAL_TIMEOUT_MS = 8_000

export const DOUYIN_STALLED_SENTINEL = '__douyin_stalled__'

export type DouyinBrowserFetchOptions = {
  awemeId: string
  maxComments: number
  includeReplies: boolean
  signal: AbortSignal
  sortMode?: CommentSortMode
  maxReplyRoots?: number
  maxReplyPagesPerRoot?: number
  cookie?: string
  profileDir?: string
  onRiskTriggered?: (reason: string) => void
}

export type DouyinBrowserFetchResult = {
  comments: CollectedComment[]
  warnings: string[]
  replyRootsExpanded: number
  replyRequestsFetched: number
  requestsUsed: number
  contentMeta?: DouyinShareMeta
}

async function jitterDelay(minMs: number, maxMs: number, signal: AbortSignal): Promise<void> {
  if (process.env.NODE_ENV === 'test' || signal.aborted) return
  const wait = minMs + Math.floor(Math.random() * Math.max(1, maxMs - minMs))
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, wait)
    signal.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
  })
}

function toDouyinPlaywrightCookies(header: string) {
  return header
    .split(';')
    .map((p) => p.trim())
    .map((p) => {
      const idx = p.indexOf('=')
      if (idx <= 0) return null
      return { name: p.slice(0, idx).trim(), value: p.slice(idx + 1).trim(), domain: '.douyin.com', path: '/', secure: true }
    })
    .filter((c): c is NonNullable<typeof c> => Boolean(c?.name && c.value))
}

async function applyStealth(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    try { Object.defineProperty(navigator, 'webdriver', { get: () => undefined }) } catch { /* 忽略只读环境 */ }
  })
}

async function openDouyinBrowserContext(
  options: DouyinBrowserFetchOptions
): Promise<{ context: BrowserContext; browser: Browser | null }> {
  const { chromium } = await import('playwright-core')
  const channels = ['chrome', 'msedge'] as const
  const headless = process.env.DOUYIN_HEADLESS !== '0'
  const persistentDir =
    options.profileDir && options.cookie && existsSync(options.profileDir) ? options.profileDir : undefined
  const launchOpts = buildPlaywrightFallbackOptions({
    headless,
    windowSize: { width: 1280, height: 900 },
    profileMode: Boolean(persistentDir)
  })

  // 仅在显式提供凭证/登录态时复用持久化 profile，避免访客态意外携带本地用户 Cookie
  if (persistentDir) {
    for (const channel of channels) {
      try {
        const context = await chromium.launchPersistentContext(persistentDir, { ...launchOpts, channel })
        await applyStealth(context)
        return { context, browser: null }
      } catch { /* 尝试下一个内核 */ }
    }
  }

  for (const channel of channels) {
    try {
      const browser = await chromium.launch({ ...launchOpts, channel })
      const context = await browser.newContext(headless ? { viewport: { width: 1280, height: 900 } } : { viewport: null })
      if (options.cookie) {
        const cookies = toDouyinPlaywrightCookies(options.cookie)
        if (cookies.length > 0) await context.addCookies(cookies)
      }
      await applyStealth(context)
      return { context, browser }
    } catch { /* 尝试下一个内核 */ }
  }
  throw collectorError('CAPABILITY_UNAVAILABLE', '未找到可用的 Chrome 或 Edge，无法启动抖音浏览器辅助采集')
}

async function assertNoDouyinCaptcha(page: Page, onRiskTriggered?: (reason: string) => void): Promise<void> {
  const blocked = await page
    .evaluate(() => {
      type DocLike = { querySelector: (s: string) => unknown; body?: { innerText?: string } }
      const g = globalThis as unknown as { document?: DocLike; location?: { href?: string } }
      const hasContainer = Boolean(g.document?.querySelector('#captcha_verify_container, .captcha_verify_container'))
      const text = g.document?.body?.innerText ?? ''
      return hasContainer || text.includes('请完成安全验证') || text.includes('滑动验证') || /captcha|verifycenter/i.test(g.location?.href ?? '')
    })
    .catch(() => false)

  if (blocked) {
    onRiskTriggered?.('抖音页面触发验证码容器或安全验证提示')
    throw collectorError('PLATFORM_BLOCKED', '抖音浏览器模式检测到安全验证，已立即熔断停机并进入 15 分钟冷却保护')
  }
}

type BrowserFetchRaw = typeof DOUYIN_STALLED_SENTINEL | { status: number; text: string }

/**
 * 参照 OpenCLI PR #2855：页面内 fetch + 8000ms STALLED 哨兵，防止验证码挂死 `page.evaluate`。
 */
export async function browserFetchDouyinJson(
  page: Page,
  urlPath: string,
  onRiskTriggered?: (reason: string) => void
): Promise<Record<string, unknown>> {
  const evalPromise = page.evaluate(
    async ({ path, timeoutMs, sentinel }) => {
      const fetchTask = fetch(path, { credentials: 'include' })
        .then(async (res) => ({ status: res.status, text: await res.text() }))
        .catch(() => ({ status: 0, text: '' }))
      const timeoutTask = new Promise<typeof sentinel>((resolve) => {
        setTimeout(() => resolve(sentinel), timeoutMs)
      })
      return Promise.race([fetchTask, timeoutTask])
    },
    { path: urlPath, timeoutMs: EVAL_TIMEOUT_MS, sentinel: DOUYIN_STALLED_SENTINEL }
  )

  const raw = (await Promise.race([
    evalPromise,
    new Promise<typeof DOUYIN_STALLED_SENTINEL>((resolve) => {
      setTimeout(() => resolve(DOUYIN_STALLED_SENTINEL), EVAL_TIMEOUT_MS + 1_500)
    })
  ])) as BrowserFetchRaw

  if (raw === DOUYIN_STALLED_SENTINEL) {
    onRiskTriggered?.('抖音浏览器请求超时挂起 (__douyin_stalled__)')
    throw collectorError('PLATFORM_BLOCKED', '抖音浏览器请求超时挂起（__douyin_stalled__），已立即停机并进入 15 分钟冷却保护')
  }
  if (raw.status === 429 || raw.status === 403 || !raw.text) {
    onRiskTriggered?.(`抖音浏览器接口返回异常状态 ${raw.status}`)
    throw collectorError('PLATFORM_BLOCKED', `抖音浏览器接口异常（HTTP ${raw.status}），已立即停机并进入 15 分钟冷却保护`)
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw.text)
  } catch {
    onRiskTriggered?.('抖音浏览器接口返回非 JSON 内容')
    throw collectorError('PLATFORM_BLOCKED', '抖音浏览器返回非 JSON 响应，可能触发风控')
  }

  const payload = asRecord(parsed)
  const statusCode = payload.status_code
  if (statusCode !== undefined && statusCode !== 0 && statusCode !== null) {
    onRiskTriggered?.(`抖音浏览器接口返回错误码 ${String(statusCode)}`)
    throw collectorError('PLATFORM_BLOCKED', `抖音浏览器接口拦截 (${String(statusCode)})：${asString(payload.status_msg, '未知错误')}`)
  }
  return payload
}

function appendParsedComments(
  rawList: unknown[],
  target: CollectedComment[],
  seen: Set<string>,
  maxComments: number,
  includeReplies: boolean
): void {
  for (const raw of rawList) {
    if (target.length >= maxComments) break
    const comment = parseDouyinComment(raw)
    if (!comment.platformCommentId || seen.has(comment.platformCommentId)) continue
    if (!includeReplies) comment.replies = []
    seen.add(comment.platformCommentId)
    target.push(comment)
  }
}

/**
 * 独立隔离浏览器补采抖音父热评与高赞楼中楼（限流间隔 2500-4500ms，遇验证码/超时零重试停机）。
 */
export async function fetchDouyinCommentsViaBrowser(
  options: DouyinBrowserFetchOptions
): Promise<DouyinBrowserFetchResult> {
  if (options.signal.aborted) throw collectorError('CANCELLED', '任务已取消')
  const { context, browser } = await openDouyinBrowserContext(options)
  const interceptedPayloads: Record<string, unknown>[] = []
  let interceptedMeta: DouyinShareMeta | null = null
  let interceptedRisk: string | null = null

  const onResponse = (response: Response) => {
    const url = response.url()
    if (url.includes(AWEME_DETAIL_PATH)) {
      void response
        .json()
        .then((json: unknown) => {
          const found = findAwemeMeta(json, options.awemeId)
          if (found && !interceptedMeta) interceptedMeta = found
        })
        .catch(() => undefined)
      return
    }
    if (!url.includes(COMMENT_LIST_PATH) || url.includes(COMMENT_REPLY_PATH)) return
    void response
      .json()
      .then((json: unknown) => {
        const rec = asRecord(json)
        if (rec.status_code !== undefined && rec.status_code !== 0 && rec.status_code !== null) {
          interceptedRisk = `抖音接口风控 (${String(rec.status_code)})`
          return
        }
        interceptedPayloads.push(rec)
      })
      .catch(() => undefined)
  }

  const closeOnAbort = () => {
    void context.close().catch(() => undefined)
    if (browser) void browser.close().catch(() => undefined)
  }
  options.signal.addEventListener('abort', closeOnAbort, { once: true })

  try {
    const page: Page = context.pages()[0] ?? (await context.newPage())
    page.on('response', onResponse)
    await page.goto(`https://www.douyin.com/video/${options.awemeId}`, { waitUntil: 'domcontentloaded', timeout: 45_000 })

    for (let i = 0; i < 6 && interceptedPayloads.length === 0 && !interceptedRisk; i += 1) {
      if (options.signal.aborted) throw collectorError('CANCELLED', '任务已取消')
      await page.waitForTimeout(350)
    }
    if (interceptedRisk) {
      options.onRiskTriggered?.(interceptedRisk)
      throw collectorError('PLATFORM_BLOCKED', `${interceptedRisk}，已立即停机冷却`)
    }
    await assertNoDouyinCaptcha(page, options.onRiskTriggered)

    const sortMode: CommentSortMode = options.sortMode ?? 'hot'
    const comments: CollectedComment[] = []
    const seen = new Set<string>()
    let requestsUsed = 0

    for (const payload of interceptedPayloads) {
      appendParsedComments(asArray(payload.comments), comments, seen, options.maxComments, options.includeReplies)
    }

    if (comments.length === 0) {
      requestsUsed += 1
      const listUrl = `${COMMENT_LIST_PATH}?aweme_id=${encodeURIComponent(options.awemeId)}&cursor=0&count=50&item_type=0&device_platform=webapp&aid=6383`
      const payload = await browserFetchDouyinJson(page, listUrl, options.onRiskTriggered)
      appendParsedComments(asArray(payload.comments), comments, seen, options.maxComments, options.includeReplies)
    }

    if (sortMode !== 'latest') {
      comments.sort((a, b) => b.likeCount + b.replyCount * 2 - (a.likeCount + a.replyCount * 2))
    }

    let replyRootsExpanded = 0
    let replyRequestsFetched = 0
    const rootCap = options.includeReplies ? Math.max(0, Math.min(5, Math.floor(options.maxReplyRoots ?? 5))) : 0

    if (rootCap > 0) {
      for (const root of comments.filter((c) => c.replyCount > 0).slice(0, rootCap)) {
        if (options.signal.aborted) break
        await assertNoDouyinCaptcha(page, options.onRiskTriggered)
        await jitterDelay(2_500, 4_500, options.signal)

        requestsUsed += 1
        const replyUrl = `${COMMENT_REPLY_PATH}?item_id=${encodeURIComponent(options.awemeId)}&comment_id=${encodeURIComponent(root.platformCommentId)}&cursor=0&count=50&item_type=0&device_platform=webapp&aid=6383`
        const replyPayload = await browserFetchDouyinJson(page, replyUrl, options.onRiskTriggered)
        replyRequestsFetched += 1

        const seenSub = new Set(root.replies.map((r) => r.platformCommentId))
        let added = 0
        for (const subRaw of asArray(replyPayload.comments)) {
          const sub = parseDouyinComment(subRaw, root.platformCommentId)
          if (!sub.platformCommentId || seenSub.has(sub.platformCommentId)) continue
          seenSub.add(sub.platformCommentId)
          root.replies.push(sub)
          added += 1
        }
        if (sortMode !== 'latest' && root.replies.length > 1) root.replies.sort((a, b) => b.likeCount - a.likeCount)
        if (added > 0 || root.replies.length > 0) replyRootsExpanded += 1
      }
    }

    return {
      comments,
      warnings: [],
      replyRootsExpanded,
      replyRequestsFetched,
      requestsUsed,
      ...(interceptedMeta ? { contentMeta: interceptedMeta } : {})
    }
  } catch (error) {
    if (options.signal.aborted) throw collectorError('CANCELLED', '任务已取消')
    if (error && typeof error === 'object' && 'code' in error) throw error
    throw collectorError('PLATFORM_BLOCKED', `抖音浏览器采集异常：${error instanceof Error ? error.message : '未知错误'}`)
  } finally {
    options.signal.removeEventListener('abort', closeOnAbort)
    await context.close().catch(() => undefined)
    if (browser) await browser.close().catch(() => undefined)
  }
}
