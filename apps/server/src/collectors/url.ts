import { fetch } from 'undici'
import type { Platform } from './types.js'

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'

const PLATFORM_HOSTS: Array<{ platform: Platform; roots: string[] }> = [
  { platform: 'bilibili', roots: ['bilibili.com', 'b23.tv'] },
  { platform: 'douyin', roots: ['douyin.com', 'iesdouyin.com'] },
  { platform: 'xiaohongshu', roots: ['xiaohongshu.com', 'xhslink.com', 'xhslink.cn', 'rednote.com'] },
  { platform: 'taobao', roots: ['taobao.com', 'tmall.com', 'tmall.hk', 'tb.cn'] },
  { platform: 'jd', roots: ['jd.com', 'jd.hk', '3.cn', 'jingxi.com'] }
]

const SHORT_HOSTS = [
  'b23.tv',
  'xhslink.com',
  'xhslink.cn',
  'v.douyin.com',
  'e.tb.cn',
  'm.tb.cn',
  's.tb.cn',
  '3.cn',
  'u.jd.com'
]

const EMBEDDED_HTML_TARGET_RE =
  /https?:\/\/(?:item\.taobao\.com|detail\.tmall\.(?:com|hk)|chaoshi\.detail\.tmall\.com|h5\.m\.taobao\.com|a\.m\.taobao\.com|m\.intl\.taobao\.com|item\.jd\.com|item\.m\.jd\.com|npcitem\.jd\.hk)\/[^\s"'<>\\]+/i

const URL_PATTERN = /https?:\/\/[^\s"'<>，。；、）】》」』”’〉]+/i
const TRAILING = /[.,;:!?)\]】》。，；：！？「」『』“”‘’〈〉]+$/

const PRESERVED_QUERY_KEYS = new Set([
  'xsec_token',
  'xsec_source',
  'modal_id',
  'p',
  'id',
  'itemId',
  'item_id',
  'skuId',
  'productId',
  'bvid',
  'aid',
  'type'
])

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

/** 判断是否为淘宝百科 404 等已明确失效的电商死链，避免把空页或 404 重定向当成商品详情 */
export function isDeadEcommerceUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    const host = parsed.hostname.toLowerCase()
    const path = parsed.pathname.toLowerCase()
    if (host === 'bk.taobao.com' && path.includes('404')) return true
    if ((host.endsWith('.taobao.com') || host.endsWith('.tmall.com')) && /\/404\.html?$/.test(path)) {
      return true
    }
    if ((host.endsWith('.jd.com') || host === 'jd.com') && /\/404\.html?$/.test(path)) {
      return true
    }
    return false
  } catch {
    return false
  }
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
      if (!location) {
        // 淘宝 e.tb.cn / m.tb.cn 短链常通过 200 HTML 内嵌 var url = '...' 跳转
        const host = hostnameOf(current) ?? ''
        if (host.endsWith('tb.cn') || host === '3.cn' || host === 'u.jd.com') {
          const html = (await response.text().catch(() => '')).slice(0, 16_384)
          const embedded = html.match(EMBEDDED_HTML_TARGET_RE)?.[0]
          if (embedded) {
            current = embedded.replace(TRAILING, '')
            if (!isShortUrl(current)) return current
            continue
          }
        } else {
          await response.body?.cancel().catch(() => undefined)
        }
        return current
      }

      await response.body?.cancel().catch(() => undefined)
      current = new URL(location, current).toString()
      if (!isShortUrl(current)) return current
    } catch {
      return current
    }
  }
  return current
}

/** 剥离受支持平台链接中的广告追踪参数，仅保留解析/鉴权所需的必要查询参数 */
export function stripTrackingQueryParams(url: string): string {
  if (!detectPlatformByUrl(url)) return url
  try {
    const parsed = new URL(url)
    if (!parsed.search) return url
    const nextParams = new URLSearchParams()
    let changed = false
    for (const [key, value] of parsed.searchParams.entries()) {
      if (PRESERVED_QUERY_KEYS.has(key)) {
        nextParams.append(key, value)
      } else {
        changed = true
      }
    }
    if (!changed) return url
    const search = nextParams.toString()
    parsed.search = search ? `?${search}` : ''
    return parsed.toString()
  } catch {
    return url
  }
}

/** 统一入口：抽链接 → 展开短链 → 清理追踪参数，返回可用于平台解析的最终 URL */
export async function normalizeSourceUrl(input: string, signal: AbortSignal): Promise<string> {
  const extracted = extractFirstUrl(input.trim()) ?? input.trim()
  const resolved = await resolveShortUrl(extracted, signal)
  return stripTrackingQueryParams(resolved)
}

/** 判断一段文本是否包含本服务支持的平台链接 */
export function containsSupportedUrl(text: string): boolean {
  const url = extractFirstUrl(text)
  return Boolean(url && detectPlatformByUrl(url))
}