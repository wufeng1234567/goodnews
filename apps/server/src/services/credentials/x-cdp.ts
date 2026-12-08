import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium, type Browser, type BrowserContext } from 'playwright-core'
import {
  allocateFreePort,
  buildNativeChromeArgs,
  findBrowserExecutable,
  gracefulCloseCdpBrowser,
  isCdpAlive,
  killChildSafely,
  waitForCdpReady
} from '../../infra/net/native-browser.js'

export { allocateFreePort }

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

function sanitizeAccountSegment(accountId: string): string {
  return accountId.replace(/[^a-zA-Z0-9_-]/g, '_') || 'default'
}

/** 计算 X 浏览器 Profile 串行锁键；默认账号沿用 `'x'` 以保持与既有调用兼容。 */
export function xProfileLockKey(accountId?: string): string {
  const normalized = accountId?.trim()
  if (!normalized || normalized === 'default') return 'x'
  return `x:${sanitizeAccountSegment(normalized)}`
}

function resolveXCdpPort(overridePort?: number, defaultPort = DEFAULT_X_CDP_PORT): number {
  if (overridePort && overridePort > 0) return overridePort
  if (defaultPort === DEFAULT_X_CDP_PORT) {
    const fromEnv = Number(process.env.X_CDP_PORT)
    if (Number.isFinite(fromEnv) && fromEnv > 0) return fromEnv
  }
  return defaultPort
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
  let childExitPromise: Promise<void> | undefined

  if (!((isDefault || Boolean(options?.port)) && (await isCdpAlive(cdpUrl)))) {
    const executablePath = findBrowserExecutable()
    if (!executablePath) {
      throw new Error('未找到可用的 Chrome 或 Edge 浏览器，无法启动 X 会话窗口')
    }

    const profileDir = resolveXProfileDir(dataDir, accountId)
    const args = buildNativeChromeArgs({
      profileDir,
      port,
      windowSize: '1280,860',
      useProxy: true
    })

    launchedChild = spawn(executablePath, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: false
    })
    launchedChild.unref()
    owned = true

    let childExited = false
    childExitPromise = new Promise<void>((resolveExit) => {
      const markExited = () => {
        childExited = true
        resolveExit()
      }
      launchedChild?.once('exit', markExited)
      launchedChild?.once('error', markExited)
    })

    const ready = await waitForCdpReady(cdpUrl, options?.timeoutMs ?? 20_000, () => childExited)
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
    if (owned) {
      await gracefulCloseCdpBrowser(browser, launchedChild, {
        ...(childExitPromise ? { childExitPromise } : {})
      })
      return
    }
    await disconnectXCdp(browser)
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
  const args = buildNativeChromeArgs({
    profileDir,
    port,
    headless: true,
    windowSize: '1440,900',
    useProxy: true,
    extraArgs: ['--disable-blink-features=AutomationControlled']
  })

  const child = spawn(executablePath, args, {
    detached: false,
    stdio: 'ignore',
    windowsHide: true
  })
  let childExited = false
  const childExitPromise = new Promise<void>((resolveExit) => {
    const markExited = () => {
      childExited = true
      resolveExit()
    }
    child.once('exit', markExited)
    child.once('error', markExited)
  })

  try {
    const ready = await waitForCdpReady(cdpUrl, options?.timeoutMs ?? 20_000, () => childExited)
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
        await gracefulCloseCdpBrowser(browser, child, { childExitPromise })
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
