import type { IntelLink } from '@goodnews/contracts'
import { isSafePublicHttpUrl } from '../../agent/local-web-tools.js'
import { cleanText, decodeEntities } from '../ingest/clean.js'

const MAX_MARKUP_SCAN_CHARS = 120_000

const NOISE_IMAGE_HOST_RE =
  /(?:^|\.)(?:shields\.io|badgen\.net|badge\.fury\.io|codecov\.io|coveralls\.io|travis-ci\.(?:org|com)|circleci\.com|gravatar\.com|avatars\.githubusercontent\.com|komarev\.com|hits\.seeyoufarm\.com|visitor-badge\.laobi\.icu|camo\.githubusercontent\.com)$/i

const NOISE_IMAGE_PATH_RE =
  /(?:\/badge\.svg|\/badge\/|\/avatar\/|\/avatars\/|\/emoji\/|\/twemoji\/|\/favicon\.|\/1x1\.|\/pixel\.|\.svg(?:$|\?)|\.ico(?:$|\?))/i

const DIRECT_IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|webp|avif)(?:$|\?)/i
const KNOWN_IMAGE_HOST_RE =
  /(?:^|\.)(?:pbs\.twimg\.com|i\.redd\.it|preview\.redd\.it|i\.imgur\.com|user-images\.githubusercontent\.com|private-user-images\.githubusercontent\.com|i\.v2ex\.co|s2\.loli\.net|sm\.ms|telesco\.pe)$/i
const TRAILING_URL_PUNCT_RE = /[)>.,;:!?\u3001\u3002\uff0c\uff01\uff1f\uff1b\uff1a\uff09\u3011\u300d\u300f\u201d\u2019]+$/g
// 裸链在空白、ASCII 界定符以及中文标点/汉字处截断，避免把紧贴链接后的中文说明拼成 404 脏 URL
const BARE_HTTP_URL_RE =
  /https?:\/\/[^\s<>"')\]}\u2000-\u206f\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]+/gi

/** 清理提取出的裸 URL 尾随标点与实体编码，截断紧贴其后的中文标点或汉字。 */
export function cleanExtractedUrl(rawUrl: string): string {
  const decoded = decodeEntities(rawUrl).trim().replace(/^['"]|['"]$/g, '')
  if (!decoded) return ''
  const cut = decoded.split(/[\s<>"')\]}\u2000-\u206f\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/, 1)[0] ?? ''
  return cut.replace(TRAILING_URL_PUNCT_RE, '')
}

/** 从纯文本中提取干净的公网 HTTP/HTTPS 裸链列表（自动在中文标点与汉字前截断）。 */
export function extractBareHttpUrls(text: string): string[] {
  const out: string[] = []
  for (const m of text.matchAll(BARE_HTTP_URL_RE)) {
    const cleaned = cleanExtractedUrl(m[0])
    if (cleaned) out.push(cleaned)
  }
  return out
}

/** 判断 URL 是否为直链图片或知名图床地址（用于区分图片与可跟进网页外链）。 */
export function isDirectImageUrl(rawUrl: string): boolean {
  const cleaned = decodeEntities(rawUrl).trim()
  if (!cleaned) return false
  try {
    const parsed = new URL(cleaned)
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
    return DIRECT_IMAGE_EXT_RE.test(parsed.pathname) || KNOWN_IMAGE_HOST_RE.test(host)
  } catch {
    return false
  }
}

/** 过滤徽章、头像、SVG 与跟踪像素，仅保留具备核验价值的公开截图/配图链接。 */
export function isLikelyEvidenceImageUrl(rawUrl: string): boolean {
  const cleaned = decodeEntities(rawUrl).trim()
  if (!cleaned || !isSafePublicHttpUrl(cleaned)) return false
  let parsed: URL
  try {
    parsed = new URL(cleaned)
  } catch {
    return false
  }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
  if (NOISE_IMAGE_HOST_RE.test(host)) return false
  if (NOISE_IMAGE_PATH_RE.test(`${parsed.pathname}${parsed.search}`)) return false
  return true
}

/** 统一校验、规范化并去重追加证据图片直链（供 X / Reddit / Telegram / V2EX / GitHub 共用）。 */
export function pushEvidenceImage(
  out: string[],
  seen: Set<string>,
  rawUrl: string | null | undefined,
  limit: number,
  baseUrl?: string
): void {
  if (!rawUrl || out.length >= limit) return
  const trimmed = decodeEntities(rawUrl).trim().replace(/^['"]|['"]$/g, '').replace(/[)>.,;:!?]+$/, '')
  if (!trimmed || trimmed.startsWith('data:')) return
  let resolved = trimmed
  if (baseUrl && !/^https?:\/\//i.test(trimmed)) {
    try {
      resolved = new URL(trimmed, baseUrl).toString()
    } catch {
      return
    }
  }
  if (!isLikelyEvidenceImageUrl(resolved)) return
  try {
    const normalized = new URL(resolved).toString()
    if (seen.has(normalized)) return
    seen.add(normalized)
    out.push(normalized)
  } catch {
    // 忽略非法地址
  }
}

/** 从 Markdown / HTML / 纯文本中提取去重后的证据图片直链（兼容 GitHub attachments、Markdown 图片、HTML img 与常见图床裸链）。 */
export function extractImagesFromMarkup(
  raw: string,
  options?: { limit?: number; baseUrl?: string }
): string[] {
  if (!raw || !raw.trim()) return []
  const text = raw.length > MAX_MARKUP_SCAN_CHARS ? raw.slice(0, MAX_MARKUP_SCAN_CHARS) : raw
  const limit = Math.max(1, options?.limit ?? 8)
  const baseUrl = options?.baseUrl
  const out: string[] = []
  const seen = new Set<string>()

  // 1. Markdown 图片语法：![alt](url "title")
  for (const m of text.matchAll(/!\[[^\]]*]\(\s*<?([^\s)>"']+)>?(?:\s+["'][^"']*["'])?\s*\)/g)) {
    if (m[1]) pushEvidenceImage(out, seen, m[1], limit, baseUrl)
    if (out.length >= limit) return out
  }

  // 2. HTML <img ... src="...">（跳过明确的徽章小图 0..24px，不误伤百分比 width="20%"）
  for (const m of text.matchAll(/<img\b([^>]+)>/gi)) {
    const attrs = m[1] ?? ''
    const srcMatch = attrs.match(/\b(?:src|data-src|data-original)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s"'=<>`]+))/i)
    const src = srcMatch?.[1] ?? srcMatch?.[2] ?? srcMatch?.[3]
    if (!src) continue
    if (/\b(?:width|height)\s*=\s*["']?(?:0|[1-9]|1\d|2[0-4])(?:px)?["']?(?=[\s/>]|$)/i.test(attrs)) {
      try {
        const decodedSrc = decodeEntities(src).trim()
        const skippedUrl =
          baseUrl && !/^https?:\/\//i.test(decodedSrc)
            ? new URL(decodedSrc, baseUrl).toString()
            : new URL(decodedSrc).toString()
        seen.add(skippedUrl)
      } catch {
        // 忽略非法地址
      }
      continue
    }
    pushEvidenceImage(out, seen, src, limit, baseUrl)
    if (out.length >= limit) return out
  }

  // 3. 裸链图片（常见图片扩展名、知名图床、GitHub user-images）
  for (const candidate of extractBareHttpUrls(text)) {
    if (isDirectImageUrl(candidate)) {
      pushEvidenceImage(out, seen, candidate, limit)
      if (out.length >= limit) return out
    }
  }

  return out
}

/** 从 Markdown/HTML/纯文本中提取公开网页外链（剔除图片直链与站内噪声链接），供 1 跳递归核验复用。 */
export function extractOutboundWebLinks(
  raw: string,
  options?: { limit?: number; excludeHosts?: string[]; excludeUrl?: string }
): IntelLink[] {
  if (!raw || !raw.trim()) return []
  const text = raw.length > MAX_MARKUP_SCAN_CHARS ? raw.slice(0, MAX_MARKUP_SCAN_CHARS) : raw
  const limit = Math.max(1, options?.limit ?? 8)
  const excludedHosts = new Set((options?.excludeHosts ?? []).map((h) => h.toLowerCase()))
  const links: IntelLink[] = []
  const seen = new Set<string>()
  if (options?.excludeUrl) seen.add(options.excludeUrl)

  const pushLink = (rawUrl: string, label?: string): void => {
    if (links.length >= limit) return
    const cleaned = cleanExtractedUrl(rawUrl)
    if (!cleaned || !isSafePublicHttpUrl(cleaned)) return
    let parsed: URL
    try {
      parsed = new URL(cleaned)
    } catch {
      return
    }
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
    if (excludedHosts.has(host)) return
    if (NOISE_IMAGE_HOST_RE.test(host) || NOISE_IMAGE_PATH_RE.test(`${parsed.pathname}${parsed.search}`)) {
      return
    }
    if (DIRECT_IMAGE_EXT_RE.test(parsed.pathname) || KNOWN_IMAGE_HOST_RE.test(host)) return
    if (host === 'github.com' && /^\/user-attachments\/assets\//i.test(parsed.pathname)) return
    const normalized = parsed.toString()
    if (seen.has(normalized)) return
    seen.add(normalized)
    const linkText = cleanText(label ?? '').slice(0, 80) || host
    links.push({ text: linkText, url: normalized })
  }

  // 限制 <a> 标签内部匹配长度，避免畸形未闭合标签导致回溯性能退化
  for (const m of text.matchAll(/<a\b[^>]{0,400}href=(?:"([^"]+)"|'([^']+)')[^>]{0,200}>([^<]{0,240})<\/a>/gi)) {
    const href = m[1] ?? m[2]
    const inner = m[3] ?? ''
    if (href) pushLink(href, inner)
    if (links.length >= limit) return links
  }

  // 剥离 Markdown 图片语法与 HTML <img> 标签后再扫裸链，避免把截图或徽章地址误当成外链
  const bareText = text
    .replace(/!\[[^\]]*]\(\s*<?[^\s)>"']+>?(?:\s+["'][^"']*["'])?\s*\)/g, ' ')
    .replace(/<img\b[^>]*>/gi, ' ')
  for (const bareUrl of extractBareHttpUrls(bareText)) {
    pushLink(bareUrl)
    if (links.length >= limit) return links
  }

  return links
}
