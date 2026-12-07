import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const CANDIDATE_BASE_URLS = ['http://127.0.0.1:18610', 'http://127.0.0.1:18600']
const AUTO_STARTABLE_LOOPBACK_ORIGINS = new Set([
  'http://127.0.0.1:18610',
  'http://localhost:18610',
  'http://127.0.0.1:18600',
  'http://localhost:18600'
])
const PROBE_TIMEOUT_MS = 2_500
const DEFAULT_TIMEOUT_MS = 90_000
const AUTO_START_WAIT_MS = 10_000
const AUTO_START_POLL_MS = 250
const CSRF_ORIGIN = 'http://127.0.0.1:18620'

function normalizeBaseUrl(rawUrl: string | null | undefined): string | null {
  const trimmed = (rawUrl ?? '').trim().replace(/\/+$/, '')
  if (!trimmed) return null
  return trimmed.replace(/\/api\/v1$/i, '').replace(/\/+$/, '')
}

/** 判断目标地址是否为空或指向本地 GoodNews 默认回环端口（18610/18600），允许断线自动重探与静默拉起。 */
export function isAutoStartableLoopbackUrl(rawUrl: string | null | undefined): boolean {
  const normalized = normalizeBaseUrl(rawUrl)
  if (!normalized) return true
  try {
    const parsed = new URL(normalized)
    if (parsed.pathname !== '/' && parsed.pathname !== '') return false
    return AUTO_STARTABLE_LOOPBACK_ORIGINS.has(parsed.origin.toLowerCase())
  } catch {
    return false
  }
}

export type GoodNewsSseBatchSummary = {
  label: string
  status: string
  count: number
  error?: string
}

export type GoodNewsCaptureStreamResult = {
  batches: GoodNewsSseBatchSummary[]
  usedAccounts: string[]
  warnings: string[]
  totalItems: number
  newCount?: number
  error?: string
}

export interface GoodNewsClient {
  requestJson<T = unknown>(
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    apiPath: string,
    body?: unknown,
    timeoutMs?: number
  ): Promise<T>
  requestBuffer?(apiPath: string, timeoutMs?: number): Promise<{ buffer: Buffer; contentType: string }>
  streamCapture(apiPath: string, body: unknown, timeoutMs?: number): Promise<GoodNewsCaptureStreamResult>
}

export class GoodNewsHttpClient implements GoodNewsClient {
  private resolvedBaseUrl: string | null
  private readonly hasProgrammaticBaseUrl: boolean
  private readonly configuredEnvBaseUrl: string | null
  private autoStartPromise: Promise<string | null> | null = null

  constructor(explicitBaseUrl?: string) {
    const normalizedExplicit = normalizeBaseUrl(explicitBaseUrl)
    const normalizedEnv = normalizeBaseUrl(process.env.GOODNEWS_API_URL)
    this.hasProgrammaticBaseUrl = normalizedExplicit !== null
    this.configuredEnvBaseUrl = normalizedEnv
    this.resolvedBaseUrl = normalizedExplicit ?? normalizedEnv
  }

  private async probeHealth(baseUrl: string, timeoutMs = PROBE_TIMEOUT_MS): Promise<boolean> {
    try {
      const res = await fetch(`${baseUrl}/api/v1/health`, {
        signal: AbortSignal.timeout(timeoutMs)
      })
      return res.ok
    } catch {
      return false
    }
  }

  private canSilentAutoStart(): boolean {
    if (this.hasProgrammaticBaseUrl) return false
    if (!isAutoStartableLoopbackUrl(this.resolvedBaseUrl ?? this.configuredEnvBaseUrl)) {
      return false
    }
    if (process.env.GOODNEWS_AUTO_START === 'false') return false
    if (process.env.NODE_ENV === 'test') return false
    return true
  }

  /** 当本地 18610/18600 均未运行时，静默拉起已编译的本地后端服务（严格隐藏窗口，绝不弹黑框）。 */
  private async trySilentAutoStart(): Promise<string | null> {
    if (!this.canSilentAutoStart()) return null
    if (this.autoStartPromise) return this.autoStartPromise

    this.autoStartPromise = (async () => {
      const moduleDir = path.dirname(fileURLToPath(import.meta.url))
      const serverDir = path.resolve(moduleDir, '../../server')
      const entryFile = path.join(serverDir, 'dist', 'main.js')
      if (!existsSync(entryFile)) return null

      let inferredPort = '18610'
      if (this.configuredEnvBaseUrl) {
        try {
          const parsedEnv = new URL(this.configuredEnvBaseUrl)
          if (parsedEnv.port) inferredPort = parsedEnv.port
        } catch {
          // 忽略异常 URL，回退默认开发端口
        }
      }
      const port = (process.env.GOODNEWS_AUTO_START_PORT ?? inferredPort).trim() || '18610'
      const defaultDataDir = port === '18600' ? 'data' : 'data-dev'
      const dataDir = (process.env.DATA_DIR ?? defaultDataDir).trim() || defaultDataDir
      const targetUrl = `http://127.0.0.1:${port}`

      try {
        const child = spawn(process.execPath, [entryFile], {
          cwd: serverDir,
          env: {
            ...process.env,
            PORT: port,
            DATA_DIR: dataDir
          },
          detached: true,
          stdio: 'ignore',
          windowsHide: true
        })
        child.unref()
      } catch {
        return null
      }

      const deadline = Date.now() + AUTO_START_WAIT_MS
      while (Date.now() < deadline) {
        if (await this.probeHealth(targetUrl, 1_000)) {
          return targetUrl
        }
        await new Promise((resolve) => setTimeout(resolve, AUTO_START_POLL_MS))
      }
      return null
    })()

    try {
      return await this.autoStartPromise
    } finally {
      this.autoStartPromise = null
    }
  }

  async resolveBaseUrl(): Promise<string> {
    if (this.resolvedBaseUrl) return this.resolvedBaseUrl

    for (const candidate of CANDIDATE_BASE_URLS) {
      if (await this.probeHealth(candidate)) {
        this.resolvedBaseUrl = candidate
        return candidate
      }
    }

    const autoStarted = await this.trySilentAutoStart()
    if (autoStarted) {
      this.resolvedBaseUrl = autoStarted
      return autoStarted
    }

    throw new Error(
      `无法连接 GoodNews 本地后端（已探测 ${CANDIDATE_BASE_URLS.join(' / ')}，且自动静默拉起未就绪）。请先运行 pnpm --filter @goodnews/server build 或项目根目录的 start-dev.bat，或设置 GOODNEWS_API_URL。`
    )
  }

  private async execFetch(
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    apiPath: string,
    body?: unknown,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    allowReconnectRetry = true
  ): Promise<Response> {
    const base = await this.resolveBaseUrl()
    const cleanPath = apiPath.startsWith('/') ? apiPath : `/${apiPath}`
    const url = `${base}/api/v1${cleanPath}`
    const headers: Record<string, string> = {
      origin: CSRF_ORIGIN,
      accept: 'application/json, text/event-stream'
    }
    const init: RequestInit = {
      method,
      headers,
      signal: AbortSignal.timeout(timeoutMs)
    }
    if (body !== undefined && method !== 'GET') {
      headers['content-type'] = 'application/json'
      init.body = JSON.stringify(body)
    }
    try {
      return await fetch(url, init)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      const causeCode =
        err instanceof Error && err.cause && typeof err.cause === 'object' && 'code' in err.cause
          ? String((err.cause as { code?: unknown }).code ?? '')
          : ''
      const isConnRefused =
        method === 'GET'
          ? err instanceof TypeError ||
            /fetch failed|ECONNREFUSED|ECONNRESET|socket/i.test(`${msg} ${causeCode}`)
          : /ECONNREFUSED/i.test(`${msg} ${causeCode}`) ||
            (err instanceof TypeError && /fetch failed/i.test(msg))
      const canRecoverLoopback =
        !this.hasProgrammaticBaseUrl &&
        isAutoStartableLoopbackUrl(this.resolvedBaseUrl) &&
        process.env.GOODNEWS_AUTO_START !== 'false' &&
        process.env.NODE_ENV !== 'test'
      if (canRecoverLoopback && isConnRefused) {
        this.resolvedBaseUrl = null
        if (allowReconnectRetry) {
          await this.resolveBaseUrl()
          return this.execFetch(method, apiPath, body, timeoutMs, false)
        }
      }
      throw new Error(`请求 GoodNews 接口失败 (${url})：${msg}`)
    }
  }

  async requestJson<T = unknown>(
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    apiPath: string,
    body?: unknown,
    timeoutMs = DEFAULT_TIMEOUT_MS
  ): Promise<T> {
    const res = await this.execFetch(method, apiPath, body, timeoutMs)
    const text = await res.text()
    let parsed: unknown = null
    if (text) {
      try {
        parsed = JSON.parse(text)
      } catch {
        parsed = text
      }
    }
    if (!res.ok) {
      let msg = `HTTP ${res.status}: ${text.slice(0, 200)}`
      if (parsed && typeof parsed === 'object' && 'error' in parsed) {
        const rawErr = (parsed as { error?: unknown }).error
        if (typeof rawErr === 'string' && rawErr.trim()) {
          msg = rawErr
        } else if (rawErr && typeof rawErr === 'object' && 'message' in rawErr) {
          const innerMsg = (rawErr as { message?: unknown }).message
          msg = typeof innerMsg === 'string' && innerMsg.trim() ? innerMsg : JSON.stringify(rawErr)
        } else if (rawErr !== undefined) {
          msg = JSON.stringify(rawErr)
        }
      }
      throw new Error(msg)
    }
    return parsed as T
  }

  async requestBuffer(
    apiPath: string,
    timeoutMs = DEFAULT_TIMEOUT_MS
  ): Promise<{ buffer: Buffer; contentType: string }> {
    const MAX_BUFFER_BYTES = 8 * 1024 * 1024
    const clean = apiPath.replace(/^\/api\/v1(?=\/)/i, '')
    const res = await this.execFetch('GET', clean, undefined, timeoutMs)
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined)
      throw new Error(`下载缓存媒体失败（HTTP ${res.status}）`)
    }
    const declaredLen = Number(res.headers.get('content-length') ?? '')
    if (Number.isFinite(declaredLen) && declaredLen > MAX_BUFFER_BYTES) {
      await res.body?.cancel().catch(() => undefined)
      throw new Error('下载缓存媒体体积超出 8MB 上限')
    }
    let buffer: Buffer
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader()
      const chunks: Uint8Array[] = []
      let total = 0
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          if (!value || value.byteLength === 0) continue
          total += value.byteLength
          if (total > MAX_BUFFER_BYTES) {
            await reader.cancel().catch(() => undefined)
            throw new Error('下载缓存媒体体积超出 8MB 上限')
          }
          chunks.push(value)
        }
      } finally {
        reader.releaseLock()
      }
      buffer = Buffer.concat(chunks, total)
    } else {
      buffer = Buffer.from(await res.arrayBuffer())
      if (buffer.length > MAX_BUFFER_BYTES) {
        throw new Error('下载缓存媒体体积超出 8MB 上限')
      }
    }
    const contentType = res.headers.get('content-type') ?? 'application/octet-stream'
    return { buffer, contentType }
  }

  async streamCapture(
    apiPath: string,
    body: unknown,
    timeoutMs = 120_000
  ): Promise<GoodNewsCaptureStreamResult> {
    const res = await this.execFetch('POST', apiPath, body, timeoutMs)
    const raw = await res.text()
    if (!res.ok) {
      throw new Error(`流式刷新失败（HTTP ${res.status}）：${raw.slice(0, 200)}`)
    }
    const batches: GoodNewsSseBatchSummary[] = []
    let usedAccounts: string[] = []
    let warnings: string[] = []
    let totalItems = 0
    let newCount: number | undefined
    let streamError: string | undefined

    for (const line of raw.split(/\r?\n/)) {
      if (!line.startsWith('data: ')) continue
      try {
        const ev = JSON.parse(line.slice(6)) as {
          type?: string
          label?: string
          status?: string
          count?: number
          error?: string
          message?: string
          result?: {
            items?: unknown[]
            posts?: unknown[]
            fetchedCount?: number
            newCount?: number
            usedAccounts?: string[]
            warnings?: string[]
          }
        }
        if (ev.type === 'batch_done') {
          batches.push({
            label: ev.label ?? '',
            status: ev.status ?? 'ok',
            count: ev.count ?? 0,
            ...(ev.error ? { error: ev.error } : {})
          })
        } else if (ev.type === 'done' && ev.result) {
          if (typeof ev.result.fetchedCount === 'number') {
            totalItems = ev.result.fetchedCount
          } else if (Array.isArray(ev.result.posts)) {
            totalItems = ev.result.posts.length
          } else if (Array.isArray(ev.result.items)) {
            totalItems = ev.result.items.length
          }
          if (typeof ev.result.newCount === 'number') {
            newCount = ev.result.newCount
          }
          usedAccounts = ev.result.usedAccounts ?? []
          warnings = ev.result.warnings ?? []
        } else if (ev.type === 'error' && ev.message) {
          streamError = ev.message
        }
      } catch {
        // 忽略非法行
      }
    }

    if (totalItems === 0 && batches.length > 0) {
      totalItems = batches.reduce((sum, b) => sum + (b.count || 0), 0)
    }

    return {
      batches,
      usedAccounts,
      warnings,
      totalItems,
      ...(newCount !== undefined ? { newCount } : {}),
      ...(streamError ? { error: streamError } : {})
    }
  }
}
