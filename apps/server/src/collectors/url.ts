import { fetch } from 'undici'
import type { Platform } from './types.js'

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'

const PLATFORM_HOSTS: Array<{ platform: Platform; roots: string[] }> = [
  { platform: 'bilibili', roots: ['bilibili.com', 'b23.tv'] },
  { platform: 'douyin', roots: ['douyin.com', 'iesdouyin.com'] },
  { platform: 'xiaohongshu', roots: ['xiaohongshu.com', 'xhslink.com', 'xhslink.cn', 'rednote.com'] }
]

const SHORT_HOSTS = [
  'b23.tv',
  'xhslink.com',
  'xhslink.cn',
  'v.douyin.com',
  'www.iesdouyin.com',
  'iesdouyin.com'
]

const URL_PATTERN = /https?:\/\/[^\s"'<>，。；、）】》]+/i
const TRAILING = /[.,;:!?)\]】》。，；：！？]+$/

function hostnameOf(input: string): string | null {
  try {
    return new URL(input).hostname.toLowerCase()
  } catch {
    return null
  }
}

function matchesHost(hostname: string, roots: string[]): boolean {
  return roots.some((root) => hostname === root || hostname.endsWith(`.${root}`))
}

/** 从一段分享文案里取出第一个链接，并去掉中文标点尾巴 */
export function extractFirstUrl(text: string): string | null {
  const match = text.match(URL_PATTERN)
  if (!match?.[0]) return null
  const cleaned = match[0].replace(TRAILING, '')
  return cleaned.length > 10 ? cleaned : null
}

/** 仅按域名判断平台，避免 xsec_token 里的内容被误判（例如 ABV4... 被当成 BV 号） */
export function detectPlatformByUrl(url: string): Platform | null {
  const hostname = hostnameOf(url)
  if (!hostname) return null
  for (const entry of PLATFORM_HOSTS) {
    if (matchesHost(hostname, entry.roots)) return entry.platform
  }
  return null
}

export function isShortUrl(url: string): boolean {
  const hostname = hostnameOf(url)
  if (!hostname) return false
  return SHORT_HOSTS.some((host) => hostname === host || hostname.endsWith(`.${host}`))
}

/** 跟随短链跳转，最多 5 跳；失败时返回原链接 */
export async function resolveShortUrl(url: string, signal: AbortSignal): Promise<string> {
  if (!isShortUrl(url)) return url

  let current = url
  for (let hop = 0; hop < 5; hop += 1) {
    if (signal.aborted) return current

    try {
      const response = await fetch(current, {
        method: 'GET',
        redirect: 'manual',
        headers: { 'user-agent': UA, accept: 'text/html,*/*' },
        signal
      })
      const location = response.headers.get('location')
      await response.body?.cancel().catch(() => undefined)

      if (!location) return current
      current = new URL(location, current).toString()
      if (!isShortUrl(current)) return current
    } catch {
      return current
    }
  }
  return current
}

/** 统一入口：抽链接 → 展开短链，返回可用于平台解析的最终 URL */
export async function normalizeSourceUrl(input: string, signal: AbortSignal): Promise<string> {
  const extracted = extractFirstUrl(input.trim()) ?? input.trim()
  return resolveShortUrl(extracted, signal)
}

/** 判断一段文本是否包含本服务支持的平台链接 */
export function containsSupportedUrl(text: string): boolean {
  const url = extractFirstUrl(text)
  return Boolean(url && detectPlatformByUrl(url))
}