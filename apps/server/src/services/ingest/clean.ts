import { createHash } from 'node:crypto'

const TRACKING_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'spm',
  'from',
  'source',
  'share_source',
  'share_medium',
  'fbclid',
  'gclid',
  'wt_mc',
  'ref'
])

const NOISE_PATTERNS = [
  /责任编辑[：:][^\n]{0,40}/g,
  /免责声明[：:][\s\S]{0,240}/g,
  /本文(?:来自|转自|系)[^\n]{0,100}/g,
  /原标题[：:]/g,
  /（完）/g,
  /点击(?:查看|阅读)原文/g
]

const NAMED_ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  ldquo: '“',
  rdquo: '”',
  mdash: '—',
  hellip: '…'
}

export function decodeEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (raw, code: string) => {
    const lower = code.toLowerCase()

    if (lower.startsWith('#x')) {
      const value = Number.parseInt(lower.slice(2), 16)
      return Number.isFinite(value) ? String.fromCodePoint(value) : raw
    }
    if (lower.startsWith('#')) {
      const value = Number.parseInt(lower.slice(1), 10)
      return Number.isFinite(value) ? String.fromCodePoint(value) : raw
    }
    return NAMED_ENTITIES[lower] ?? raw
  })
}

export function stripHtml(html: string): string {
  const withoutBlocks = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')

  // 先解码一次：部分 RSS 把正文转义成 &lt;p&gt;，不先解码就剥不掉标签
  const decoded = decodeEntities(withoutBlocks)

  const withBreaks = decoded
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|article|li|h[1-6])>/gi, '\n\n')
    .replace(/<[^>]+>/g, ' ')

  return decodeEntities(withBreaks)
}

/** 统一空白、全角空格与常见正文噪音。 */
export function cleanText(text: string): string {
  let value = text
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0|\u3000/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')

  for (const pattern of NOISE_PATTERNS) value = value.replace(pattern, ' ')

  return value
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .trim()
}

/** 去追踪参数与锚点，保留业务查询参数。 */
export function normalizeUrl(raw: string): string {
  try {
    const url = new URL(raw)
    url.hash = ''

    for (const key of [...url.searchParams.keys()]) {
      if (TRACKING_PARAMS.has(key.toLowerCase())) url.searchParams.delete(key)
    }

    return url.toString()
  } catch {
    return raw.trim()
  }
}

export function hashUrl(url: string): string {
  return createHash('sha256').update(normalizeUrl(url)).digest('hex')
}

/** 兼容 RFC822（RSS）与 ISO（Atom），失败返回 null。 */
export function parseDate(value: string | null | undefined): string | null {
  if (!value) return null
  const time = Date.parse(value.trim())
  return Number.isFinite(time) ? new Date(time).toISOString() : null
}