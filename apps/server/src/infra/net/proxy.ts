import { execSync } from 'node:child_process'
import { fetch, ProxyAgent, type Dispatcher } from 'undici'

export type ProxySource = 'env' | 'winreg' | 'none'

export type ProxyConfig = {
  url: string
  source: Exclude<ProxySource, 'none'>
  bypass: string[]
}

export type ProxyFetchMode = 'auto' | 'force' | 'direct'

export type ProxyFetchOptions = {
  mode?: ProxyFetchMode
}

export type ProxyStatus = {
  enabled: boolean
  serverMasked: string | null
  source: ProxySource
}

const CACHE_TTL_MS = 30_000

const DOMESTIC_DIRECT_HOSTS = [
  'toutiao.com',
  'baidu.com',
  'bilibili.com',
  'weibo.com',
  'ithome.com',
  'sspai.com',
  'sogou.com',
  'cn.bing.com',
  'api.deepseek.com'
] as const

const ENV_PROXY_KEYS = [
  'GOODNEWS_PROXY',
  'goodnews_proxy',
  'HTTPS_PROXY',
  'https_proxy',
  'HTTP_PROXY',
  'http_proxy',
  'ALL_PROXY',
  'all_proxy'
] as const

let cachedConfig: { expiresAt: number; config: ProxyConfig | null } | null = null
let cachedAgentUrl: string | null = null
let cachedAgent: ProxyAgent | undefined

function normalizeProxyUrl(raw: string, defaultScheme: 'http' | 'socks5' = 'http'): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const withScheme = trimmed.includes('://') ? trimmed : `${defaultScheme}://${trimmed}`
  try {
    const parsed = new URL(withScheme)
    if (!parsed.hostname) return null
    return parsed.toString().replace(/\/$/, '')
  } catch {
    return null
  }
}

/** 解析 Windows 注册表 ProxyServer 字段（支持单地址或 http=...;https=...;socks=... 分段串）。 */
export function parseWindowsProxyServer(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null

  if (!trimmed.includes('=')) {
    return normalizeProxyUrl(trimmed, 'http')
  }

  const pairs = new Map<string, string>()
  for (const part of trimmed.split(';')) {
    const eq = part.indexOf('=')
    if (eq <= 0) continue
    const scheme = part.slice(0, eq).trim().toLowerCase()
    const addr = part.slice(eq + 1).trim()
    if (addr) pairs.set(scheme, addr)
  }

  const httpsVal = pairs.get('https')
  if (httpsVal) return normalizeProxyUrl(httpsVal, 'http')

  const httpVal = pairs.get('http')
  if (httpVal) return normalizeProxyUrl(httpVal, 'http')

  const socksVal = pairs.get('socks')
  if (socksVal) return normalizeProxyUrl(socksVal, 'socks5')

  return null
}

function splitBypassList(raw: string | undefined): string[] {
  if (!raw) return []
  return raw
    .split(/[,;]+/)
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean)
}

/** 解析 `reg query` 文本输出，方便单元测试纯逻辑覆盖。 */
export function parseWindowsRegOutput(output: string): ProxyConfig | null {
  if (!/ProxyEnable\s+REG_DWORD\s+0x0*1\b/i.test(output)) return null
  const serverMatch = output.match(/ProxyServer\s+REG_SZ\s+([^\r\n]+)/i)
  const serverRaw = serverMatch?.[1]?.trim()
  if (!serverRaw) return null

  const url = parseWindowsProxyServer(serverRaw)
  if (!url) return null

  const overrideMatch = output.match(/ProxyOverride\s+REG_SZ\s+([^\r\n]+)/i)
  const bypass = splitBypassList(overrideMatch?.[1])
  return { url, source: 'winreg', bypass }
}

function readEnvProxy(): ProxyConfig | null {
  for (const key of ENV_PROXY_KEYS) {
    const val = process.env[key]
    if (!val || !val.trim()) continue
    const url = normalizeProxyUrl(val, 'http')
    if (!url) continue
    const bypass = splitBypassList(process.env.NO_PROXY ?? process.env.no_proxy)
    return { url, source: 'env', bypass }
  }
  return null
}

function readWindowsProxy(): ProxyConfig | null {
  if (process.platform !== 'win32') return null
  try {
    const output = execSync(
      'reg query "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings"',
      { encoding: 'utf8', timeout: 1500, windowsHide: true }
    )
    return parseWindowsRegOutput(output)
  } catch {
    return null
  }
}

/** 30s TTL 解析本机代理：环境变量优先，Windows 下回退注册表，支持运行期切换。 */
export function resolveProxyConfig(): ProxyConfig | null {
  const now = Date.now()
  if (cachedConfig && now < cachedConfig.expiresAt) {
    return cachedConfig.config
  }

  const config = readEnvProxy() ?? readWindowsProxy()
  cachedConfig = {
    expiresAt: now + CACHE_TTL_MS,
    config
  }

  // 代理变更或关闭时清理旧连接池，避免继续复用失效隧道
  const nextUrl = config?.url ?? null
  if (cachedAgent && cachedAgentUrl !== nextUrl) {
    const stale = cachedAgent
    cachedAgent = undefined
    cachedAgentUrl = null
    void stale.close().catch(() => undefined)
  }

  return config
}

/** 强制清除代理缓存及复用连接池（供测试或手动刷新使用）。 */
export function invalidateProxyCache(): void {
  cachedConfig = null
  if (cachedAgent) {
    const stale = cachedAgent
    cachedAgent = undefined
    cachedAgentUrl = null
    void stale.close().catch(() => undefined)
  }
}

function hostMatchesPattern(hostname: string, pattern: string): boolean {
  if (!pattern) return false
  if (pattern === '*') return true
  if (pattern === '<local>') return !hostname.includes('.')

  const clean = pattern.replace(/:\d+$/, '').toLowerCase()
  if (!clean) return false

  if (clean.includes('*')) {
    const escaped = clean.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')
    return new RegExp(`^${escaped}$`, 'i').test(hostname)
  }

  const bare = clean.startsWith('.') ? clean.slice(1) : clean
  return hostname === bare || hostname.endsWith(`.${bare}`)
}

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const bare = hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase()
  if (bare === 'localhost' || bare === '127.0.0.1' || bare === '::1') return true
  if (bare.endsWith('.local') || bare.endsWith('.localhost') || bare.endsWith('.internal')) return true
  if (bare.startsWith('10.') || bare.startsWith('192.168.')) return true

  const match172 = bare.match(/^172\.(\d{1,3})\./)
  if (match172?.[1]) {
    const second = Number(match172[1])
    if (second >= 16 && second <= 31) return true
  }
  return false
}

/** 判断目标 URL 在 auto 模式下是否应绕过代理直连（环回、局域网、国内常见热榜与自定义 bypass）。 */
export function shouldBypassProxy(targetUrl: string, bypassList: string[] = []): boolean {
  let hostname = ''
  try {
    hostname = new URL(targetUrl).hostname.toLowerCase()
  } catch {
    return true
  }

  if (!hostname || isPrivateOrLoopbackHost(hostname)) return true

  for (const host of DOMESTIC_DIRECT_HOSTS) {
    if (hostname === host || hostname.endsWith(`.${host}`)) return true
  }

  for (const pattern of bypassList) {
    if (hostMatchesPattern(hostname, pattern)) return true
  }

  return false
}

function getOrCreateAgent(url: string): ProxyAgent | undefined {
  if (cachedAgent && cachedAgentUrl === url) return cachedAgent
  if (cachedAgent) {
    const stale = cachedAgent
    void stale.close().catch(() => undefined)
  }
  try {
    cachedAgent = new ProxyAgent(url)
    cachedAgentUrl = url
    return cachedAgent
  } catch {
    cachedAgent = undefined
    cachedAgentUrl = null
    return undefined
  }
}

/** 获取 `undici` 复用的 `ProxyAgent`；未启用或命中直连规则时返回 undefined。 */
export function getProxyDispatcher(
  targetUrl?: string,
  mode: ProxyFetchMode = 'auto'
): Dispatcher | undefined {
  if (mode === 'direct') return undefined

  const config = resolveProxyConfig()
  if (!config) return undefined

  if (mode === 'auto' && targetUrl && shouldBypassProxy(targetUrl, config.bypass)) {
    return undefined
  }

  return getOrCreateAgent(config.url)
}

/** 统一外网请求入口：复用单例 ProxyAgent 连接池，按 mode 控制直连/强制代理/自动分流。 */
export function proxyFetch(
  url: string,
  init: Parameters<typeof fetch>[1] = {},
  options: ProxyFetchOptions = {}
): ReturnType<typeof fetch> {
  const mode = options.mode ?? 'auto'
  const dispatcher = getProxyDispatcher(url, mode)
  return fetch(url, {
    ...init,
    ...(dispatcher ? { dispatcher } : {})
  })
}

/** 为 Playwright 构造代理配置；无代理时返回 undefined 避免空串报错。 */
export function getPlaywrightProxy(options?: {
  includeBypass?: boolean
}): { server: string; bypass?: string } | undefined {
  const config = resolveProxyConfig()
  if (!config) return undefined

  const bypass = options?.includeBypass
    ? config.bypass.filter((entry) => entry && entry !== '<local>').join(',')
    : ''

  return bypass ? { server: config.url, bypass } : { server: config.url }
}

function maskProxyUrl(raw: string): string {
  try {
    const parsed = new URL(raw)
    const authPart = parsed.username || parsed.password ? '***@' : ''
    const portPart = parsed.port ? `:${parsed.port}` : ''
    return `${parsed.protocol}//${authPart}${parsed.hostname}${portPart}`
  } catch {
    return '****'
  }
}

/** 输出脱敏后的代理状态供状态栏展示，绝不暴露账密。 */
export function getProxyStatus(): ProxyStatus {
  const config = resolveProxyConfig()
  if (!config) {
    return { enabled: false, serverMasked: null, source: 'none' }
  }
  return {
    enabled: true,
    serverMasked: maskProxyUrl(config.url),
    source: config.source
  }
}
