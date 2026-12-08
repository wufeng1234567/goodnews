import { existsSync } from 'node:fs'
import type { CommentSortMode, ReviewFilter } from '@goodnews/contracts'
import type { Browser, BrowserContext, Locator, Page, Response, chromium as PlaywrightChromium } from 'playwright-core'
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
import {
  cleanJdTitle,
  detectJdGate,
  extractJdDefaultGoodNote,
  extractJdDomComments,
  extractJdImages,
  extractJdMaxPage,
  hasJdComments,
  isJdAuthPayload,
  isJdCommentResponse,
  isJdPreviewOnlyResponse,
  normalizeJdCardPayload,
  parseJdRequestBodyMeta,
  RISK_MARKER_RE,
  toJdPlaywrightCookies,
  unwrapJdJsonp,
  type JdGateCheck
} from './jd-browser-parse.js'
import type { CollectedComment } from './types.js'

export {
  cleanJdTitle,
  detectJdGate,
  extractJdDefaultGoodNote,
  extractJdImages,
  extractJdMaxPage,
  hasJdComments,
  isJdCommentResponse,
  normalizeJdCardPayload,
  parseJdRequestBodyMeta,
  toJdPlaywrightCookies,
  unwrapJdJsonp,
  type JdGateCheck
}

const GUARDED_MAX_PAGES = 25

export type JdBrowserCaptureOptions = {
  url: string
  skuId: string
  maxPages?: number
  maxComments?: number
  cookie?: string
  profileDir?: string
  sortMode?: CommentSortMode
  reviewFilter?: ReviewFilter
  interactive?: boolean
  signal: AbortSignal
  onRisk?: (reason: string) => void
  onStatus?: (event: BrowserStageEvent) => void
  onProgress?: (fetched: number) => void
}

export type JdBrowserCaptureResult = {
  payloads: unknown[]
  domComments: CollectedComment[]
  title?: string
  defaultGoodNote?: string
  pagesCaptured: number
  riskTriggered: boolean
  riskReason?: string
}

const randomInt = (min: number, max: number): number =>
  min + Math.floor(Math.random() * Math.max(1, max - min + 1))

function extractNormalizedKeys(normalized: unknown): string[] {
  const rec = asRecord(normalized)
  const arr = asArray(rec.comments).length > 0 ? asArray(rec.comments) : asArray(asRecord(rec.result).comments)
  return arr.map((item, idx) => {
    const c = asRecord(item)
    const rawId = c.id ?? c.guid
    if (rawId !== undefined && rawId !== null && String(rawId).trim()) return `id:${String(rawId).trim()}`
    const content = asString(c.content).trim()
    const nick = asString(c.nickname).trim()
    return content || nick ? `txt:${nick}::${content.slice(0, 60)}` : `idx:${idx}`
  })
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

async function clickFirstVisible(
  root: Page | Locator,
  patterns: RegExp[],
  fallbackTextLookup = true
): Promise<boolean> {
  for (const pattern of patterns) {
    const scoped = root
      .locator('#detail .tab-main li, [clstag*="shangpinpingjia"], [role="tab"], [role="button"], button, a, .tab-main li, .filter-list li, .comment-filter li')
      .filter({ hasText: pattern })
      .first()
    if ((await scoped.count().catch(() => 0)) > 0) {
      if (await scoped.click({ timeout: 2_500 }).then(() => true).catch(() => false)) return true
    }
    if (!fallbackTextLookup) continue
    const loc = root.getByText(pattern).first()
    if ((await loc.count().catch(() => 0)) === 0) continue
    if (await loc.click({ timeout: 2_500 }).then(() => true).catch(() => false)) return true
  }
  return false
}

type ModalScrollResult = { moved: boolean; atBottom: boolean; hasFoldBtn: boolean; hasListEnd: boolean }

async function scrollJdRateModal(page: Page): Promise<ModalScrollResult> {
  const modalBox = await page.locator('#rateList').first().boundingBox().catch(() => null)
  const stepScroll = async (ratio: number) =>
    page
      .evaluate((r) => {
        type ElScroll = { scrollTop: number; scrollHeight: number; clientHeight: number; dispatchEvent: (ev: Event) => boolean; offsetParent?: unknown; textContent?: string | null }
        type DocLike = { querySelector: (s: string) => ElScroll | null; querySelectorAll: (s: string) => Iterable<ElScroll> }
        const doc = (globalThis as unknown as { document?: DocLike }).document
        if (!doc) return { moved: false, atBottom: true, hasFoldBtn: false, hasListEnd: false }
        let container = doc.querySelector('#rateList [class*="rateListContainer"]')
        if (!container) {
          for (const el of Array.from(doc.querySelectorAll('#rateList *'))) {
            if (el.scrollHeight > el.clientHeight + 40) { container = el; break }
          }
        }
        const foldBtn = doc.querySelector('#rateList [class*="foldComment"] [class*="hoverContent"]')
        const listEndNode = doc.querySelector('#rateList [class*="foldComment"] [class*="content"]')
        const hasFoldBtn = Boolean(foldBtn && foldBtn.offsetParent !== null)
        const hasListEnd = !hasFoldBtn && Boolean(listEndNode && listEndNode.offsetParent !== null)
        if (!container) return { moved: false, atBottom: true, hasFoldBtn, hasListEnd }
        const before = container.scrollTop
        const maxTop = Math.max(0, container.scrollHeight - container.clientHeight)
        const target = r >= 1 ? container.scrollHeight : Math.min(maxTop, Math.max(before + 400, Math.round(maxTop * r)))
        container.scrollTop = target
        container.dispatchEvent(new Event('scroll', { bubbles: true }))
        return {
          moved: container.scrollTop > before,
          atBottom: container.scrollTop + container.clientHeight >= container.scrollHeight - 24,
          hasFoldBtn,
          hasListEnd
        }
      }, ratio)
      .catch(() => ({ moved: false, atBottom: false, hasFoldBtn: false, hasListEnd: false }))

  await stepScroll(0.55)
  await page.waitForTimeout(220)
  await stepScroll(0.85)
  await page.waitForTimeout(220)
  const finalState = await stepScroll(1)
  if (modalBox) {
    await page.mouse.move(modalBox.x + modalBox.width / 2, modalBox.y + modalBox.height / 2).catch(() => undefined)
    await page.mouse.wheel(0, 750).catch(() => undefined)
  }
  return finalState
}

function getResponsePostData(response: Response): string {
  try {
    return typeof response.request === 'function' ? (response.request()?.postData() ?? '') : ''
  } catch {
    return ''
  }
}

/** 京东受限评论浏览器被动抓包器：支持 2026 新版评价弹窗 `getCommentListPage` 分页滚动、旧版 JSONP 与可视化人机协作用窗 */
export async function captureJdReviewsInBrowser(
  options: JdBrowserCaptureOptions
): Promise<JdBrowserCaptureResult> {
  if (options.signal.aborted) throw collectorError('CANCELLED', '任务已取消')

  const releaseLock = options.interactive
    ? await acquireBrowserProfileLock(options.profileDir ?? 'jd-interactive', options.signal)
    : null
  const maxPages = Math.min(GUARDED_MAX_PAGES, Math.max(1, Math.floor(options.maxPages ?? 3)))
  const targetComments = options.maxComments && options.maxComments > 0 ? options.maxComments : 50_000

  let context: BrowserContext | null = null
  let browser: Browser | null = null
  let closeSession: (() => Promise<void>) | null = null
  let gateWaiting = false
  let authHintFromApi = false
  let didAutoAuthRedirect = false
  const payloads: unknown[] = []
  const seenCommentIds = new Set<string>()
  let fullListPayloads = 0
  let knownMaxPage: number | null = null
  let defaultGoodNote: string | null = null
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
    if (RISK_MARKER_RE.test(url)) { triggerRisk('京东响应跳转风控/频控页'); return }
    const postData = getResponsePostData(response)
    if (!isJdCommentResponse(url, postData)) return
    if (response.status() === 403 || response.status() === 429) {
      triggerRisk(`京东评价接口返回 HTTP ${response.status()}`)
      return
    }
    const previewOnly = isJdPreviewOnlyResponse(url, postData)
    const task = response.text().then((text) => {
      if (RISK_MARKER_RE.test(text)) { triggerRisk('京东评价响应包含安全验证/风控提示'); return }
      const parsed = unwrapJdJsonp(text)
      if (!parsed) return
      const parsedMaxPage = extractJdMaxPage(parsed)
      if (parsedMaxPage !== null && (knownMaxPage === null || parsedMaxPage > knownMaxPage)) {
        knownMaxPage = parsedMaxPage
      }
      if (!defaultGoodNote) {
        defaultGoodNote = extractJdDefaultGoodNote(parsed)
      }
      const normalized = normalizeJdCardPayload(parsed)
      if (isJdAuthPayload(parsed, text)) {
        authHintFromApi = true
        return
      }
      if (hasJdComments(normalized)) {
        let added = 0
        for (const key of extractNormalizedKeys(normalized)) {
          if (!seenCommentIds.has(key)) {
            seenCommentIds.add(key)
            added += 1
          }
        }
        if (added > 0) {
          payloads.push(normalized)
          if (!previewOnly) fullListPayloads += 1
          options.onProgress?.(seenCommentIds.size)
          options.onStatus?.({
            message: `正在抓取京东评价（已捕获 ${seenCommentIds.size} 条）…`,
            needsHuman: false
          })
        }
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

    const page = context.pages()[0] ?? (await context.newPage())
    page.on('response', onResponse)

    const waitNextCommentResponse = (timeoutMs = 4_500) =>
      page
        .waitForResponse((res) => isJdCommentResponse(res.url(), getResponsePostData(res)), { timeout: timeoutMs })
        .catch(() => null)

    const openReviewSection = async () => {
      for (let i = 0; i < 3; i += 1) {
        const allBtnVisible = await page.locator('.comment-root .all-btn').first().isVisible().catch(() => false)
        if (allBtnVisible) break
        await page.mouse.move(640, 480).catch(() => undefined)
        await page.mouse.wheel(0, 750).catch(() => undefined)
        await page.waitForTimeout(600)
      }
      const rootEl = page.locator('.comment-root').first()
      if ((await rootEl.count().catch(() => 0)) > 0) {
        await rootEl.scrollIntoViewIfNeeded().catch(() => undefined)
        await page.waitForTimeout(700)
      }
      const allBtn = page.locator('.comment-root .all-btn').first()
      if ((await allBtn.count().catch(() => 0)) > 0) {
        const firstModalRes = waitNextCommentResponse(4_500)
        await allBtn.scrollIntoViewIfNeeded().catch(() => undefined)
        await allBtn.click({ timeout: 3_000 }).catch(() => undefined)
        await page.locator('#rateList').first().waitFor({ state: 'visible', timeout: 2_500 }).catch(() => undefined)
        await firstModalRes
      }
      const modalVisible = await page.locator('#rateList').first().isVisible().catch(() => false)
      if (!modalVisible) {
        await clickFirstVisible(page, [/^全部评价/, /^商品评价/, /^评价\s*\d*/], false)
      }
      await page.waitForTimeout(randomInt(900, 1_400))
    }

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
        if (reopenReviewTab) await openReviewSection()
      }
      return inspectJdPageGate(page)
    }

    options.onStatus?.({ message: '正在打开京东商品页…' })
    await page.goto(options.url, { waitUntil: 'domcontentloaded', timeout: 45_000 })
    await page.waitForTimeout(randomInt(1_200, 1_900))

    const initialGate = await resolveGate(await inspectJdPageGate(page))
    if (initialGate.kind === 'risk') {
      riskTriggered = false
      triggerRisk(initialGate.reason ?? '京东触发安全验证或频控')
      throw collectorError('PLATFORM_BLOCKED', `京东触发风控保护（${riskReason}），已立即停机并进入 2 小时冷却`)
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
            if (!doc || doc.querySelectorAll('.jdc-pc-rate-card, .comment-root .list .item, .comment-item').length > 0) return false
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
        await Promise.allSettled(pendingParses)
      }
    }

    const rateModal = page.locator('#rateList').first()
    const controlScope: Page | Locator = (await rateModal.isVisible().catch(() => false)) ? rateModal : page
    const applyViewSwitch = async (patterns: RegExp[]) => {
      const prevPayloads = [...payloads]
      const prevIds = [...seenCommentIds]
      const prevFull = fullListPayloads
      payloads.length = 0
      seenCommentIds.clear()
      fullListPayloads = 0
      const pendingRes = waitNextCommentResponse(4_000)
      const clicked = await clickFirstVisible(controlScope, patterns)
      if (!clicked) {
        payloads.push(...prevPayloads)
        for (const id of prevIds) seenCommentIds.add(id)
        fullListPayloads = prevFull
        return
      }
      await pendingRes
      await page.waitForTimeout(randomInt(800, 1_300))
      await Promise.allSettled(pendingParses)
      if (payloads.length === 0 && prevPayloads.length > 0) {
        payloads.push(...prevPayloads)
        for (const id of prevIds) seenCommentIds.add(id)
        fullListPayloads = prevFull
      }
    }

    const filterClicks: Partial<Record<ReviewFilter, RegExp[]>> = {
      negative: [/差评/],
      append: [/追评/],
      with_media: [/图\/视频/, /晒图|视频晒单|有图/]
    }
    if (options.reviewFilter && filterClicks[options.reviewFilter]) {
      await applyViewSwitch(filterClicks[options.reviewFilter]!)
    }
    if (options.sortMode === 'latest') {
      await applyViewSwitch([/^最新$/, /时间排序/])
    }

    const effectivePageCap = knownMaxPage ? Math.min(GUARDED_MAX_PAGES, Math.max(maxPages, knownMaxPage)) : maxPages
    const maxScrollRounds = Math.min(50, Math.max(effectivePageCap * 2 + 8, 18))
    let step = 0
    let idleScrolls = 0
    while (
      !options.signal.aborted &&
      !riskTriggered &&
      seenCommentIds.size < targetComments &&
      fullListPayloads < effectivePageCap &&
      step < maxScrollRounds
    ) {
      let gate = await inspectJdPageGate(page)
      if (gate.kind !== 'ok' && options.interactive && fullListPayloads < effectivePageCap) {
        gate = await resolveGate(gate, true)
        if (gate.kind === 'ok') continue
      }
      if (gate.kind === 'risk') { triggerRisk(gate.reason ?? '京东翻页命中风控校验'); break }
      if (gate.kind === 'auth') {
        if (payloads.length === 0) throw collectorError('AUTH_REQUIRED', gate.reason ?? '京东需要登录')
        break
      }

      const beforeUnique = seenCommentIds.size
      const inModal = await rateModal.isVisible().catch(() => false)
      let scrolled: ModalScrollResult = { moved: false, atBottom: false, hasFoldBtn: false, hasListEnd: false }
      let nextClicked = false

      const nextResPromise = waitNextCommentResponse(4_500)
      if (inModal) {
        scrolled = await scrollJdRateModal(page)
      } else {
        nextClicked = await clickFirstVisible(page, [/下一页/, /加载更多/, /查看更多评价/])
        if (!nextClicked) {
          await page.mouse.move(640, 480).catch(() => undefined)
          await page.mouse.wheel(0, randomInt(650, 1_050))
        }
      }

      await nextResPromise
      await page.waitForTimeout(randomInt(600, 1_100))
      await Promise.allSettled(pendingParses)

      if (inModal && seenCommentIds.size === beforeUnique && scrolled.hasFoldBtn && seenCommentIds.size < targetComments) {
        const foldBtn = page.locator('#rateList [class*="foldComment"] [class*="hoverContent"]').first()
        if ((await foldBtn.count().catch(() => 0)) > 0) {
          const foldResPromise = waitNextCommentResponse(4_000)
          await foldBtn.click({ timeout: 2_500 }).catch(() => undefined)
          await foldResPromise
          await page.waitForTimeout(randomInt(600, 1_000))
          await Promise.allSettled(pendingParses)
        }
      }

      step += 1
      if (seenCommentIds.size > beforeUnique) idleScrolls = 0
      else idleScrolls += 1

      if (inModal && ((scrolled.hasListEnd && idleScrolls >= 1) || (idleScrolls >= 2 && scrolled.atBottom && !scrolled.hasFoldBtn))) {
        break
      }
      if (!inModal && seenCommentIds.size === beforeUnique && !nextClicked) break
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
      ...(defaultGoodNote ? { defaultGoodNote } : {}),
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
