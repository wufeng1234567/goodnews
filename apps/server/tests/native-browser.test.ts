import { EventEmitter } from 'node:events'
import type { ChildProcess } from 'node:child_process'
import type { Browser } from 'playwright-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildNativeChromeArgs,
  buildPlaywrightFallbackOptions,
  gracefulCloseCdpBrowser,
  shouldUseChromiumSandbox
} from '../src/infra/net/native-browser.js'
import { invalidateProxyCache } from '../src/infra/net/proxy.js'

const PROXY_ENV_KEYS = ['GOODNEWS_PROXY', 'HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY', 'NO_PROXY'] as const
const savedEnv: Record<string, string | undefined> = {}

beforeEach(() => {
  for (const key of PROXY_ENV_KEYS) {
    savedEnv[key] = process.env[key]
    delete process.env[key]
  }
  invalidateProxyCache()
})

afterEach(() => {
  for (const key of PROXY_ENV_KEYS) {
    const prev = savedEnv[key]
    if (prev === undefined) delete process.env[key]
    else process.env[key] = prev
  }
  invalidateProxyCache()
})

describe('native-browser helpers', () => {
  it('builds native Chrome args without --no-sandbox/--enable-automation and scopes proxy to useProxy=true', () => {
    process.env.HTTPS_PROXY = 'http://127.0.0.1:7897'
    process.env.NO_PROXY = 'localhost,127.0.0.1'
    invalidateProxyCache()

    const domesticArgs = buildNativeChromeArgs({
      profileDir: 'C:\\data\\profiles\\jd',
      port: 19001,
      windowSize: '1280,860',
      useProxy: false
    })
    expect(domesticArgs).toContain('--remote-debugging-port=19001')
    expect(domesticArgs).toContain('--user-data-dir=C:\\data\\profiles\\jd')
    expect(domesticArgs).toContain('--window-size=1280,860')
    expect(domesticArgs).not.toContain('--no-sandbox')
    expect(domesticArgs).not.toContain('--enable-automation')
    expect(domesticArgs.some((arg) => arg.startsWith('--proxy-server='))).toBe(false)

    const xArgs = buildNativeChromeArgs({
      profileDir: 'C:\\data\\profiles\\x',
      port: 19002,
      windowSize: '1440,900',
      headless: true,
      useProxy: true
    })
    expect(xArgs).toContain('--headless=new')
    expect(xArgs).toContain('--proxy-server=http://127.0.0.1:7897')
    expect(xArgs).toContain('--proxy-bypass-list=localhost,127.0.0.1')
    expect(xArgs).not.toContain('--no-sandbox')
    expect(xArgs).not.toContain('--enable-automation')
  })

  it('enables Chromium OS sandbox on Windows and macOS only', () => {
    expect(shouldUseChromiumSandbox('win32')).toBe(true)
    expect(shouldUseChromiumSandbox('darwin')).toBe(true)
    expect(shouldUseChromiumSandbox('linux')).toBe(false)
  })

  it('builds Playwright fallback options without userAgent override or automation infobar flags', () => {
    const headedOpts = buildPlaywrightFallbackOptions({
      headless: false,
      windowSize: { width: 1280, height: 900 },
      profileMode: true,
      platform: 'win32'
    })
    expect(headedOpts.chromiumSandbox).toBe(true)
    expect(headedOpts.ignoreDefaultArgs).toEqual(['--enable-automation'])
    expect(headedOpts.viewport).toBeNull()
    expect(headedOpts.args).toContain('--window-size=1280,900')
    expect(headedOpts.args).toContain('--disable-blink-features=AutomationControlled')
    expect(headedOpts.args).toContain('--profile-directory=Default')
    expect('userAgent' in headedOpts).toBe(false)

    const headlessOpts = buildPlaywrightFallbackOptions({
      headless: true,
      windowSize: { width: 1280, height: 900 },
      platform: 'linux'
    })
    expect(headlessOpts.chromiumSandbox).toBe(false)
    expect(headlessOpts.viewport).toEqual({ width: 1280, height: 900 })
    expect(headlessOpts.args.some((arg) => arg.startsWith('--window-size='))).toBe(false)
    expect('userAgent' in headlessOpts).toBe(false)
  })

  it('gracefulCloseCdpBrowser flushes profile via CDP Browser.close without killing cleanly exited child', async () => {
    const emitter = new EventEmitter() as EventEmitter & {
      exitCode: number | null
      killed: boolean
      kill: ReturnType<typeof vi.fn>
    }
    emitter.exitCode = null
    emitter.killed = false
    emitter.kill = vi.fn()

    const send = vi.fn(async (method: string) => {
      if (method === 'Browser.close') {
        queueMicrotask(() => {
          emitter.exitCode = 0
          emitter.emit('exit', 0)
        })
      }
    })
    const browserClose = vi.fn(async () => undefined)
    const fakeBrowser = {
      isConnected: () => true,
      newBrowserCDPSession: async () => ({ send }),
      close: browserClose
    } as unknown as Browser

    await gracefulCloseCdpBrowser(fakeBrowser, emitter as unknown as ChildProcess, { timeoutMs: 300 })

    expect(send).toHaveBeenCalledWith('Browser.close')
    expect(browserClose).toHaveBeenCalledTimes(1)
    expect(emitter.kill).not.toHaveBeenCalled()
  })

  it('gracefulCloseCdpBrowser falls back to child.kill() if child ignores Browser.close past timeout', async () => {
    const emitter = new EventEmitter() as EventEmitter & {
      exitCode: number | null
      killed: boolean
      kill: ReturnType<typeof vi.fn>
    }
    emitter.exitCode = null
    emitter.killed = false
    emitter.kill = vi.fn()

    const send = vi.fn(async () => undefined)
    const browserClose = vi.fn(async () => undefined)
    const fakeBrowser = {
      isConnected: () => true,
      newBrowserCDPSession: async () => ({ send }),
      close: browserClose
    } as unknown as Browser

    await gracefulCloseCdpBrowser(fakeBrowser, emitter as unknown as ChildProcess, { timeoutMs: 25 })

    expect(send).toHaveBeenCalledWith('Browser.close')
    expect(browserClose).toHaveBeenCalledTimes(1)
    expect(emitter.kill).toHaveBeenCalledTimes(1)
  })
})
