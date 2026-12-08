import { existsSync } from 'node:fs'
import type { CommentSortMode, ReviewFilter } from '@goodnews/contracts'
import type { Browser, BrowserContext, Page, Response, chromium as PlaywrightChromium } from 'playwright-core'
import {
  buildPlaywrightFallbackOptions,
  findBrowserExecutable,
  launchNativeBrowserCdp
} from '../infra/net/native-browser.js'
import { asArray, asRecord, asString, collectorError } from './base.js'
import {
  acquireBrowserProfileLock,
  prepareInteractiveProfileDir,
  waitForHumanGateClear,
  type BrowserGateState,
  type BrowserStageEvent
} from './browser-human-gate.js'
import type { CollectedComment } from './types.js'

const COMMENT_URL_MARKERS = [
  'pc_club_productPageComments',
  'productPageComments',
  'getCommentListWithCard',
  'commentList'
]
const AUTH_URL_RE = /passport\.jd\.com|plogin\.m\.jd\.com|\/new\/login\.aspx/i
const RISK_MARKER_RE = /risk_handler|安全验证|访问过于频繁|cfe\.m\.jd\.com\/privatedomain|jcap|verify\.jd\.com/i
const GUARDED_MAX_PAGES = 4

export type JdBrowserCaptureOptions = {
  url: string
  skuId: string
  maxPages?: number
  cookie?: string
  profileDir?: string
  sortMode?: CommentSortMode
  reviewFilter?: ReviewFilter
  interactive?: boolean
  signal: AbortSignal
  onRisk?: (reason: string) => void
  onStatus?: (event: BrowserStageEvent) => void
}

export type JdBrowserCaptureResult = {
  payloads: unknown[]
  domComments: CollectedComment[]
  title?: string
  pagesCaptured: number
  riskTriggered: boolean
  riskReason?: string
}

export type JdGateCheck = { kind: 'ok' | 'risk' | 'auth'; reason?: string }

const randomInt = (min: number, max: number): number =>
  min + Math.floor(Math.random() * Math.max(1, max - min + 1))

/** 解包京东 fetchJSON_comment98(...) JSONP 或纯 JSON 响应 */
export function unwrapJdJsonp(raw: string): unknown | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try { return JSON.parse(trimmed) } catch { return null }
  }
  const start = trimmed.indexOf('(')
  const end = trimmed.lastIndexOf(')')
  if (start > 0 && end > start) {
    try { return JSON.parse(trimmed.slice(start + 1, end).trim()) } catch { return null }
  }
  return null
}

/** 规范化京东新版 getCommentListWithCard（result.floors[].commentInfo）为 parseJdCommentPayload 可识别结构 */
export function normalizeJdCardPayload(raw: unknown): unknown {
  const root = asRecord(raw)
  if (asArray(root.comments).length > 0) return raw
  const result = Object.keys(asRecord(root.result)).length > 0 ? asRecord(root.result) : root
  if (asArray(result.comments).length > 0) return raw

  const floors = asArray(result.floors)
  if (floors.length === 0) return raw

  const comments: Record<string, unknown>[] = []
  for (const floor of floors) {
    const fRec = asRecord(floor)
    const entries: Record<string, unknown>[] = []
    if (Object.keys(asRecord(fRec.commentInfo)).length > 0) {
      entries.push(asRecord(fRec.commentInfo))
    } else if (Array.isArray(fRec.data)) {
      for (const item of fRec.data) {
        const dRec = asRecord(item)
        const nested = asRecord(dRec.commentInfo)
        entries.push(Object.keys(nested).length > 0 ? nested : dRec)
      }
    } else if (Object.keys(asRecord(asRecord(fRec.data).commentInfo)).length > 0) {
      entries.push(asRecord(asRecord(fRec.data).commentInfo))
    } else if (fRec.commentData || fRec.commentId) {
      entries.push(fRec)
    }

    for (const ci of entries) {
      const content = (asString(ci.commentData) || asString(ci.content)).trim()
      const after = asRecord(ci.afterUserComment)
      const repliesRaw = asArray(ci.subComments).length > 0 ? asArray(ci.subComments) : asArray(ci.replies)
      if (!content && Object.keys(after).length === 0 && repliesRaw.length === 0) continue

      const skuText = (asString(ci.productSpecifications) || asString(ci.productColor)).trim()
      comments.push({
        id: ci.commentId ?? ci.id,
        guid: ci.guid ?? ci.commentId ?? ci.id,
        content,
        creationTime: ci.commentDate ?? ci.creationTime,
        nickname: ci.userNickName ?? ci.nickname,
        userId: ci.userId ?? ci.userPin ?? ci.pin,
        userImageUrl: ci.userImgUrl ?? ci.userImageUrl,
        location: ci.location ?? ci.ipLocation,
        userLevel: ci.userLevel ?? ci.userLevelName,
        plusAvailable: ci.plusAvailable,
        score: ci.commentScore ?? ci.score,
        usefulVoteCount: ci.praiseCnt ?? ci.usefulVoteCount,
        replyCount: ci.replyCnt ?? ci.replyCount,
        referenceName: ci.referenceName ?? ci.wareName,
        ...(skuText ? { productColor: skuText } : {}),
        ...(asArray(ci.wareAttribute).length > 0 ? { wareAttribute: ci.wareAttribute } : {}),
        ...(Object.keys(after).length > 0 ? { afterUserComment: after } : {}),
        ...(repliesRaw.length > 0
          ? {
              replies: repliesRaw.map((r) => {
                const rr = asRecord(r)
                return {
                  id: rr.commentId ?? rr.id,
                  content: rr.commentData ?? rr.content,
                  nickname: rr.userNickName ?? rr.nickname,
                  userId: rr.userId ?? rr.userPin ?? rr.pin,
                  creationTime: rr.commentDate ?? rr.creationTime,
                  usefulVoteCount: rr.praiseCnt ?? rr.usefulVoteCount
                }
              })
            }
          : {})
      })
    }
  }

  if (comments.length === 0) return raw
  const summary = Object.keys(asRecord(result.productCommentSummary)).length > 0
    ? result.productCommentSummary
    : asRecord(result.commentSummary)
  const tags = asArray(result.hotCommentTagStatistics).length > 0
    ? result.hotCommentTagStatistics
    : asArray(result.commentTags)
  return {
    comments,
    productCommentSummary: summary,
    hotCommentTagStatistics: tags
  }
}

export function hasJdComments(payload: unknown): boolean {
  const rec = asRecord(payload)
  return (
    asArray(rec.comments).length > 0 ||
    asArray(asRecord(rec.result).comments).length > 0 ||
    asArray(asRecord(rec.data).comments).length > 0
  )
}

function isJdAuthPayload(payload: unknown, rawText: string): boolean {
  const rec = asRecord(payload)
  const code = rec.code !== undefined && rec.code !== null ? String(rec.code).trim() : ''
  if (code === '3') return true
  return /not\s*login|未登录|请先?登录/i.test(`${asString(rec.msg)} ${asString(rec.message)} ${rawText.slice(0, 400)}`)
}

/** 识别京东登录跳转与 risk_handler / 安全验证风控门；绝不尝试破解验证码。 */
export function detectJdGate(input: { url?: string; html?: string; text?: string }): JdGateCheck {
  const url = input.url ?? ''
  if (AUTH_URL_RE.test(url)) {
    return { kind: 'auth', reason: '京东跳转登录页（passport.jd.com），请先登录或使用「评价文本导入」' }
  }
  if (RISK_MARKER_RE.test(url)) return { kind: 'risk', reason: '页面命中京东风控拦截（risk_handler）' }
  if (RISK_MARKER_RE.test(`${input.text ?? ''}\n${input.html ?? ''}`)) {
    return { kind: 'risk', reason: '京东页面返回安全验证或访问过于频繁提示' }
  }
  return { kind: 'ok' }
}

export function toJdPlaywrightCookies(header: string) {
  return header
    .split(';')
    .map((p) => p.trim())
    .map((p) => {
      const idx = p.indexOf('=')
      if (idx <= 0) return null
      const name = p.slice(0, idx).trim()
      const value = p.slice(idx + 1).trim()
      return name && value ? { name, value, domain: '.jd.com', path: '/', secure: true } : null
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
}

async function applyStealth(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    try { Object.defineProperty(navigator, 'webdriver', { get: () => undefined }) } catch { /* ignore */ }
  })
}

async function openJdContext(
  chromium: typeof PlaywrightChromium,
  options: JdBrowserCaptureOptions
): Promise<{ context: BrowserContext; browser: Browser | null; close: () => Promise<void> }> {
  const channels = ['chrome', 'msedge'] as const
  const headless = options.interactive ? false : process.env.JD_HEADLESS !== '0'
  const persistentDir = options.interactive
    ? prepareInteractiveProfileDir(options.profileDir)
    : options.profileDir && existsSync(options.profileDir)
      ? options.profileDir
      : undefined

  if (
    options.interactive &&
    persistentDir &&
    process.env.NODE_ENV !== 'test' &&
    typeof chromium.connectOverCDP === 'function' &&
    findBrowserExecutable()
  ) {
    try {
      const session = await launchNativeBrowserCdp(chromium, {
        profileDir: persistentDir,
        windowSize: '1280,900',
        headless: false,
        useProxy: false
      })
      await applyStealth(session.context)
      return { context: session.context, browser: session.browser, close: session.close }
    } catch { /* 回退到 Playwright 内核通道 */ }
  }

  const launchOpts = buildPlaywrightFallbackOptions({
    headless,
    windowSize: { width: 1280, height: 900 },
    profileMode: Boolean(persistentDir)
  })

  if (persistentDir) {
    for (const channel of channels) {
      try {
        const context = await chromium.launchPersistentContext(persistentDir, { ...launchOpts, channel })
        await applyStealth(context)
        return { context, browser: null, close: async () => { await context.close().catch(() => undefined) } }
      } catch { /* next channel */ }
    }
    if (options.interactive && !options.cookie) {
      throw collectorError(
        'CAPABILITY_UNAVAILABLE',
        '未能启动 Chrome/Edge 持久化窗口（请确认已安装浏览器且没有其他采集窗口正在占用目录）'
      )
    }
  }

  if (!options.cookie && !options.interactive) {
    throw collectorError('AUTH_REQUIRED', '京东受限评论模式需要隔离浏览器登录态或 Cookie，也可改用默认轻量采集或「评价文本导入」')
  }

  for (const channel of channels) {
    try {
      const browser = await chromium.launch({ ...launchOpts, channel })
      const context = await browser.newContext(headless ? { viewport: { width: 1280, height: 900 } } : { viewport: null })
      if (options.cookie) {
        await context.addCookies(toJdPlaywrightCookies(options.cookie))
      }
      await applyStealth(context)
      return {
        context,
        browser,
        close: async () => {
          await context.close().catch(() => undefined)
          await browser.close().catch(() => undefined)
        }
      }
    } catch { /* next channel */ }
  }

  throw collectorError('CAPABILITY_UNAVAILABLE', '未找到可用的 Chrome 或 Edge，无法启动京东受限评价采集浏览器')
}

async function inspectJdPageGate(page: Page): Promise<JdGateCheck> {
  const probed = await page
    .evaluate(() => {
      const doc = (globalThis as unknown as {
        document?: { body?: { innerText?: string }; querySelector: (s: string) => unknown }
      }).document
      const text = (doc?.body?.innerText ?? '').slice(0, 1500)
      const hasLoginModal = Boolean(
        doc?.querySelector(
          'iframe[src*="passport"], iframe[src*="plogin"], .ui-dialog .login-box, #dialog_login, [class*="login-dialog"], [class*="loginModal"]'
        )
      )
      return { text, hasLoginModal }
    })
    .catch(() => ({ text: '', hasLoginModal: false }))
  if (probed.hasLoginModal) {
    return { kind: 'auth', reason: '检测到京东登录弹窗，请在浏览器窗口完成登录' }
  }
  return detectJdGate({ url: page.url(), text: probed.text })
}

function toBrowserGateState(gate: JdGateCheck): BrowserGateState {
  if (gate.kind === 'ok') return { kind: 'ok' }
  return {
    kind: gate.kind,
    reason: gate.reason ?? (gate.kind === 'risk' ? '请在浏览器窗口完成京东安全验证' : '请在浏览器窗口登录京东账号')
  }
}

async function clickFirstVisible(page: Page, patterns: RegExp[]): Promise<boolean> {
  for (const pattern of patterns) {
    const scoped = page
      .locator('[role="tab"], [role="button"], button, a, .tab-main li, .filter-list li, .comment-filter li')
      .filter({ hasText: pattern })
      .first()
    if ((await scoped.count().catch(() => 0)) > 0) {
      if (await scoped.click({ timeout: 2_500 }).then(() => true).catch(() => false)) return true
    }
    const loc = page.getByText(pattern).first()
    if ((await loc.count().catch(() => 0)) === 0) continue
    if (await loc.click({ timeout: 2_500 }).then(() => true).catch(() => false)) return true
  }
  return false
}

async function extractJdDomComments(page: Page, skuId: string): Promise<CollectedComment[]> {
  const items = await page
    .evaluate(() => {
      type ElLike = {
        getAttribute?: (name: string) => string | null
        querySelector?: (sel: string) => ElLike | null
        textContent?: string | null
      }
      const doc = (globalThis as unknown as { document?: { querySelectorAll: (s: string) => Iterable<ElLike> } }).document
      if (!doc) return [] as Array<{ id: string; text: string; sku: string; date: string; author: string; avatar: string; likes: string; ip: string; starClass: string }>
      const rows: Array<{ id: string; text: string; sku: string; date: string; author: string; avatar: string; likes: string; ip: string; starClass: string }> = []
      for (const node of Array.from(doc.querySelectorAll('.comment-item, [data-guid]')).slice(0, 30)) {
        const text = (node.querySelector?.('.comment-con')?.textContent ?? '').trim()
        if (!text) continue
        const avatarRaw = (node.querySelector?.('.user-info img, .u-pic img')?.getAttribute?.('src') ?? '').trim()
        rows.push({
          id: node.getAttribute?.('data-guid') ?? '',
          text,
          sku: (node.querySelector?.('.order-info span')?.textContent ?? '').trim(),
          date: (node.querySelector?.('.order-info span:last-child')?.textContent ?? '').trim(),
          author: (node.querySelector?.('.user-info, .u-name, [class*="user-name"]')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
          avatar: avatarRaw.startsWith('//') ? `https:${avatarRaw}` : avatarRaw,
          likes: (node.querySelector?.('.J-nice, .agree, .btn-agree, [class*="useful"]')?.textContent ?? '').trim(),
          ip: (node.querySelector?.('.ip-location, [class*="location"]')?.textContent ?? '').trim(),
          starClass: node.querySelector?.('.comment-star, [class*="star"]')?.getAttribute?.('class') ?? ''
        })
      }
      return rows
    })
    .catch(() => [] as Array<{ id: string; text: string; sku: string; date: string; author: string; avatar: string; likes: string; ip: string; starClass: string }>)

  return items.map((item, idx) => {
    const cleanDate = item.date.replace(/^[^\d]+/, '').replace(/[年/]/g, '-').replace(/月/g, '-').replace(/日/g, '').trim()
    const d = cleanDate ? new Date(cleanDate) : null
    const likeMatch = item.likes.match(/(\d+)/)
    const starMatch = item.starClass.match(/star(\d)/i)
    const ipClean = item.ip.replace(/^(?:IP\s*属地|来自|属地)\s*[:：]?\s*/i, '').trim() || null
    const score = starMatch?.[1] ? Number(starMatch[1]) : 0
    return {
      platformCommentId: item.id || `${skuId}:dom-${idx}`,
      parentPlatformCommentId: null,
      text: item.sku ? `[规格: ${item.sku}] ${item.text}` : item.text,
      likeCount: likeMatch?.[1] ? Number(likeMatch[1]) || 0 : 0,
      replyCount: 0,
      publishedAt: d && !Number.isNaN(d.getTime()) ? d.toISOString() : null,
      depth: 1,
      authorName: item.author || null,
      ...(item.avatar ? { authorAvatar: item.avatar } : {}),
      ...(ipClean ? { ipLocation: ipClean } : {}),
      ...(item.sku || score > 0 ? { authorMeta: { ...(item.sku ? { sku: item.sku } : {}), ...(score > 0 ? { score } : {}) } } : {}),
      replies: []
    }
  })
}

const GENERIC_JD_TITLE_RE = /^(?:京东\s*\(JD\.COM\)|京东|登录|安全验证|访问过于频繁|404)/i

export function cleanJdTitle(raw: string): string | undefined {
  const cleaned = raw
    .replace(/【[^】]*(?:图片|价格|品牌|评论|行情|报价|评测)[^】]*】/g, '')
    .replace(/\s*[-–—_]\s*京东.*$/i, '')
    .trim()
  if (!cleaned || GENERIC_JD_TITLE_RE.test(cleaned) || /正品低价、品质保障/.test(cleaned)) {
    return undefined
  }
  return cleaned
}

/** 京东受限评论浏览器被动抓包器：非交互模式遇 risk_handler 零重试即停并触发 2h 冷却；交互模式前置弹窗等待人工完成验证。 */
export async function captureJdReviewsInBrowser(
  options: JdBrowserCaptureOptions
): Promise<JdBrowserCaptureResult> {
  if (options.signal.aborted) throw collectorError('CANCELLED', '任务已取消')

  const releaseLock = options.interactive
    ? await acquireBrowserProfileLock(options.profileDir ?? 'jd-interactive', options.signal)
    : null
  const maxPages = Math.min(GUARDED_MAX_PAGES, Math.max(1, Math.floor(options.maxPages ?? 3)))

  let context: BrowserContext | null = null
  let browser: Browser | null = null
  let closeSession: (() => Promise<void>) | null = null
  let gateWaiting = false
  let authHintFromApi = false
  let didAutoAuthRedirect = false
  const payloads: unknown[] = []
  const pendingParses: Promise<void>[] = []
  let riskTriggered = false
  let riskReason = ''

  const triggerRisk = (reason: string) => {
    if (gateWaiting || riskTriggered) return
    riskTriggered = true
    riskReason = reason
    if (!options.interactive) options.onRisk?.(reason)
  }

  const onResponse = (response: Response) => {
    const url = response.url()
    if (RISK_MARKER_RE.test(url)) { triggerRisk('京东响应跳转 risk_handler 风控页'); return }
    if (!COMMENT_URL_MARKERS.some((m) => url.includes(m))) return
    if (response.status() === 403 || response.status() === 429) {
      triggerRisk(`京东评价接口返回 HTTP ${response.status()}`)
      return
    }
    const task = response.text().then((text) => {
      if (RISK_MARKER_RE.test(text)) { triggerRisk('京东评价响应包含安全验证/风控提示'); return }
      const parsed = unwrapJdJsonp(text)
      if (!parsed) return
      const normalized = normalizeJdCardPayload(parsed)
      if (isJdAuthPayload(parsed, text)) {
        authHintFromApi = true
        return
      }
      if (hasJdComments(normalized)) {
        payloads.push(normalized)
      }
    }).catch(() => undefined)
    pendingParses.push(task)
  }

  const closeAll = async () => {
    if (closeSession) {
      await closeSession().catch(() => undefined)
      closeSession = null
      return
    }
    await context?.close().catch(() => undefined)
    if (browser) await browser.close().catch(() => undefined)
  }
  const onAbort = () => { void closeAll() }

  try {
    const { chromium } = await import('playwright-core')
    const opened = await openJdContext(chromium, options)
    context = opened.context
    browser = opened.browser
    closeSession = opened.close
    context.on('page', (newPage) => { newPage.on('response', onResponse) })
    options.signal.addEventListener('abort', onAbort, { once: true })

    const resolveGate = async (initialGate: JdGateCheck, reopenReviewTab = false): Promise<JdGateCheck> => {
      if (initialGate.kind === 'ok' || !options.interactive) return initialGate
      gateWaiting = true
      try {
        await waitForHumanGateClear({
          page,
          initialState: toBrowserGateState(initialGate) as Exclude<BrowserGateState, { kind: 'ok' }>,
          inspect: async () => toBrowserGateState(await inspectJdPageGate(page)),
          signal: options.signal,
          onStatus: options.onStatus
        })
      } finally {
        gateWaiting = false
      }
      riskTriggered = false
      riskReason = ''
      if (!page.url().includes(options.skuId)) {
        await page.goto(options.url, { waitUntil: 'domcontentloaded', timeout: 45_000 })
        await page.waitForTimeout(randomInt(1_200, 1_900))
        if (reopenReviewTab) {
          await clickFirstVisible(page, [/商品评价/, /全部评价/, /评价\s*\d*/])
          await page.waitForTimeout(randomInt(1_100, 1_700))
        }
      }
      return inspectJdPageGate(page)
    }

    const page = context.pages()[0] ?? (await context.newPage())
    page.on('response', onResponse)
    options.onStatus?.({ message: '正在打开京东商品页…' })
    await page.goto(options.url, { waitUntil: 'domcontentloaded', timeout: 45_000 })
    await page.waitForTimeout(randomInt(1_200, 1_900))

    const initialGate = await resolveGate(await inspectJdPageGate(page))
    if (initialGate.kind === 'risk') {
      riskTriggered = false
      triggerRisk(initialGate.reason ?? '京东触发安全验证')
      throw collectorError('PLATFORM_BLOCKED', `京东触发安全验证（${riskReason}），已立即停机并进入 2 小时冷却`)
    }
    if (initialGate.kind === 'auth') {
      throw collectorError('AUTH_REQUIRED', initialGate.reason ?? '京东跳转登录页')
    }
    if (options.interactive && riskTriggered) {
      riskTriggered = false
      riskReason = ''
    }

    options.onStatus?.({ message: '正在切换并抓取商品评价…', needsHuman: false })
    const title = cleanJdTitle(await page.title().catch(() => ''))
    const openReviewSection = async () => {
      await clickFirstVisible(page, [/商品评价/, /全部评价/, /评价\s*\d*/])
      await page.waitForTimeout(randomInt(1_400, 2_200))
      if (payloads.length === 0) {
        await page.mouse.move(640, 480).catch(() => undefined)
        await page.mouse.wheel(0, randomInt(600, 950))
        await page.waitForTimeout(randomInt(1_000, 1_600))
      }
    }
    await openReviewSection()
    await Promise.allSettled(pendingParses)

    if (options.interactive && payloads.length === 0 && !didAutoAuthRedirect) {
      const hasUnauthPrompt =
        authHintFromApi ||
        (await page
          .evaluate(() => {
            const doc = (globalThis as unknown as {
              document?: { body?: { innerText?: string }; querySelectorAll: (s: string) => { length: number } }
            }).document
            if (!doc || doc.querySelectorAll('.comment-item').length > 0) return false
            return /你好，请登录|请登录后查看|请先登录/.test((doc.body?.innerText ?? '').slice(0, 1500))
          })
          .catch(() => false))
      if (hasUnauthPrompt) {
        didAutoAuthRedirect = true
        authHintFromApi = false
        await page.goto(
          `https://passport.jd.com/new/login.aspx?ReturnUrl=${encodeURIComponent(options.url)}`,
          { waitUntil: 'domcontentloaded', timeout: 45_000 }
        )
        const postAuthGate = await resolveGate(
          { kind: 'auth', reason: '京东评价需要登录后读取，请在浏览器窗口扫码或登录京东账号' },
          true
        )
        if (postAuthGate.kind === 'risk') {
          riskTriggered = false
          triggerRisk(postAuthGate.reason ?? '京东触发安全验证')
          throw collectorError('PLATFORM_BLOCKED', `京东触发安全验证（${riskReason}），已立即停机并进入 2 小时冷却`)
        }
        await openReviewSection()
      }
    }

    const filterClicks: Partial<Record<ReviewFilter, RegExp[]>> = {
      negative: [/差评/],
      append: [/追评/],
      with_media: [/晒图|视频晒单/]
    }
    if (options.reviewFilter && filterClicks[options.reviewFilter]) {
      await clickFirstVisible(page, filterClicks[options.reviewFilter]!)
      await page.waitForTimeout(randomInt(1_100, 1_700))
    }
    if (options.sortMode === 'latest') {
      await clickFirstVisible(page, [/时间排序/])
      await page.waitForTimeout(randomInt(1_100, 1_700))
    }

    let step = 0
    while (!options.signal.aborted && !riskTriggered && payloads.length < maxPages && step < maxPages) {
      let gate = await inspectJdPageGate(page)
      if (gate.kind !== 'ok' && options.interactive && payloads.length < maxPages) {
        gate = await resolveGate(gate, true)
        if (gate.kind === 'ok') continue
      }
      if (gate.kind === 'risk') { triggerRisk(gate.reason ?? '京东翻页命中风控校验'); break }
      if (gate.kind === 'auth') {
        if (payloads.length === 0) throw collectorError('AUTH_REQUIRED', gate.reason ?? '京东需要登录')
        break
      }
      const beforeCount = payloads.length
      const nextClicked = await clickFirstVisible(page, [/下一页/, /加载更多/, /查看更多评价/])
      if (!nextClicked) {
        await page.mouse.move(640, 480).catch(() => undefined)
        await page.mouse.wheel(0, randomInt(650, 1_050))
      }
      await page.waitForTimeout(randomInt(2_200, 3_800))
      step += 1
      if (payloads.length === beforeCount && !nextClicked) break
    }

    if (options.signal.aborted) throw collectorError('CANCELLED', '任务已取消')
    await Promise.allSettled(pendingParses)
    const domComments = !riskTriggered && payloads.length === 0 ? await extractJdDomComments(page, options.skuId) : []
    if (riskTriggered && payloads.length === 0 && domComments.length === 0) {
      throw collectorError('PLATFORM_BLOCKED', `京东触发风控保护（${riskReason || 'risk_handler'}），已立即停机并进入 2 小时冷却`)
    }
    return {
      payloads,
      domComments,
      ...(title ? { title } : {}),
      pagesCaptured: payloads.length,
      riskTriggered,
      ...(riskReason ? { riskReason } : {})
    }
  } catch (error) {
    if (options.signal.aborted) throw collectorError('CANCELLED', '任务已取消')
    if (error && typeof error === 'object' && 'code' in error) throw error
    throw collectorError('PLATFORM_BLOCKED', `京东受限浏览器采集失败：${error instanceof Error ? error.message : '未知错误'}`)
  } finally {
    options.signal.removeEventListener('abort', onAbort)
    await closeAll()
    releaseLock?.()
  }
}
