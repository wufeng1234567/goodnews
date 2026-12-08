import { existsSync } from 'node:fs'
import type { CommentSortMode, ReviewFilter } from '@goodnews/contracts'
import type { Browser, BrowserContext, Page, Response, chromium as PlaywrightChromium } from 'playwright-core'
import { collectorError } from './base.js'
import type { CollectedComment } from './types.js'

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const COMMENT_URL_MARKERS = ['pc_club_productPageComments', 'productPageComments']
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
  signal: AbortSignal
  onRisk?: (reason: string) => void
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
): Promise<{ context: BrowserContext; browser: Browser | null }> {
  const channels = ['chrome', 'msedge'] as const
  const launchOpts = {
    headless: process.env.JD_HEADLESS !== '0',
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
    throw collectorError('AUTH_REQUIRED', '京东受限评论模式需要隔离浏览器登录态或 Cookie，也可改用默认轻量采集或「评价文本导入」')
  }

  for (const channel of channels) {
    try {
      const browser = await chromium.launch({ ...launchOpts, channel })
      const context = await browser.newContext({ userAgent: DEFAULT_UA })
      await context.addCookies(toJdPlaywrightCookies(options.cookie))
      await applyStealth(context)
      return { context, browser }
    } catch { /* next channel */ }
  }

  throw collectorError('CAPABILITY_UNAVAILABLE', '未找到可用的 Chrome 或 Edge，无法启动京东受限评价采集浏览器')
}

async function inspectJdPageGate(page: Page): Promise<JdGateCheck> {
  const snippet = await page
    .evaluate(() => {
      const body = (globalThis as unknown as { document?: { body?: { innerText?: string } } }).document?.body
      return (body?.innerText ?? '').slice(0, 1500)
    })
    .catch(() => '')
  return detectJdGate({ url: page.url(), text: snippet })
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

/** 京东受限评论浏览器被动抓包器：遇 risk_handler 零重试即停并触发 2h 冷却。 */
export async function captureJdReviewsInBrowser(
  options: JdBrowserCaptureOptions
): Promise<JdBrowserCaptureResult> {
  if (options.signal.aborted) throw collectorError('CANCELLED', '任务已取消')

  const maxPages = Math.min(GUARDED_MAX_PAGES, Math.max(1, Math.floor(options.maxPages ?? 3)))
  const { chromium } = await import('playwright-core')
  const { context, browser } = await openJdContext(chromium, options)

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
    if (RISK_MARKER_RE.test(url)) { triggerRisk('京东响应跳转 risk_handler 风控页'); return }
    if (!COMMENT_URL_MARKERS.some((m) => url.includes(m))) return
    if (response.status() === 403 || response.status() === 429) {
      triggerRisk(`京东评价接口返回 HTTP ${response.status()}`)
      return
    }
    const task = response.text().then((text) => {
      if (RISK_MARKER_RE.test(text)) { triggerRisk('京东评价响应包含安全验证/风控提示'); return }
      const parsed = unwrapJdJsonp(text)
      if (parsed) payloads.push(parsed)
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
    await page.waitForTimeout(randomInt(1_200, 1_900))

    const initialGate = await inspectJdPageGate(page)
    if (initialGate.kind === 'risk') {
      triggerRisk(initialGate.reason ?? '京东触发安全验证')
      throw collectorError('PLATFORM_BLOCKED', `京东触发安全验证（${riskReason}），已立即停机并进入 2 小时冷却`)
    }
    if (initialGate.kind === 'auth') {
      throw collectorError('AUTH_REQUIRED', initialGate.reason ?? '京东跳转登录页')
    }

    const title = cleanJdTitle(await page.title().catch(() => ''))
    await clickFirstVisible(page, [/商品评价/, /全部评价/])
    await page.waitForTimeout(randomInt(1_400, 2_200))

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
      const gate = await inspectJdPageGate(page)
      if (gate.kind === 'risk') { triggerRisk(gate.reason ?? '京东翻页命中风控校验'); break }
      if (gate.kind === 'auth') {
        if (payloads.length === 0) throw collectorError('AUTH_REQUIRED', gate.reason ?? '京东需要登录')
        break
      }
      const beforeCount = payloads.length
      const nextClicked = await clickFirstVisible(page, [/下一页/, /加载更多/])
      if (!nextClicked) await page.mouse.wheel(0, randomInt(650, 1_050))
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
  }
}
