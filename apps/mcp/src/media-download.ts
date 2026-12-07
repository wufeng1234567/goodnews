import { existsSync, lstatSync, mkdirSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type {
  CacheImagesResult,
  LocalDownloadedImage,
  ReadSourceComment
} from '@goodnews/contracts'
import type { GoodNewsClient } from './client.js'

const SAFE_CACHE_FILE_RE = /^([0-9a-f]{32})\.(png|jpg|webp|gif|avif)$/
const FORBIDDEN_SYSTEM_DIR_RE =
  /^(?:[a-z]:\\(?:windows|program files|program files \(x86\)|programdata)(?:\\|$)|\/(?:etc|usr|bin|sbin|var|sys|proc|dev|boot|system|library|private\/(?:etc|var))(?:\/|$))/i

export type CandidateImageRef = {
  url: string
  source: 'post' | 'comment' | 'linked'
  commentIndex?: number
  author?: string | null
}

function assertNotForbiddenPath(resolvedPath: string): void {
  const parsed = path.parse(resolvedPath)
  if (resolvedPath === parsed.root) {
    throw new Error('imageDir 不可直接指向磁盘根目录')
  }
  if (FORBIDDEN_SYSTEM_DIR_RE.test(resolvedPath)) {
    throw new Error('imageDir 不可指向系统受保护目录')
  }
}

function verifyNearestExistingAncestor(resolvedPath: string): void {
  let cursor = resolvedPath
  while (true) {
    if (existsSync(cursor)) {
      const real = realpathSync(cursor)
      assertNotForbiddenPath(real)
      return
    }
    const parent = path.dirname(cursor)
    if (parent === cursor) return
    cursor = parent
  }
}

/** 校验并规范化 MCP 落盘目标目录（拒绝相对路径、UNC/设备命名空间路径、根目录、系统敏感目录及符号链接逃逸）。 */
export function validateSafeImageDir(rawDir: string): string {
  const trimmed = rawDir.trim()
  if (!trimmed || trimmed.includes('\0')) {
    throw new Error('imageDir 必须为合法的非空绝对路径')
  }
  // 拦截 Windows UNC SMB 共享 (\\host\share) 与设备命名空间 (\\?\C:\... / \\.\...)
  if (trimmed.startsWith('\\\\') || trimmed.startsWith('//')) {
    throw new Error('imageDir 不可使用 UNC 网络共享或设备命名空间路径')
  }
  if (!path.isAbsolute(trimmed)) {
    throw new Error('imageDir 必须为绝对路径（例如当前会话 Artifact 目录）')
  }
  const resolved = path.resolve(trimmed)
  assertNotForbiddenPath(resolved)
  verifyNearestExistingAncestor(resolved)
  return resolved
}

function buildSafeDestFilePath(resolvedDir: string, prefix: string, cacheFileName: string): string {
  const match = cacheFileName.match(SAFE_CACHE_FILE_RE)
  if (!match?.[1] || !match[2]) {
    throw new Error(`非法缓存文件名：${cacheFileName}`)
  }
  const safeName = `${prefix}-${match[1].slice(0, 12)}.${match[2]}`
  const destPath = path.resolve(resolvedDir, safeName)
  const rel = path.relative(resolvedDir, destPath)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('目标文件路径越界，已拦截')
  }
  return destPath
}

function writeBufferAtomicallyNoSymlink(destPath: string, buffer: Buffer): void {
  if (existsSync(destPath)) {
    const st = lstatSync(destPath)
    if (st.isSymbolicLink()) {
      throw new Error('目标落盘位置存在符号链接，已拒绝覆盖')
    }
  }
  const tmpPath = `${destPath}.${process.pid}.${Date.now()}.tmp`
  try {
    writeFileSync(tmpPath, buffer)
    renameSync(tmpPath, destPath)
  } catch (err) {
    try {
      if (existsSync(tmpPath)) unlinkSync(tmpPath)
    } catch {
      // 忽略清理失败
    }
    throw err
  }
}

export function collectCandidateImages(
  item: {
    images?: string[]
    comments?: ReadSourceComment[]
    linkedSources?: Array<{ images?: string[] }>
  },
  maxImages = 8
): CandidateImageRef[] {
  const limit = Math.min(12, Math.max(1, Math.floor(maxImages)))
  const out: CandidateImageRef[] = []
  const seen = new Set<string>()

  const pushRef = (ref: CandidateImageRef): void => {
    if (out.length >= limit) return
    const url = ref.url.trim()
    if (!url || seen.has(url)) return
    seen.add(url)
    out.push({ ...ref, url })
  }

  for (const url of item.images ?? []) {
    pushRef({ url, source: 'post' })
  }

  const comments = item.comments ?? []
  for (let i = 0; i < comments.length; i += 1) {
    const c = comments[i]!
    for (const url of c.images ?? []) {
      pushRef({ url, source: 'comment', commentIndex: i, author: c.author })
    }
    if (out.length >= limit) return out
  }

  for (const linked of item.linkedSources ?? []) {
    for (const url of linked.images ?? []) {
      pushRef({ url, source: 'linked' })
    }
    if (out.length >= limit) return out
  }

  return out
}

/** 通过 GoodNews 后端安全图床缓存批量下载主帖与高信号评论附图，统一经 /intel/media/:file 拉取字节并安全落盘。 */
export async function downloadImagesForSourceItem(
  client: GoodNewsClient,
  item: {
    images?: string[]
    comments?: ReadSourceComment[]
    linkedSources?: Array<{ images?: string[] }>
  },
  options?: {
    imageDir?: string
    maxImages?: number
    filePrefix?: string
  }
): Promise<{
  localImages: LocalDownloadedImage[]
  imageDownloadWarnings: string[]
}> {
  const targetDir = options?.imageDir
    ? validateSafeImageDir(options.imageDir)
    : path.resolve(path.join(tmpdir(), 'goodnews-mcp-media'))

  const candidates = collectCandidateImages(item, options?.maxImages ?? 8)
  if (candidates.length === 0) {
    return { localImages: [], imageDownloadWarnings: [] }
  }

  if (!client.requestBuffer) {
    return {
      localImages: [],
      imageDownloadWarnings: ['当前客户端不支持二进制媒体流读取，已跳过图片落盘']
    }
  }

  const cacheResp = await client.requestJson<CacheImagesResult>('POST', '/intel/cache-images', {
    urls: candidates.map((c) => c.url)
  })

  mkdirSync(targetDir, { recursive: true })
  const verifiedTargetDir = realpathSync(targetDir)
  assertNotForbiddenPath(verifiedTargetDir)

  const localImages: LocalDownloadedImage[] = []
  const imageDownloadWarnings: string[] = []
  const prefixBase = options?.filePrefix ?? 'gn'

  const cachedItems = cacheResp.items ?? []
  for (let i = 0; i < candidates.length; i += 1) {
    const ref = candidates[i]!
    const cached = cachedItems[i]
    if (!cached || !cached.ok || !cached.fileName || !cached.mediaUrl || !cached.mime) {
      imageDownloadWarnings.push(`${ref.url}: ${cached?.error || '缓存失败'}`)
      continue
    }

    try {
      const destPath = buildSafeDestFilePath(
        verifiedTargetDir,
        `${prefixBase}-${String(i + 1).padStart(2, '0')}`,
        cached.fileName
      )
      const { buffer } = await client.requestBuffer(cached.mediaUrl)
      writeBufferAtomicallyNoSymlink(destPath, buffer)
      localImages.push({
        url: cached.url,
        localPath: destPath,
        mediaUrl: cached.mediaUrl,
        mime: cached.mime,
        bytes: buffer.length,
        source: ref.source,
        ...(ref.commentIndex !== undefined ? { commentIndex: ref.commentIndex } : {}),
        ...(ref.author !== undefined ? { author: ref.author } : {})
      })
    } catch (err) {
      imageDownloadWarnings.push(
        `${ref.url}: 落盘失败（${err instanceof Error ? err.message : String(err)}）`
      )
    }
  }

  return { localImages, imageDownloadWarnings }
}
