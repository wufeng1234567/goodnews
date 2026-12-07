import { isSafePublicHttpUrl } from '../../agent/local-web-tools.js'
import { proxyFetch } from '../../infra/net/proxy.js'

const GNEWS_TIMEOUT_MS = 8_500
const GNEWS_SHELL_MAX_BYTES = 950_000
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

/** 判断 URL 是否为 Google News RSS / 网页加密跳转链接（news.google.com/rss/articles/... 或 /articles/...）。 */
export function isGoogleNewsArticleUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim())
    const host = parsed.hostname.toLowerCase()
    if (host !== 'news.google.com') return false
    return /^\/(?:rss\/)?(?:articles|read)\/[A-Za-z0-9_-]{16,}/i.test(parsed.pathname)
  } catch {
    return false
  }
}

function isNonGoogleNewsPublicUrl(candidate: string): boolean {
  if (!isSafePublicHttpUrl(candidate)) return false
  try {
    const host = new URL(candidate).hostname.toLowerCase()
    return host !== 'news.google.com' && !host.endsWith('.news.google.com')
  } catch {
    return false
  }
}

/** 尝试离线解出旧版 Google News base64 protobuf 里的明文落地页 URL（新版 AU_yqL 加密令牌会返回 null）。 */
export function tryDecodeLegacyGoogleNewsArticleUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim())
    const m = parsed.pathname.match(/^\/(?:rss\/)?(?:articles|read)\/([A-Za-z0-9_-]{16,})/i)
    const token = m?.[1]
    if (!token) return null
    const base64 = token.replace(/-/g, '+').replace(/_/g, '/')
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
    const decoded = Buffer.from(padded, 'base64').toString('latin1')
    if (decoded.includes('AU_yqL')) return null
    const urlMatch = decoded.match(/https?:\/\/[\x21-\x7e]+/)
    const candidate = urlMatch?.[0] ?? ''
    return isNonGoogleNewsPublicUrl(candidate) ? candidate : null
  } catch {
    return null
  }
}

/** 从 Google News 跳转页 HTML 提取新版 batchexecute 解码所需的三元组（id / ts / sg）。 */
export function extractGoogleNewsDecodeParams(
  html: string
): { id: string; ts: number; sg: string } | null {
  const id = html.match(/data-n-a-id="([^"]+)"/)?.[1]?.trim()
  const tsRaw = html.match(/data-n-a-ts="(\d+)"/)?.[1]?.trim()
  const sg = html.match(/data-n-a-sg="([^"]+)"/)?.[1]?.trim()
  if (!id || !tsRaw || !sg) return null
  const ts = Number(tsRaw)
  if (!Number.isSafeInteger(ts) || ts <= 0) return null
  return { id, ts, sg }
}

/** 解析 Google News DotsSplashUi batchexecute 响应，提取 garturlres 中的真实文章 URL。 */
export function parseGoogleNewsBatchExecuteResponse(body: string): string | null {
  if (!body) return null
  const lines = body.split(/\r?\n/)
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('[')) continue
    let outer: unknown
    try {
      outer = JSON.parse(trimmed)
    } catch {
      continue
    }
    if (!Array.isArray(outer)) continue
    for (const entry of outer) {
      if (!Array.isArray(entry) || entry[0] !== 'wrb.fr' || entry[1] !== 'Fbv4je') continue
      if (typeof entry[2] !== 'string') continue
      let inner: unknown
      try {
        inner = JSON.parse(entry[2])
      } catch {
        continue
      }
      if (Array.isArray(inner) && inner[0] === 'garturlres' && typeof inner[1] === 'string') {
        const target = inner[1].trim()
        if (isNonGoogleNewsPublicUrl(target)) return target
      }
    }
  }
  return null
}

async function readBoundedText(
  res: Awaited<ReturnType<typeof proxyFetch>>,
  maxBytes: number
): Promise<string> {
  if (!res.body || typeof res.body.getReader !== 'function') {
    return (await res.text()).slice(0, maxBytes)
  }
  const reader = res.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: false })
  let total = 0
  let out = ''
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read()
      if (done || !value) break
      const slice =
        total + value.byteLength > maxBytes ? value.subarray(0, maxBytes - total) : value
      out += decoder.decode(slice, { stream: true })
      total += slice.byteLength
    }
    out += decoder.decode()
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
  return out
}

/** 将 Google News RSS 加密链接还原为真实公网原文地址（兼容旧版离线解码与新版 batchexecute）。 */
export async function resolveGoogleNewsArticleUrl(
  rawUrl: string,
  signal?: AbortSignal
): Promise<string | null> {
  if (!isGoogleNewsArticleUrl(rawUrl)) return null

  const legacy = tryDecodeLegacyGoogleNewsArticleUrl(rawUrl)
  if (legacy) return legacy

  const buildSignal = () => {
    const timer = AbortSignal.timeout(GNEWS_TIMEOUT_MS)
    return signal ? AbortSignal.any([signal, timer]) : timer
  }

  try {
    const shellRes = await proxyFetch(
      rawUrl,
      {
        headers: {
          'user-agent': UA,
          accept: 'text/html,application/xhtml+xml'
        },
        signal: buildSignal()
      },
      { mode: 'auto' }
    )
    if (shellRes.url && isNonGoogleNewsPublicUrl(shellRes.url)) {
      await shellRes.body?.cancel().catch(() => undefined)
      return shellRes.url
    }
    if (!shellRes.ok) {
      await shellRes.body?.cancel().catch(() => undefined)
      return null
    }
    const html = await readBoundedText(shellRes, GNEWS_SHELL_MAX_BYTES)
    const params = extractGoogleNewsDecodeParams(html)
    if (!params) return null

    const rpcPayload = JSON.stringify([
      [
        [
          'Fbv4je',
          JSON.stringify([
            'garturlreq',
            [
              ['X', 'X', ['X', 'X'], null, null, 1, 1, 'US:en', null, 1, null, null, null, null, null, 0, 1],
              'X',
              'X',
              1,
              [1, 1, 1],
              1,
              1,
              null,
              0,
              0,
              null,
              0
            ],
            params.id,
            params.ts,
            params.sg
          ]),
          null,
          'generic'
        ]
      ]
    ])

    const batchRes = await proxyFetch(
      'https://news.google.com/_/DotsSplashUi/data/batchexecute',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded;charset=utf-8',
          'user-agent': UA
        },
        body: `f.req=${encodeURIComponent(rpcPayload)}`,
        signal: buildSignal()
      },
      { mode: 'auto' }
    )
    if (!batchRes.ok) {
      await batchRes.body?.cancel().catch(() => undefined)
      return null
    }
    const batchText = await readBoundedText(batchRes, 64_000)
    return parseGoogleNewsBatchExecuteResponse(batchText)
  } catch {
    return null
  }
}
