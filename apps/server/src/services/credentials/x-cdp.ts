import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { createServer } from 'node:net'
import { resolve } from 'node:path'
import { chromium, type Browser, type BrowserContext } from 'playwright-core'
import { getPlaywrightProxy } from '../../infra/net/proxy.js'

export const DEFAULT_X_CDP_PORT = 18630
export const DEFAULT_X_CAPTURE_CDP_PORT = 18631

export type XCdpSession = {
  browser: Browser
  context: BrowserContext
  owned: boolean
  cdpUrl: string
  closeWindow: () => Promise<void>
}

export type SilentXCaptureSession = {
  browser: Browser
  context: BrowserContext
  cdpUrl: string
  close: () => Promise<void>
}

export type XCookieSnapshot = {
  cookieHeader: string
  hasAuthToken: boolean
  authTokenLength: number
  hasCt0: boolean
  ct0Length: number
}

export type PlaywrightXCookie = {
  name: string
  value: string
  domain: string
  path: string
  secure: boolean
  httpOnly: boolean
  sameSite: 'None'
}

function delay(ms: number): Promise<void> {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms))
}

function resolveXCdpPort(overridePort?: number, defaultPort = DEFAULT_X_CDP_PORT): number {
  if (overridePort && overridePort > 0) return overridePort
  if (defaultPort === DEFAULT_X_CDP_PORT) {
    const fromEnv = Number(process.env.X_CDP_PORT)
    if (Number.isFinite(fromEnv) && fromEnv > 0) return fromEnv
  }
  return defaultPort
}

function sanitizeAccountSegment(accountId: string): string {
  return accountId.replace(/[^a-zA-Z0-9_-]/g, '_') || 'default'
}

/** 计算 X 浏览器 Profile 串行锁键；默认账号沿用 `'x'` 以保持与既有调用兼容。 */
export function xProfileLockKey(accountId?: string): string {
  const normalized = accountId?.trim()
  if (!normalized || normalized === 'default') return 'x'
  return `x:${sanitizeAccountSegment(normalized)}`
}

/** 分配本机临时空闲回环端口，供多账号并发无头抓取与辅助登录互不冲突。 */
export function allocateFreePort(): Promise<number> {
  return new Promise((resolvePort, rejectPort) => {
    const srv = createServer()
    srv.unref()
    srv.on('error', rejectPort)
    srv.listen(0, '127.0.0.1', () => {
      const address = srv.address()
      const port = typeof address === 'object' && address ? address.port : 0
      srv.close((err) => {
        if (err) {
          rejectPort(err)
          return
        }
        if (port <= 0) {
          rejectPort(new Error('无法分配可用回环端口'))
          return
        }
        resolvePort(port)
      })
    })
  })
}

/** 解析并确保 X 独立 Chrome Profile 绝对路径存在；不同账号隔离目录，默认账号兼容旧路径。 */
export function resolveXProfileDir(dataDir: string, accountId?: string): string {
  const normalized = accountId?.trim()
  const profileDir =
    !normalized || normalized === 'default'
      ? resolve(dataDir, 'browser-profiles', 'x')
      : resolve(dataDir, 'browser-profiles', 'x', sanitizeAccountSegment(normalized))
  mkdirSync(profileDir, { recursive: true })
  return profileDir
}

/** 将保存的 X Cookie 头拆解为可注入 Playwright `.x.com` 上下文的 Cookie 对象数组。 */
export function parseXCookieHeader(cookieHeader: string): PlaywrightXCookie[] {
  const deduped = new Map<string, PlaywrightXCookie>()
  for (const part of cookieHeader.split(';')) {
    const trimmed = part.trim()
    const eqIndex = trimmed.indexOf('=')
    if (eqIndex <= 0) continue
    const name = trimmed.slice(0, eqIndex).trim()
    const value = trimmed.slice(eqIndex + 1).trim()
    if (!name || !value) continue
    deduped.set(name, {
      name,
      value,
      domain: '.x.com',
      path: '/',
      secure: true,
      httpOnly: name === 'auth_token',
      sameSite: 'None'
    })
  }
  return [...deduped.values()]
}

function findBrowserExecutable(): string | null {
  const fromEnv = process.env.X_CHROME_PATH?.trim()
  if (fromEnv && existsSync(fromEnv)) return fromEnv

  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA ?? ''
    const candidates = [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      localAppData ? resolve(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
    ].filter(Boolean)

    for (const candidate of candidates) {
      if (existsSync(candidate)) return candidate
    }
    return null
  }

  const unixCandidates = [
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
  ]
  for (const candidate of unixCandidates) {
    if (existsSync(candidate)) return candidate
  }
  return null
}

function buildChromeArgs(profileDir: string, port: number, extraArgs: string[] = []): string[] {
  const args = [
    ...extraArgs,
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profileDir}`,
    '--profile-directory=Default',
    '--disable-features=ProfilePickerOnStartup',
    '--no-first-run',
    '--no-default-browser-check'
  ]
  const proxy = getPlaywrightProxy({ includeBypass: true })
  if (proxy) {
    args.push(`--proxy-server=${proxy.server}`)
    if (proxy.bypass) {
      args.push(`--proxy-bypass-list=${proxy.bypass}`)
    }
  }
  return args
}

async function isXCdpAlive(cdpUrl: string): Promise<boolean> {
  try {
    const res = await fetch(`${cdpUrl}/json/version`, {
      signal: AbortSignal.timeout(1500)
    })
    return res.ok
  } catch {
    return false
  }
}

async function waitForCdpReady(cdpUrl: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    await delay(350)
    if (await isXCdpAlive(cdpUrl)) return true
  }
  return false
}

function killChildSafely(child: ChildProcess | null): void {
  if (!child || child.killed) return
  try {
    child.kill()
  } catch {
    // 忽略已退出的子进程
  }
}

/** 连接已运行的 X 交互登录 Chrome CDP；若未运行则以独立绝对路径拉起有头登录窗。 */
export async function connectOrLaunchXCdp(
  dataDir: string,
  options?: { accountId?: string; port?: number; timeoutMs?: number }
): Promise<XCdpSession> {
  const accountId = options?.accountId?.trim()
  const isDefault = !accountId || accountId === 'default'
  const port = options?.port
    ? options.port
    : isDefault
      ? resolveXCdpPort(undefined, DEFAULT_X_CDP_PORT)
      : await allocateFreePort()
  const cdpUrl = `http://127.0.0.1:${port}`

  let owned = false
  let launchedChild: ChildProcess | null = null

  if (!((isDefault || Boolean(options?.port)) && (await isXCdpAlive(cdpUrl)))) {
    const executablePath = findBrowserExecutable()
    if (!executablePath) {
      throw new Error('未找到可用的 Chrome 或 Edge 浏览器，无法启动 X 会话窗口')
    }

    const profileDir = resolveXProfileDir(dataDir, accountId)
    const args = buildChromeArgs(profileDir, port, ['--window-size=1280,860'])

    launchedChild = spawn(executablePath, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: false
    })
    launchedChild.unref()
    owned = true

    const ready = await waitForCdpReady(cdpUrl, options?.timeoutMs ?? 20_000)
    if (!ready) {
      killChildSafely(launchedChild)
      throw new Error(
        `Chrome CDP (${port}) 启动超时；若已手动打开同目录浏览器窗口，请先关闭后重试`
      )
    }
  }

  const browser = await chromium.connectOverCDP(cdpUrl)
  const context = browser.contexts()[0] ?? (await browser.newContext())
  const closeWindow = async () => {
    await disconnectXCdp(browser)
    if (owned) killChildSafely(launchedChild)
  }

  return { browser, context, owned, cdpUrl, closeWindow }
}

/** 启动完全静默的 `--headless=new` Chrome CDP 会话用于后台无弹窗抓取 X 热点，用完即关闭进程。 */
export async function launchSilentXCaptureSession(
  dataDir: string,
  options?: { accountId?: string; port?: number; timeoutMs?: number }
): Promise<SilentXCaptureSession> {
  const executablePath = findBrowserExecutable()
  if (!executablePath) {
    throw new Error('未找到可用的 Chrome 或 Edge 浏览器，无法执行后台静默抓取')
  }

  const port = options?.port && options.port > 0 ? options.port : await allocateFreePort()
  const cdpUrl = `http://127.0.0.1:${port}`
  const profileDir = resolveXProfileDir(dataDir, options?.accountId)
  const args = buildChromeArgs(profileDir, port, [
    '--headless=new',
    '--window-size=1440,900',
    '--disable-blink-features=AutomationControlled'
  ])

  const child = spawn(executablePath, args, {
    detached: false,
    stdio: 'ignore',
    windowsHide: true
  })

  try {
    const ready = await waitForCdpReady(cdpUrl, options?.timeoutMs ?? 20_000)
    if (!ready) {
      throw new Error(`后台无头 Chrome CDP (${port}) 启动超时`)
    }
    const browser = await chromium.connectOverCDP(cdpUrl)
    const context = browser.contexts()[0] ?? (await browser.newContext())
    return {
      browser,
      context,
      cdpUrl,
      close: async () => {
        await disconnectXCdp(browser)
        killChildSafely(child)
      }
    }
  } catch (error) {
    killChildSafely(child)
    throw error
  }
}

/** 仅断开 Playwright CDP 连接，保持外部 Chrome 进程继续存活。 */
export async function disconnectXCdp(browser: Browser | null | undefined): Promise<void> {
  if (!browser) return
  await browser.close().catch(() => undefined)
}

/** 提取 `.x.com` / `.twitter.com` 域下 Cookie 头及关键凭证长度，不返回明文值日志。 */
export async function extractXCookieHeader(context: BrowserContext): Promise<XCookieSnapshot> {
  const cookies = await context.cookies(['https://x.com', 'https://twitter.com'])
  const deduped = new Map<string, { name: string; value: string; domain: string }>()

  for (const cookie of cookies) {
    if (!cookie.domain.includes('x.com') && !cookie.domain.includes('twitter.com')) continue
    const existing = deduped.get(cookie.name)
    if (!existing || cookie.domain.includes('x.com')) {
      deduped.set(cookie.name, {
        name: cookie.name,
        value: cookie.value,
        domain: cookie.domain
      })
    }
  }

  const authToken = deduped.get('auth_token')?.value ?? ''
  const ct0 = deduped.get('ct0')?.value ?? ''
  const header = [...deduped.values()].map((c) => `${c.name}=${c.value}`).join('; ')

  return {
    cookieHeader: header,
    hasAuthToken: authToken.length > 0,
    authTokenLength: authToken.length,
    hasCt0: ct0.length > 0,
    ct0Length: ct0.length
  }
}

export function hasValidXCookieSnapshot(snapshot: XCookieSnapshot): boolean {
  return (
    snapshot.hasAuthToken &&
    snapshot.authTokenLength >= 10 &&
    snapshot.hasCt0 &&
    snapshot.ct0Length >= 10
  )
}
