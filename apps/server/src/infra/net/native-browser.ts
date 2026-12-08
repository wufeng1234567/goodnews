import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { createServer } from 'node:net'
import { resolve } from 'node:path'
import type { Browser, BrowserContext, chromium as PlaywrightChromium } from 'playwright-core'
import { getPlaywrightProxy } from './proxy.js'

export type NativeBrowserCdpSession = {
  browser: Browser
  context: BrowserContext
  cdpUrl: string
  close: () => Promise<void>
  isClosed: () => boolean
}

export type NativeChromeArgsOptions = {
  profileDir: string
  port: number
  windowSize?: string
  headless?: boolean
  useProxy?: boolean
  extraArgs?: string[]
}

export type PlaywrightFallbackOptions = {
  headless: boolean
  windowSize?: { width: number; height: number }
  profileMode?: boolean
  extraArgs?: string[]
  platform?: NodeJS.Platform
}

export type LaunchNativeBrowserCdpOptions = {
  profileDir: string
  windowSize?: string
  headless?: boolean
  useProxy?: boolean
  extraArgs?: string[]
  timeoutMs?: number
  detached?: boolean
}

function delay(ms: number): Promise<void> {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms))
}

async function waitWithTimeout(promise: Promise<unknown>, timeoutMs: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      promise.catch(() => undefined),
      new Promise<void>((resolveTimeout) => {
        timer = setTimeout(resolveTimeout, timeoutMs)
      })
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** 查找本机安装的 Chrome 或 Edge 可执行文件绝对路径。 */
export function findBrowserExecutable(): string | null {
  const fromGoodnews = process.env.GOODNEWS_CHROME_PATH?.trim()
  if (fromGoodnews && existsSync(fromGoodnews)) return fromGoodnews

  const fromX = process.env.X_CHROME_PATH?.trim()
  if (fromX && existsSync(fromX)) return fromX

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

/** 分配本机临时空闲回环端口，供多账号原生浏览器 CDP 互不冲突。 */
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

/** 在 Windows / macOS 下保留 Chromium 原生沙箱，避免出现 `--no-sandbox` 安全性警告栏。 */
export function shouldUseChromiumSandbox(platform: NodeJS.Platform = process.platform): boolean {
  return platform === 'win32' || platform === 'darwin'
}

/** 构造拉起原生 Chrome/Edge 的命令行参数（不注入 `--no-sandbox` 与 `--enable-automation`）。 */
export function buildNativeChromeArgs(options: NativeChromeArgsOptions): string[] {
  const args = [
    ...(options.extraArgs ?? []),
    ...(options.headless ? ['--headless=new'] : []),
    `--remote-debugging-port=${options.port}`,
    `--user-data-dir=${options.profileDir}`,
    '--profile-directory=Default',
    '--disable-features=ProfilePickerOnStartup',
    '--no-first-run',
    '--no-default-browser-check',
    ...(options.windowSize ? [`--window-size=${options.windowSize}`] : [])
  ]

  if (options.useProxy === true) {
    const proxy = getPlaywrightProxy({ includeBypass: true })
    if (proxy) {
      args.push(`--proxy-server=${proxy.server}`)
      if (proxy.bypass) {
        args.push(`--proxy-bypass-list=${proxy.bypass}`)
      }
    }
  }

  return args
}

/** 构造 Playwright 回退路径参数：启用 OS 沙箱、移除自动化标记、不覆盖真实 UA。 */
export function buildPlaywrightFallbackOptions(options: PlaywrightFallbackOptions): {
  headless: boolean
  chromiumSandbox: boolean
  ignoreDefaultArgs: string[]
  viewport: { width: number; height: number } | null
  args: string[]
} {
  const width = options.windowSize?.width ?? 1280
  const height = options.windowSize?.height ?? 900
  const args = [
    '--disable-blink-features=AutomationControlled',
    ...(options.headless ? [] : [`--window-size=${width},${height}`]),
    ...(options.profileMode
      ? [
          '--profile-directory=Default',
          '--disable-features=ProfilePickerOnStartup',
          '--no-first-run',
          '--no-default-browser-check'
        ]
      : []),
    ...(options.extraArgs ?? [])
  ]

  return {
    headless: options.headless,
    chromiumSandbox: shouldUseChromiumSandbox(options.platform),
    ignoreDefaultArgs: ['--enable-automation'],
    viewport: options.headless ? { width, height } : null,
    args
  }
}

/** 探测指定 CDP 端口是否已就绪。 */
export async function isCdpAlive(cdpUrl: string): Promise<boolean> {
  try {
    const res = await fetch(`${cdpUrl}/json/version`, {
      signal: AbortSignal.timeout(1500)
    })
    return res.ok
  } catch {
    return false
  }
}

/** 轮询等待 CDP 端口就绪；若进程提前退出可通过 `shouldAbort` 立即中止等待。 */
export async function waitForCdpReady(
  cdpUrl: string,
  timeoutMs: number,
  shouldAbort?: () => boolean
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (shouldAbort?.()) return false
    await delay(350)
    if (shouldAbort?.()) return false
    if (await isCdpAlive(cdpUrl)) return true
  }
  return false
}

/** 安全终止尚未退出的浏览器子进程。 */
export function killChildSafely(child: ChildProcess | null | undefined): void {
  if (!child || child.killed || child.exitCode !== null) return
  try {
    child.kill()
  } catch {
    // 忽略已退出的子进程
  }
}

/** 先发送 CDP `Browser.close` 让 Chrome 优雅落盘 Cookie 与 Profile，超时再强杀兜底。 */
export async function gracefulCloseCdpBrowser(
  browser: Browser | null | undefined,
  child: ChildProcess | null | undefined,
  options?: { childExitPromise?: Promise<void>; timeoutMs?: number }
): Promise<void> {
  if (browser) {
    try {
      const connected = typeof browser.isConnected === 'function' ? browser.isConnected() : true
      if (connected && typeof browser.newBrowserCDPSession === 'function') {
        const cdp = await browser.newBrowserCDPSession()
        await waitWithTimeout(cdp.send('Browser.close'), 1_200)
      }
    } catch {
      // 忽略浏览器已关闭时的 CDP 通信异常
    }
  }

  if (child && child.exitCode === null && !child.killed) {
    const waitExit =
      options?.childExitPromise ??
      new Promise<void>((resolveExit) => {
        if (typeof child.once !== 'function') {
          resolveExit()
          return
        }
        child.once('exit', () => resolveExit())
        child.once('error', () => resolveExit())
      })
    await waitWithTimeout(waitExit, options?.timeoutMs ?? 2_500)
  }

  if (browser) {
    await browser.close().catch(() => undefined)
  }

  if (child && child.exitCode === null && !child.killed) {
    killChildSafely(child)
  }
}

/** 以原生浏览器（含完整 OS 沙箱、无 `--no-sandbox`）启动独立目录实例并通过 CDP 连接控制。 */
export async function launchNativeBrowserCdp(
  chromium: typeof PlaywrightChromium,
  options: LaunchNativeBrowserCdpOptions
): Promise<NativeBrowserCdpSession> {
  mkdirSync(options.profileDir, { recursive: true })
  const executablePath = findBrowserExecutable()
  if (!executablePath) {
    throw new Error('未找到可用的 Chrome 或 Edge 浏览器，无法启动原生会话窗口')
  }

  const port = await allocateFreePort()
  const cdpUrl = `http://127.0.0.1:${port}`
  const args = buildNativeChromeArgs({
    profileDir: options.profileDir,
    port,
    windowSize: options.windowSize ?? '1280,860',
    ...(options.headless !== undefined ? { headless: options.headless } : {}),
    ...(options.useProxy !== undefined ? { useProxy: options.useProxy } : {}),
    ...(options.extraArgs ? { extraArgs: options.extraArgs } : {})
  })

  const child = spawn(executablePath, args, {
    detached: Boolean(options.detached),
    stdio: 'ignore',
    windowsHide: Boolean(options.headless)
  })
  if (options.detached) {
    child.unref()
  }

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
    const ready = await waitForCdpReady(cdpUrl, options.timeoutMs ?? 20_000, () => childExited)
    if (!ready) {
      throw new Error(
        `浏览器 CDP (${port}) 启动失败或超时；若已有窗口占用了该账号隔离目录，请先关闭后重试`
      )
    }

    const browser = await chromium.connectOverCDP(cdpUrl)
    const context = browser.contexts()[0] ?? (await browser.newContext())
    let closed = false

    return {
      browser,
      context,
      cdpUrl,
      close: async () => {
        if (closed) return
        closed = true
        await gracefulCloseCdpBrowser(browser, child, { childExitPromise })
      },
      isClosed: () => closed || childExited || !browser.isConnected()
    }
  } catch (error) {
    killChildSafely(child)
    throw error
  }
}
