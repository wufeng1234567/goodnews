import { createHash } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  renameSync,
  unlinkSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { join, resolve } from 'node:path'
import type { CachedImageItem } from '@goodnews/contracts'
import { isSafePublicHttpUrl } from '../../agent/local-web-tools.js'
import { proxyFetch } from '../../infra/net/proxy.js'

const MAX_IMAGE_BYTES = 8 * 1024 * 1024
const FETCH_TIMEOUT_MS = 15_000
const MAX_REDIRECT_HOPS = 4
const MAX_BATCH_CONCURRENCY = 4
const MAX_GLOBAL_CONCURRENT_FETCHES = 6
const MAX_CACHE_AGE_MS = 7 * 24 * 60 * 60 * 1000
const MAX_CACHE_TOTAL_BYTES = 200 * 1024 * 1024
const MAX_CACHE_FILES = 500
const CLEANUP_INTERVAL_MS = 5 * 60 * 1000
const CLEANUP_WRITE_BURST_FILES = 20
const CLEANUP_WRITE_BURST_BYTES = 32 * 1024 * 1024
const STALE_TMP_AGE_MS = 5 * 60 * 1000

const IMAGE_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const ALLOWED_EXT_TO_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif'
}

const CACHE_FILE_RE = /^[0-9a-f]{32}\.(png|jpg|webp|gif|avif)$/

export type MediaFetchFn = (
  url: string,
  init?: {
    headers?: Record<string, string>
    redirect?: 'manual' | 'follow' | 'error'
    signal?: AbortSignal
  }
) => Promise<{
  ok: boolean
  status: number
  headers: { get(name: string): string | null }
  body?: ReadableStream<Uint8Array> | null
  arrayBuffer(): Promise<ArrayBuffer>
}>

export type DetectedImageFormat = {
  mime: string
  ext: 'png' | 'jpg' | 'webp' | 'gif' | 'avif'
}

/** 通过文件头魔数识别安全位图格式（拒绝 SVG/HTML/脚本伪装），避免盲信远程扩展名或 Content-Type。 */
export function detectImageFormatFromBytes(buf: Buffer): DetectedImageFormat | null {
  if (buf.length < 12) return null

  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { mime: 'image/png', ext: 'png' }
  }

  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg' }
  }

  if (
    buf[0] === 0x47 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x38 &&
    (buf[4] === 0x37 || buf[4] === 0x39) &&
    buf[5] === 0x61
  ) {
    return { mime: 'image/gif', ext: 'gif' }
  }

  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return { mime: 'image/webp', ext: 'webp' }
  }

  if (buf[4] === 0x66 && buf[5] === 0x74 && buf[6] === 0x79 && buf[7] === 0x70) {
    const brand = buf.subarray(8, Math.min(buf.length, 32)).toString('ascii')
    if (brand.includes('avif') || brand.includes('avis')) {
      return { mime: 'image/avif', ext: 'avif' }
    }
  }

  return null
}

/** 校验本地媒体缓存文件名，仅允许 32 位小写十六进制哈希加安全图片扩展名。 */
export function isValidCacheFileName(fileName: string): boolean {
  return CACHE_FILE_RE.test(fileName)
}

export function mimeForCacheFileName(fileName: string): string | null {
  const m = fileName.match(CACHE_FILE_RE)
  if (!m?.[1]) return null
  return ALLOWED_EXT_TO_MIME[m[1]] ?? null
}

function hashImageUrl(url: string): string {
  return createHash('sha256').update(url).digest('hex').slice(0, 32)
}

function isRejectedContentType(rawContentType: string | null): boolean {
  if (!rawContentType) return false
  const mime = rawContentType.split(';')[0]?.trim().toLowerCase() ?? ''
  if (!mime) return false
  if (mime === 'image/svg+xml') return true
  if (mime.startsWith('text/') || mime === 'application/json' || mime === 'application/xml') {
    return true
  }
  if (mime.startsWith('video/') || mime.startsWith('audio/')) return true
  return false
}

function inferImageReferer(rawUrl: string): string | undefined {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase()
    if (host === 'hdslb.com' || host.endsWith('.hdslb.com')) return 'https://www.bilibili.com/'
    if (host === 'xhscdn.com' || host.endsWith('.xhscdn.com')) return 'https://www.xiaohongshu.com/'
    if (host === '360buyimg.com' || host.endsWith('.360buyimg.com')) return 'https://item.jd.com/'
    if (host === 'alicdn.com' || host.endsWith('.alicdn.com')) return 'https://item.taobao.com/'
    if (
      host === 'douyinpic.com' ||
      host.endsWith('.douyinpic.com') ||
      host === 'byteimg.com' ||
      host.endsWith('.byteimg.com')
    ) {
      return 'https://www.douyin.com/'
    }
  } catch {
    return undefined
  }
  return undefined
}

async function cancelBodyQuietly(res: { body?: ReadableStream<Uint8Array> | null }): Promise<void> {
  if (res.body && typeof res.body.cancel === 'function') {
    await res.body.cancel().catch(() => undefined)
  }
}

async function readBoundedBuffer(
  res: {
    headers: { get(name: string): string | null }
    body?: ReadableStream<Uint8Array> | null
    arrayBuffer(): Promise<ArrayBuffer>
  },
  maxBytes: number
): Promise<Buffer> {
  const declaredLen = Number(res.headers.get('content-length') ?? '')
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    await cancelBodyQuietly(res)
    throw new Error(`图片体积超过上限（最大 ${Math.round(maxBytes / (1024 * 1024))}MB）`)
  }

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
        if (total > maxBytes) {
          await reader.cancel().catch(() => undefined)
          throw new Error(`图片体积超过上限（最大 ${Math.round(maxBytes / (1024 * 1024))}MB）`)
        }
        chunks.push(value)
      }
    } finally {
      reader.releaseLock()
    }
    return Buffer.concat(chunks, total)
  }

  const raw = Buffer.from(await res.arrayBuffer())
  if (raw.length > maxBytes) {
    throw new Error(`图片体积超过上限（最大 ${Math.round(maxBytes / (1024 * 1024))}MB）`)
  }
  return raw
}

function raceWithSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise
  if (signal.aborted) {
    return Promise.reject(signal.reason instanceof Error ? signal.reason : new Error('请求已取消'))
  }
  return new Promise<T>((resolvePromise, rejectPromise) => {
    const onAbort = () => {
      rejectPromise(signal.reason instanceof Error ? signal.reason : new Error('请求已取消'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (val) => {
        signal.removeEventListener('abort', onAbort)
        resolvePromise(val)
      },
      (err) => {
        signal.removeEventListener('abort', onAbort)
        rejectPromise(err)
      }
    )
  })
}

export type IntelMediaCacheOptions = {
  maxBytes?: number
  maxAgeMs?: number
  maxTotalBytes?: number
  maxFiles?: number
  maxConcurrentFetches?: number
  fetchImpl?: MediaFetchFn
}

/** 安全本地图片缓存与代理下载器：复用 proxyFetch，严格校验公网 SSRF（含跳转）、魔数 MIME、体积与并发上限，自动去重与 LRU 清理。 */
export class IntelMediaCache {
  readonly cacheDir: string
  private readonly maxBytes: number
  private readonly maxAgeMs: number
  private readonly maxTotalBytes: number
  private readonly maxFiles: number
  private readonly maxConcurrentFetches: number
  private readonly fetchImpl: MediaFetchFn
  private readonly inflight = new Map<string, Promise<CachedImageItem>>()
  private activeFetches = 0
  private fetchWaiters: Array<() => void> = []
  private lastCleanupAt = 0
  private writesSinceCleanup = 0
  private bytesWrittenSinceCleanup = 0

  constructor(dataDir: string, options: IntelMediaCacheOptions = {}) {
    this.cacheDir = resolve(join(dataDir, 'media-cache'))
    this.maxBytes = options.maxBytes ?? MAX_IMAGE_BYTES
    this.maxAgeMs = options.maxAgeMs ?? MAX_CACHE_AGE_MS
    this.maxTotalBytes = options.maxTotalBytes ?? MAX_CACHE_TOTAL_BYTES
    this.maxFiles = options.maxFiles ?? MAX_CACHE_FILES
    this.maxConcurrentFetches = Math.max(1, options.maxConcurrentFetches ?? MAX_GLOBAL_CONCURRENT_FETCHES)
    this.fetchImpl =
      options.fetchImpl ??
      ((url, init) =>
        proxyFetch(
          url,
          {
            headers: init?.headers,
            redirect: init?.redirect ?? 'manual',
            signal: init?.signal
          },
          { mode: 'auto' }
        ) as ReturnType<MediaFetchFn>)
    mkdirSync(this.cacheDir, { recursive: true })
  }

  private acquireFetchSlot(): Promise<() => void> {
    const release = () => {
      this.activeFetches = Math.max(0, this.activeFetches - 1)
      if (this.activeFetches < this.maxConcurrentFetches && this.fetchWaiters.length > 0) {
        const next = this.fetchWaiters.shift()!
        this.activeFetches += 1
        next()
      }
    }
    if (this.activeFetches < this.maxConcurrentFetches) {
      this.activeFetches += 1
      return Promise.resolve(release)
    }
    return new Promise<() => void>((resolveSlot) => {
      this.fetchWaiters.push(() => resolveSlot(release))
    })
  }

  private findExistingByHash(hash: string): { fileName: string; fullPath: string; mime: string; bytes: number } | null {
    for (const [ext, mime] of Object.entries(ALLOWED_EXT_TO_MIME)) {
      const fileName = `${hash}.${ext}`
      const fullPath = join(this.cacheDir, fileName)
      if (!existsSync(fullPath)) continue
      try {
        const st = lstatSync(fullPath)
        if (st.isSymbolicLink() || !st.isFile() || st.size === 0) continue
        if (Date.now() - st.mtimeMs > this.maxAgeMs) {
          unlinkSync(fullPath)
          continue
        }
        const now = new Date()
        utimesSync(fullPath, now, now)
        return { fileName, fullPath, mime, bytes: st.size }
      } catch {
        continue
      }
    }
    return null
  }

  /** 根据白名单缓存文件名解析磁盘绝对路径与安全 MIME（拒绝符号链接与过期条目）。 */
  resolveCachedFile(fileName: string): { fullPath: string; mime: string } | null {
    if (!isValidCacheFileName(fileName)) return null
    const mime = mimeForCacheFileName(fileName)
    if (!mime) return null
    const fullPath = join(this.cacheDir, fileName)
    if (!existsSync(fullPath)) return null
    try {
      const st = lstatSync(fullPath)
      if (st.isSymbolicLink() || !st.isFile() || st.size === 0) return null
      if (Date.now() - st.mtimeMs > this.maxAgeMs) {
        unlinkSync(fullPath)
        return null
      }
      const now = new Date()
      utimesSync(fullPath, now, now)
      return { fullPath, mime }
    } catch {
      return null
    }
  }

  private async fetchImageFollowingSafeRedirects(
    startUrl: string
  ): Promise<{ buffer: Buffer; format: DetectedImageFormat }> {
    const release = await this.acquireFetchSlot()
    try {
      let currentUrl = startUrl
      for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
        if (!isSafePublicHttpUrl(currentUrl)) {
          throw new Error('目标图片地址非公开公网地址，已拦截')
        }
        const referer = inferImageReferer(currentUrl)
        const res = await this.fetchImpl(currentUrl, {
          redirect: 'manual',
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
          headers: {
            'user-agent': IMAGE_UA,
            accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif,*/*;q=0.8',
            ...(referer ? { referer } : {})
          }
        })

        if (res.status >= 300 && res.status < 400) {
          const location = res.headers.get('location')?.trim()
          await cancelBodyQuietly(res)
          if (!location) throw new Error(`图片跳转缺少 Location（HTTP ${res.status}）`)
          if (hop === MAX_REDIRECT_HOPS) throw new Error('图片重定向次数过多')
          currentUrl = new URL(location, currentUrl).toString()
          continue
        }

        if (!res.ok) {
          await cancelBodyQuietly(res)
          throw new Error(`拉取图片失败（HTTP ${res.status}）`)
        }

        const contentType = res.headers.get('content-type')
        if (isRejectedContentType(contentType)) {
          await cancelBodyQuietly(res)
          throw new Error(`不支持的媒体类型：${contentType?.split(';')[0]?.trim() || 'unknown'}`)
        }

        const buffer = await readBoundedBuffer(res, this.maxBytes)
        const format = detectImageFormatFromBytes(buffer)
        if (!format) {
          throw new Error('响应内容非有效位图（仅允许 PNG/JPEG/WebP/GIF/AVIF）')
        }
        return { buffer, format }
      }
      throw new Error('图片重定向次数过多')
    } finally {
      release()
    }
  }

  /** 下载并缓存单张公开图片；命中本地缓存直接复用，并发同 URL 自动合并去重（不受单调用方取消传染）。 */
  async cacheImage(rawUrl: string, signal?: AbortSignal): Promise<CachedImageItem> {
    const trimmed = rawUrl.trim()
    if (!isSafePublicHttpUrl(trimmed)) {
      return { ok: false, url: trimmed, error: '仅支持缓存公开公网 HTTP/HTTPS 图片链接' }
    }

    let normalizedUrl: string
    try {
      normalizedUrl = new URL(trimmed).toString()
    } catch {
      return { ok: false, url: trimmed, error: '无效图片链接' }
    }

    const hash = hashImageUrl(normalizedUrl)
    const existing = this.findExistingByHash(hash)
    if (existing) {
      return {
        ok: true,
        url: normalizedUrl,
        fileName: existing.fileName,
        mime: existing.mime,
        bytes: existing.bytes,
        mediaUrl: `/api/v1/intel/media/${existing.fileName}`,
        cachePath: existing.fullPath,
        cached: true
      }
    }

    let task = this.inflight.get(hash)
    if (!task) {
      task = (async (): Promise<CachedImageItem> => {
        let tmpPath: string | null = null
        try {
          const { buffer, format } = await this.fetchImageFollowingSafeRedirects(normalizedUrl)
          mkdirSync(this.cacheDir, { recursive: true })
          const fileName = `${hash}.${format.ext}`
          const fullPath = join(this.cacheDir, fileName)
          tmpPath = `${fullPath}.${process.pid}.${Date.now()}.tmp`
          writeFileSync(tmpPath, buffer)
          renameSync(tmpPath, fullPath)
          tmpPath = null
          this.writesSinceCleanup += 1
          this.bytesWrittenSinceCleanup += buffer.length
          this.cleanupIfNeeded()
          return {
            ok: true,
            url: normalizedUrl,
            fileName,
            mime: format.mime,
            bytes: buffer.length,
            mediaUrl: `/api/v1/intel/media/${fileName}`,
            cachePath: fullPath,
            cached: false
          }
        } catch (err) {
          if (tmpPath) {
            try {
              unlinkSync(tmpPath)
            } catch {
              // 忽略临时文件清理失败
            }
          }
          return {
            ok: false,
            url: normalizedUrl,
            error: err instanceof Error ? err.message : '缓存图片失败'
          }
        }
      })()
      this.inflight.set(hash, task)
      void task.finally(() => {
        if (this.inflight.get(hash) === task) {
          this.inflight.delete(hash)
        }
      })
    }

    try {
      return await raceWithSignal(task, signal)
    } catch (err) {
      return {
        ok: false,
        url: normalizedUrl,
        error: err instanceof Error ? err.message : '请求已取消'
      }
    }
  }

  /** 批量并发缓存图片（并发上限 4），保持输入顺序且单图失败不影响其余图片。 */
  async cacheImagesBatch(urls: string[], signal?: AbortSignal): Promise<CachedImageItem[]> {
    if (urls.length === 0) return []
    const results = new Array<CachedImageItem>(urls.length)
    let nextIdx = 0
    const worker = async (): Promise<void> => {
      while (nextIdx < urls.length) {
        const cur = nextIdx++
        results[cur] = await this.cacheImage(urls[cur]!, signal)
      }
    }
    const workers = Math.min(MAX_BATCH_CONCURRENCY, urls.length)
    await Promise.all(Array.from({ length: workers }, () => worker()))
    return results
  }

  /** 清理过期、残留临时文件或超出配额（默认 7 天 / 200MB / 500 张）的旧缓存图片。 */
  cleanupIfNeeded(force = false): void {
    const now = Date.now()
    const hitBurst =
      this.writesSinceCleanup >= CLEANUP_WRITE_BURST_FILES ||
      this.bytesWrittenSinceCleanup >= CLEANUP_WRITE_BURST_BYTES
    if (!force && !hitBurst && now - this.lastCleanupAt < CLEANUP_INTERVAL_MS) return
    this.lastCleanupAt = now
    this.writesSinceCleanup = 0
    this.bytesWrittenSinceCleanup = 0

    try {
      const entries = readdirSync(this.cacheDir)
      const files: Array<{ fullPath: string; mtimeMs: number; size: number }> = []
      let totalBytes = 0

      for (const name of entries) {
        const fullPath = join(this.cacheDir, name)
        if (name.endsWith('.tmp')) {
          try {
            const st = lstatSync(fullPath)
            if (st.isFile() && now - st.mtimeMs > STALE_TMP_AGE_MS) {
              unlinkSync(fullPath)
            }
          } catch {
            // 忽略残留临时文件清理异常
          }
          continue
        }
        if (!isValidCacheFileName(name)) continue
        try {
          const st = lstatSync(fullPath)
          if (st.isSymbolicLink() || !st.isFile()) continue
          if (now - st.mtimeMs > this.maxAgeMs) {
            unlinkSync(fullPath)
            continue
          }
          totalBytes += st.size
          files.push({ fullPath, mtimeMs: st.mtimeMs, size: st.size })
        } catch {
          // 忽略并发清理产生的缺失文件
        }
      }

      if (files.length <= this.maxFiles && totalBytes <= this.maxTotalBytes) return
      files.sort((a, b) => a.mtimeMs - b.mtimeMs)
      let remainingCount = files.length
      for (const file of files) {
        if (remainingCount <= this.maxFiles && totalBytes <= this.maxTotalBytes) break
        try {
          unlinkSync(file.fullPath)
          totalBytes -= file.size
          remainingCount -= 1
        } catch {
          // 忽略单个文件删除失败
        }
      }
    } catch {
      // 忽略目录不可读异常
    }
  }
}
