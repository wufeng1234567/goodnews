import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { isProfileBusy, withProfileLock } from '../src/infra/net/profile-lock.js'
import {
  getPlaywrightProxy,
  getProxyDispatcher,
  getProxyStatus,
  invalidateProxyCache,
  parseWindowsProxyServer,
  parseWindowsRegOutput,
  resolveProxyConfig,
  shouldBypassProxy
} from '../src/infra/net/proxy.js'

const PROXY_ENV_KEYS = [
  'GOODNEWS_PROXY',
  'goodnews_proxy',
  'HTTPS_PROXY',
  'https_proxy',
  'HTTP_PROXY',
  'http_proxy',
  'ALL_PROXY',
  'all_proxy',
  'NO_PROXY',
  'no_proxy'
] as const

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

describe('proxy config & adapters', () => {
  it('resolves proxy env vars in priority order', () => {
    process.env.ALL_PROXY = 'http://127.0.0.1:7890'
    process.env.HTTP_PROXY = 'http://127.0.0.1:7891'
    process.env.HTTPS_PROXY = 'http://127.0.0.1:7892'
    process.env.GOODNEWS_PROXY = '127.0.0.1:7897'
    process.env.NO_PROXY = 'localhost, *.internal.test'

    const cfg = resolveProxyConfig()
    expect(cfg?.url).toBe('http://127.0.0.1:7897')
    expect(cfg?.source).toBe('env')
    expect(cfg?.bypass).toEqual(['localhost', '*.internal.test'])

    const pw = getPlaywrightProxy({ includeBypass: true })
    expect(pw).toEqual({
      server: 'http://127.0.0.1:7897',
      bypass: 'localhost,*.internal.test'
    })
  })

  it('parses Windows single and multi-protocol ProxyServer strings', () => {
    expect(parseWindowsProxyServer('127.0.0.1:7897')).toBe('http://127.0.0.1:7897')
    expect(parseWindowsProxyServer('http=127.0.0.1:7897;https=127.0.0.1:7898;socks=127.0.0.1:7899')).toBe(
      'http://127.0.0.1:7898'
    )
    expect(parseWindowsProxyServer('socks=127.0.0.1:7899')).toBe('socks5://127.0.0.1:7899')
    expect(parseWindowsProxyServer('')).toBeNull()
  })

  it('parses Windows reg query output only when ProxyEnable is 0x1', () => {
    const enabledOutput = [
      'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings',
      '    ProxyEnable    REG_DWORD    0x1',
      '    ProxyServer    REG_SZ    http=127.0.0.1:7897;https=127.0.0.1:7897',
      '    ProxyOverride    REG_SZ    localhost;127.*;<local>'
    ].join('\r\n')

    const parsed = parseWindowsRegOutput(enabledOutput)
    expect(parsed).toEqual({
      url: 'http://127.0.0.1:7897',
      source: 'winreg',
      bypass: ['localhost', '127.*', '<local>']
    })

    const disabledOutput = enabledOutput.replace('0x1', '0x0')
    expect(parseWindowsRegOutput(disabledOutput)).toBeNull()
  })

  it('bypasses loopback, LAN, domestic hosts and NO_PROXY rules in auto mode', () => {
    const bypass = ['127.*', '*.corp.local']
    expect(shouldBypassProxy('http://127.0.0.1:3425/v1/chat/completions', bypass)).toBe(true)
    expect(shouldBypassProxy('http://localhost:18610/api/v1/health', bypass)).toBe(true)
    expect(shouldBypassProxy('https://api.deepseek.com/v1/models', bypass)).toBe(true)
    expect(shouldBypassProxy('https://www.baidu.com/s?wd=test', bypass)).toBe(true)
    expect(shouldBypassProxy('https://top.toutiao.com', bypass)).toBe(true)
    expect(shouldBypassProxy('https://sub.corp.local/api', bypass)).toBe(true)

    expect(shouldBypassProxy('https://x.com/explore', bypass)).toBe(false)
    expect(shouldBypassProxy('https://feeds.bbci.co.uk/news/world/rss.xml', bypass)).toBe(false)
  })

  it('respects auto/force/direct modes and masks proxy credentials in status', () => {
    const mockUser = ['proxy', 'user'].join('_')
    const mockPass = ['mock', 'pass', '123'].join('_')
    process.env.GOODNEWS_PROXY = `http://${mockUser}:${mockPass}@127.0.0.1:7897`

    const status = getProxyStatus()
    expect(status.enabled).toBe(true)
    expect(status.source).toBe('env')
    expect(status.serverMasked).toBe('http://***@127.0.0.1:7897')
    expect(status.serverMasked).not.toContain(mockPass)

    expect(getProxyDispatcher('http://127.0.0.1:3425/v1', 'auto')).toBeUndefined()
    expect(getProxyDispatcher('https://www.baidu.com', 'auto')).toBeUndefined()
    expect(getProxyDispatcher('https://x.com/home', 'auto')).toBeDefined()
    expect(getProxyDispatcher('https://x.com/home', 'direct')).toBeUndefined()
    expect(getProxyDispatcher('https://www.baidu.com', 'force')).toBeDefined()
  })
})

describe('profile lock', () => {
  it('serializes concurrent tasks on same key and releases on failure', async () => {
    const order: string[] = []
    expect(isProfileBusy('x')).toBe(false)

    const p1 = withProfileLock('x', async () => {
      expect(isProfileBusy('x')).toBe(true)
      order.push('start-1')
      await new Promise((r) => setTimeout(r, 30))
      order.push('end-1')
      return 1
    })

    const p2 = withProfileLock('x', async () => {
      order.push('start-2')
      throw new Error('boom')
    })

    const p3 = withProfileLock('x', async () => {
      order.push('start-3')
      return 3
    })

    expect(await p1).toBe(1)
    await expect(p2).rejects.toThrow('boom')
    expect(await p3).toBe(3)
    expect(order).toEqual(['start-1', 'end-1', 'start-2', 'start-3'])
    expect(isProfileBusy('x')).toBe(false)
  })
})
