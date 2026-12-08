import { existsSync } from 'node:fs'
import type { CommentSortMode, ReviewFilter } from '@goodnews/contracts'
import type { Browser, BrowserContext, Page, Response, chromium as PlaywrightChromium } from 'playwright-core'
import { asArray, asRecord, collectorError } from './base.js'

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const RATE_URL_MARKERS = ['mtop.taobao.rate.detaillist.get', 'list_detail_rate.htm']
const RISK_URL_RE = /punish|x5sec|baxia|verify\.taobao|sec\.taobao/i
const ASSET_URL_RE = /\.(?:js|css|png|jpg|jpeg|webp|gif|svg|woff2?)(?:$|\?)/i
const RISK_TEXT_RE = /RGV587|USER_VALIDATE|FAIL_SYS_ACCESS_DENIED|x5sec|baxia-dialog-content|nc_1_wrapper|nocaptcha/i
const AUTH_URL_RE = /login\.taobao\.com|login\.tmall\.com|passport\.taobao|\/member\/login/i
const GUARDED_MAX_PAGES = 4

export type TaobaoBrowserCaptureOptions = {
  url: string
  itemId: string
  maxPages?: number
  cookie?: string
  profileDir?: string
  sortMode?: CommentSortMode
  reviewFilter?: ReviewFilter
  signal: AbortSignal
  onRisk?: (reason: string) => void
}

export type TaobaoBrowserCaptureResult = {
  payloads: unknown[]
  title?: string
  pagesCaptured: number
  riskTriggered: boolean
  riskReason?: string
}

export type TaobaoGateCheck = { kind: 'ok' | 'risk' | 'auth'; reason?: string }

const randomInt = (min: number, max: number): number =>
  min + Math.floor(Math.random() * Math.max(1, max - min + 1))

/** 解包淘宝 MTOP JSONP / 传统 JSONP 或纯 JSON 字符串 */
export function unwrapTaobaoJsonp(raw: string): unknown | null {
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

/** 识别淘宝/天猫页面的滑块风控或登录拦截；绝不尝试自动过滑块。 */
export function detectTaobaoGate(input: {
  url?: string
  html?: string
  selectorsMatched?: string[]
}): TaobaoGateCheck {
  if ((input.selectorsMatched?.length ?? 0) > 0) {
    return { kind: 'risk', reason: `命中淘宝安全校验元素：${input.selectorsMatched!.join(', ')}` }
  }
  const url = input.url ?? ''
  if (RISK_URL_RE.test(url)) return { kind: 'risk', reason: '页面跳转至淘宝风控/滑块校验页（punish/x5sec）' }
  if (AUTH_URL_RE.test(url)) return { kind: 'auth', reason: '淘宝/天猫跳转至登录页，请先登录隔离浏览器或改用「评价文本导入」' }
  if (RISK_TEXT_RE.test(input.html ?? '')) return { kind: 'risk', reason: '页面响应命中淘宝风控标识（RGV587/x5sec/baxia）' }
  return { kind: 'ok' }
}

export function toTaobaoPlaywrightCookies(header: string) {
  const pairs = header
    .split(';')
    .map((p) => p.trim())
    .map((p) => {
      const idx = p.indexOf('=')
      if (idx <= 0) return null
      const name = p.slice(0, idx).trim()
      const value = p.slice(idx + 1).trim()
      return name && value ? { name, value } : null
    })
    .filter((entry): entry is { name: string; value: string } => entry !== null)

  return ['.taobao.com', '.tmall.com'].flatMap((domain) =>
    pairs.map((e) => ({ name: e.name, value: e.value, domain, path: '/', secure: true }))
  )
}

function hasPayloadRisk(payload: unknown): string | null {
  const rec = asRecord(payload)
  for (const ret of asArray(rec.ret).map(String)) {
    if (RISK_TEXT_RE.test(ret)) return ret
  }
  const data = asRecord(rec.data)
  return typeof data.url === 'string' && RISK_URL_RE.test(data.url) ? '响应包含风控跳转链接' : null
}

async function applyStealth(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    try { Object.defineProperty(navigator, 'webdriver', { get: () => undefined }) } catch { /* ignore */ }
  })
}

async function openTaobaoContext(
  chromium: typeof PlaywrightChromium,
  options: TaobaoBrowserCaptureOptions
): Promise<{ context: BrowserContext; browser: Browser | null }> {
  const channels = ['chrome', 'msedge'] as const
  const launchOpts = {
    headless: process.env.TB_HEADLESS !== '0',
    viewport: { width: 1280, height: 900 },
    userAgent: DEFAULT_UA,
    args: ['--disable-blink-features=AutomationControlled']
  }

  if (options.profileDir && existsSync(options.profileDir)) {
    for (const channel of channels) {
      try {
        const context = await chromium.launchPersistentContext(options.profileDir, { ...launchOpts, channel })
        await applyStealth(context)
        return { context, browser: null }
      } catch { /* next channel */ }
    }
  }

  if (!options.cookie) {
    throw collectorError('AUTH_REQUIRED', '淘宝受限评论模式需要已登录的隔离浏览器配置或 Cookie，也可使用「评价文本导入」')
  }

  for (const channel of channels) {
    try {
      const browser = await chromium.launch({ ...launchOpts, channel })
      const context = await browser.newContext({ userAgent: DEFAULT_UA })
      await context.addCookies(toTaobaoPlaywrightCookies(options.cookie))
      await applyStealth(context)
      return { context, browser }
    } catch { /* next channel */ }
  }

  throw collectorError('CAPABILITY_UNAVAILABLE', '未找到可用的 Chrome 或 Edge，无法启动淘宝受限评价采集浏览器')
}

async function inspectPageGate(page: Page): Promise<TaobaoGateCheck> {
  const selectors = ['#nocaptcha', '#nc_1_wrapper', '#baxia-dialog-content']
  const matched = await page
    .evaluate((sels) => {
      const doc = (globalThis as unknown as { document?: { querySelector: (s: string) => unknown } }).document
      return doc ? sels.filter((sel) => Boolean(doc.querySelector(sel))) : ([] as string[])
    }, selectors)
    .catch(() => [] as string[])
  return detectTaobaoGate({ url: page.url(), selectorsMatched: matched })
}

async function clickFirstVisible(page: Page, patterns: RegExp[]): Promise<boolean> {
  for (const pattern of patterns) {
    const scoped = page
      .locator('[role="tab"], [role="button"], button, a, [class*="tab"], [class*="filter"]')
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

const GENERIC_TAOBAO_TITLE_RE = /^(?:商品详情页|淘宝网|淘宝|天猫|tmall(?:\.com)?|详情页|登录|安全验证|访问验证|404)$/i

export function cleanTaobaoTitle(raw: string): string | undefined {
  const cleaned = raw.replace(/\s*[-–—_]\s*(?:淘宝网|tmall\.com天猫|天猫).*$/i, '').trim()
  if (!cleaned || GENERIC_TAOBAO_TITLE_RE.test(cleaned) || /^(?:登录|验证|安全|404)/i.test(cleaned)) {
    return undefined
  }
  return cleaned
}

/** 淘宝/天猫受限评论浏览器被动抓包器：绝不破解滑块/验证码，遇风控即关窗熔断。 */
export async function captureTaobaoReviewsInBrowser(
  options: TaobaoBrowserCaptureOptions
): Promise<TaobaoBrowserCaptureResult> {
  if (options.signal.aborted) throw collectorError('CANCELLED', '任务已取消')

  const maxPages = Math.min(GUARDED_MAX_PAGES, Math.max(1, Math.floor(options.maxPages ?? 3)))
  const { chromium } = await import('playwright-core')
  const { context, browser } = await openTaobaoContext(chromium, options)

  const payloads: unknown[] = []
  const pendingParses: Promise<void>[] = []
  let riskTriggered = false
  let riskReason = ''

  const triggerRisk = (reason: string) => {
    if (riskTriggered) return
    riskTriggered = true
    riskReason = reason
    options.onRisk?.(reason)
  }

  const onResponse = (response: Response) => {
    const url = response.url()
    // 排除静态 JS/CSS 资源 URL（如 alicdn 上的 baxia 防护脚本），仅拦截非静态资源风控跳转
    if (!ASSET_URL_RE.test(url) && !url.includes('alicdn.com/') && RISK_URL_RE.test(url)) {
      triggerRisk('响应触发淘宝风控跳转（punish/x5sec）')
      return
    }
    if (!RATE_URL_MARKERS.some((m) => url.includes(m))) return
    const task = response.text().then((text) => {
      if (RISK_TEXT_RE.test(text)) { triggerRisk('评价接口返回淘宝风控标识（RGV587/x5sec）'); return }
      const parsed = unwrapTaobaoJsonp(text)
      if (!parsed) return
      const payloadRisk = hasPayloadRisk(parsed)
      if (payloadRisk) { triggerRisk(payloadRisk); return }
      payloads.push(parsed)
    }).catch(() => undefined)
    pendingParses.push(task)
  }

  const closeAll = async () => {
    await context.close().catch(() => undefined)
    if (browser) await browser.close().catch(() => undefined)
  }
  const onAbort = () => { void closeAll() }
  options.signal.addEventListener('abort', onAbort, { once: true })

  try {
    const page = context.pages()[0] ?? (await context.newPage())
    page.on('response', onResponse)
    await page.goto(options.url, { waitUntil: 'domcontentloaded', timeout: 45_000 })
    await page.waitForTimeout(randomInt(1_200, 2_000))

    const initialGate = await inspectPageGate(page)
    if (initialGate.kind === 'risk') {
      triggerRisk(initialGate.reason ?? '淘宝弹出滑块验证')
      throw collectorError('PLATFORM_BLOCKED', `淘宝触发安全验证（${riskReason}），已立即关窗停机并进入 6 小时冷却`)
    }
    if (initialGate.kind === 'auth') {
      throw collectorError('AUTH_REQUIRED', initialGate.reason ?? '淘宝需要登录态')
    }

    const title = cleanTaobaoTitle(await page.title().catch(() => ''))
    await clickFirstVisible(page, [/用户评价/, /宝贝评价/, /累计评价/, /^评价$/])
    await page.waitForTimeout(randomInt(1_500, 2_400))

    const filterClicks: Partial<Record<ReviewFilter, RegExp[]>> = {
      negative: [/差评/],
      append: [/追评/],
      with_media: [/有图|图\/视频/]
    }
    if (options.reviewFilter && filterClicks[options.reviewFilter]) {
      await clickFirstVisible(page, filterClicks[options.reviewFilter]!)
      await page.waitForTimeout(randomInt(1_200, 1_800))
    }
    if (options.sortMode === 'latest') {
      await clickFirstVisible(page, [/时间排序|最新/])
      await page.waitForTimeout(randomInt(1_200, 1_800))
    }

    let step = 0
    while (!options.signal.aborted && !riskTriggered && payloads.length < maxPages && step < maxPages) {
      const gate = await inspectPageGate(page)
      if (gate.kind === 'risk') { triggerRisk(gate.reason ?? '淘宝翻页命中滑块验证'); break }
      if (gate.kind === 'auth') {
        if (payloads.length === 0) throw collectorError('AUTH_REQUIRED', gate.reason ?? '淘宝需要登录')
        break
      }
      const beforeCount = payloads.length
      const nextClicked = await clickFirstVisible(page, [/下一页/, /查看更多评价/])
      if (!nextClicked) await page.mouse.wheel(0, randomInt(700, 1_100))
      await page.waitForTimeout(randomInt(3_000, 4_800))
      step += 1
      if (payloads.length === beforeCount && !nextClicked) break
    }

    if (options.signal.aborted) throw collectorError('CANCELLED', '任务已取消')
    await Promise.allSettled(pendingParses)
    if (riskTriggered && payloads.length === 0) {
      throw collectorError('PLATFORM_BLOCKED', `淘宝触发风控校验（${riskReason || 'RGV587'}），已立即关窗并进入 6 小时冷却`)
    }
    return {
      payloads,
      ...(title ? { title } : {}),
      pagesCaptured: payloads.length,
      riskTriggered,
      ...(riskReason ? { riskReason } : {})
    }
  } catch (error) {
    if (options.signal.aborted) throw collectorError('CANCELLED', '任务已取消')
    if (error && typeof error === 'object' && 'code' in error) throw error
    throw collectorError('PLATFORM_BLOCKED', `淘宝受限浏览器采集失败：${error instanceof Error ? error.message : '未知错误'}`)
  } finally {
    options.signal.removeEventListener('abort', onAbort)
    await closeAll()
  }
}
