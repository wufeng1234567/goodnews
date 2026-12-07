import { isIPv4 } from 'node:net'
import type { ErrorCode } from '@goodnews/contracts'
import { ERROR_META } from '@goodnews/contracts'
import { parseHTML } from 'linkedom'
import { z } from 'zod'
import { collectorError } from '../collectors/base.js'
import { proxyFetch } from '../infra/net/proxy.js'
import { extractExcerptFromHtml } from '../services/diagnosis/search.js'
import { searchWithChain } from '../services/diagnosis/search-providers/index.js'
import { fetchPublicXTweetAsWebpage, parseXTweetUrl } from '../services/x-public/fxembed.js'
import type { ToolDefinition, ToolOutcome } from './tools.js'

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const FETCH_TIMEOUT_MS = 12_000
const SEARCH_TIMEOUT_MS = 25_000
const MAX_RESPONSE_CHARS = 1_200_000
const MAX_CONTENT_CHARS = 3_500
const MAX_OUTBOUND_LINKS = 8

export type WebpageLink = {
  text: string
  url: string
}

export type WebpageContent = {
  title: string | null
  url: string
  publishedAt: string | null
  content: string
  links: WebpageLink[]
}

function fail(code: ErrorCode, message: string): ToolOutcome {
  const meta = ERROR_META[code]
  return {
    ok: false,
    summary: message,
    blocks: [{ type: 'error', version: 1, payload: { code, message }, actions: [] }],
    error: {
      code,
      message,
      retryable: meta.retryable,
      suggestion: meta.suggestion,
      requestId: 'tool'
    }
  }
}

function isPrivateIpv4(host: string): boolean {
  if (!isIPv4(host)) return false
  const parts = host.split('.').map(Number)
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true
  }
  const [a, b] = parts as [number, number, number, number]
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  if (a >= 224) return true
  return false
}

function isPrivateIpv6(rawHost: string): boolean {
  const host = rawHost.split('%')[0]?.toLowerCase() ?? ''
  if (!host) return true
  if (host === '::' || host === '::1') return true
  if (/^0+:0+:0+:0+:0+:0+:0+:[01]$/.test(host)) return true

  // IPv4-mapped (::ffff:a.b.c.d / ::ffff:xxxx:xxxx), IPv4-translated (::ffff:0:xxxx:xxxx),
  // IPv4-compatible (::xxxx:xxxx), NAT64 well-known prefix (64:ff9b::xxxx:xxxx)
  const mappedDotted = host.match(/^(?:::ffff:(?:0:)?|::|64:ff9b::)(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/)
  if (mappedDotted?.[1]) return isPrivateIpv4(mappedDotted[1])

  const mappedHex = host.match(/^(?:::ffff:(?:0:)?|::|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/)
  if (mappedHex?.[1] && mappedHex?.[2]) {
    const hi = Number.parseInt(mappedHex[1], 16)
    const lo = Number.parseInt(mappedHex[2], 16)
    const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`
    return isPrivateIpv4(ipv4)
  }

  if (/^f[cd][0-9a-f]{0,2}:/.test(host)) return true
  if (/^fe[89ab][0-9a-f]:/.test(host)) return true
  if (/^ff[0-9a-f]{2}:/.test(host)) return true
  return false
}

/** 仅允许公网 HTTP/HTTPS 地址，拦截内网、环回、单标签主机、链路本地及保留地址（防 SSRF）。 */
export function isSafePublicHttpUrl(rawUrl: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(rawUrl.trim())
  } catch {
    return false
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false

  const host = parsed.hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase()
  if (!host) return false
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return false
  }

  if (host.includes(':')) return !isPrivateIpv6(host)
  if (isIPv4(host)) return !isPrivateIpv4(host)
  // 拒绝无点号的单标签内网主机名（如 intranet / metadata / docker 服务名）
  if (!host.includes('.')) return false

  return true
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => {
      const code = Number.parseInt(hex, 16)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const code = Number.parseInt(dec, 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    })
}

const BLOCK_HTML_TAGS = new Set([
  'P',
  'DIV',
  'SECTION',
  'ARTICLE',
  'LI',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'TR',
  'BLOCKQUOTE',
  'PRE',
  'FIGCAPTION',
  'HEADER',
  'FOOTER',
  'MAIN',
  'ASIDE',
  'DT',
  'DD'
])
const SKIP_HTML_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'TEMPLATE'])

/** 使用 linkedom DOM 树将 HTML 片段转为干净纯文本，避免正则遇到 Tailwind class="[&>svg]:..." 等属性值内 `>` 时泄露碎标签。 */
export function htmlFragmentToText(fragmentHtml: string): string {
  if (!fragmentHtml || !fragmentHtml.trim()) return ''
  const { document } = parseHTML(
    `<!doctype html><html><body><div id="__gn_root__">${fragmentHtml}</div></body></html>`
  )
  const root = document.getElementById('__gn_root__') ?? document.body
  if (!root) return ''

  const parts: string[] = []
  type DomNodeLike = {
    nodeType: number
    nodeName?: string
    nodeValue?: string | null
    childNodes?: Iterable<DomNodeLike>
  }

  const walk = (node: DomNodeLike): void => {
    if (node.nodeType === 3) {
      if (node.nodeValue) parts.push(node.nodeValue)
      return
    }
    if (node.nodeType !== 1) return
    const tag = (node.nodeName ?? '').toUpperCase()
    if (SKIP_HTML_TAGS.has(tag)) return
    if (tag === 'BR') {
      parts.push('\n')
      return
    }
    const isBlock = BLOCK_HTML_TAGS.has(tag)
    if (isBlock) parts.push('\n')
    if (node.childNodes) {
      for (const child of node.childNodes) {
        walk(child)
      }
    }
    if (isBlock) {
      parts.push('\n\n')
    } else if (tag === 'TD' || tag === 'TH') {
      parts.push(' ')
    }
  }

  walk(root as unknown as DomNodeLike)

  return parts
    .join('')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

type ParsedDocument = ReturnType<typeof parseHTML>['document']
type ParsedElement = NonNullable<ReturnType<ParsedDocument['querySelector']>>

function queryAll(root: ParsedDocument | ParsedElement, selector: string): ParsedElement[] {
  return Array.from(root.querySelectorAll(selector) as Iterable<ParsedElement>)
}

function extractIsoDate(html: string, document: ParsedDocument): string | null {
  const metaSelectors = [
    'meta[property="article:published_time"]',
    'meta[name="article:published_time"]',
    'meta[name="pubdate"]',
    'meta[name="publishdate"]',
    'meta[property="og:updated_time"]'
  ]
  for (const selector of metaSelectors) {
    const raw = document.querySelector(selector)?.getAttribute('content')?.trim()
    if (raw) {
      const d = new Date(raw)
      if (!Number.isNaN(d.getTime())) return d.toISOString()
    }
  }

  const timeAttr = document.querySelector('time[datetime]')?.getAttribute('datetime')?.trim()
  if (timeAttr) {
    const d = new Date(timeAttr)
    if (!Number.isNaN(d.getTime())) return d.toISOString()
  }

  const ldMatch = html.match(/"datePublished"\s*:\s*"([^"]+)"/i)
  if (ldMatch?.[1]) {
    const d = new Date(ldMatch[1])
    if (!Number.isNaN(d.getTime())) return d.toISOString()
  }

  return null
}

function pickReadableScope(document: ParsedDocument): ParsedElement | null {
  const articles = queryAll(document, 'article')
  let bestArticle: ParsedElement | null = null
  let bestLen = 0
  for (const article of articles) {
    const len = htmlFragmentToText(article.innerHTML).length
    if (len > bestLen) {
      bestArticle = article
      bestLen = len
    }
  }
  if (bestArticle && bestLen >= 40) return bestArticle

  const main = document.querySelector('main')
  if (main && htmlFragmentToText(main.innerHTML).length >= 40) return main

  const body = document.body
  if (!body) return document.documentElement

  for (const noise of queryAll(
    body,
    'header, nav, footer, aside, script, style, noscript, svg, template'
  )) {
    noise.remove()
  }
  return body
}

function extractOutboundLinks(scope: ParsedElement | null, pageUrl: string): WebpageLink[] {
  if (!scope) return []

  let base: URL
  try {
    base = new URL(pageUrl)
  } catch {
    return []
  }
  const pageCanonical = `${base.origin}${base.pathname}${base.search}`

  const seen = new Set<string>()
  const links: WebpageLink[] = []

  for (const anchor of queryAll(scope, 'a[href]')) {
    const rawHref = anchor.getAttribute('href')?.trim() ?? ''
    if (!rawHref || rawHref.startsWith('#') || /^(javascript|mailto|tel):/i.test(rawHref)) {
      continue
    }

    let resolved: URL
    try {
      resolved = new URL(rawHref, base)
    } catch {
      continue
    }

    resolved.hash = ''
    const normalized = resolved.toString()
    if (!isSafePublicHttpUrl(normalized)) continue
    if (`${resolved.origin}${resolved.pathname}${resolved.search}` === pageCanonical) continue
    if (seen.has(normalized)) continue

    const rawText =
      anchor.textContent ||
      anchor.getAttribute('aria-label') ||
      anchor.getAttribute('title') ||
      ''
    const text = rawText.replace(/\s+/g, ' ').trim().slice(0, 120)
    if (!text) continue

    seen.add(normalized)
    links.push({ text, url: normalized })
    if (links.length >= MAX_OUTBOUND_LINKS) break
  }

  return links
}

function extractTitle(document: ParsedDocument, metaTitle: string | null): string | null {
  const raw =
    document.querySelector('meta[property="og:title"]')?.getAttribute('content') ||
    document.querySelector('title')?.textContent ||
    metaTitle ||
    document.querySelector('h1')?.textContent ||
    ''
  const cleaned = decodeHtmlEntities(raw).replace(/\s+/g, ' ').trim()
  return cleaned ? cleaned.slice(0, 160) : null
}

/** 抓取公开网页并提取标题、发布时间、干净正文（≤3500 字）与最多 8 条出站线索链接。 */
async function readBoundedResponseText(
  response: { body?: ReadableStream<Uint8Array> | null; text(): Promise<string> },
  maxBytes: number
): Promise<string> {
  if (!response.body || typeof response.body.getReader !== 'function') {
    return (await response.text()).slice(0, maxBytes)
  }
  const reader = response.body.getReader()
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

export async function readWebpageContent(
  url: string,
  signal?: AbortSignal
): Promise<WebpageContent> {
  if (!isSafePublicHttpUrl(url)) {
    throw collectorError('INVALID_ARGUMENT', '仅支持抓取公开可访问的 HTTP/HTTPS 网页地址')
  }

  // X 单帖优先走免登录公开镜像（FxEmbed / VxTwitter / Syndication），避免命中 JS 登录壳
  if (parseXTweetUrl(url)) {
    try {
      const publicTweet = await fetchPublicXTweetAsWebpage(url, signal)
      if (publicTweet) return publicTweet
    } catch (error) {
      if (signal?.aborted) throw error
    }
  }

  const timeoutSignal = AbortSignal.timeout(FETCH_TIMEOUT_MS)
  const fetchSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal

  let response: Awaited<ReturnType<typeof proxyFetch>> | undefined
  let currentUrl = url
  try {
    for (let hop = 0; hop < 5; hop += 1) {
      response = await proxyFetch(
        currentUrl,
        {
          headers: {
            'user-agent': UA,
            accept: 'text/html,application/xhtml+xml,text/plain;q=0.9'
          },
          signal: fetchSignal,
          redirect: 'manual'
        },
        { mode: 'auto' }
      )
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location')
        await response.body?.cancel().catch(() => undefined)
        if (!location) break
        const nextUrl = new URL(location, currentUrl).toString()
        if (!isSafePublicHttpUrl(nextUrl)) {
          throw collectorError('INVALID_ARGUMENT', '网页重定向到了非公开地址，已安全拦截')
        }
        currentUrl = nextUrl
        continue
      }
      break
    }
  } catch (error) {
    if (signal?.aborted) throw error
    if ((error as { code?: ErrorCode }).code === 'INVALID_ARGUMENT') throw error
    throw collectorError(
      'NETWORK_TIMEOUT',
      `网页请求失败：${error instanceof Error ? error.message : '网络异常'}`
    )
  }

  if (!response) {
    throw collectorError('NETWORK_TIMEOUT', '网页请求失败：未收到有效响应')
  }
  const finalUrl = response.url || currentUrl
  if (response.url && !isSafePublicHttpUrl(response.url)) {
    throw collectorError('INVALID_ARGUMENT', '网页重定向到了非公开地址，已安全拦截')
  }
  if (response.status >= 300 && response.status < 400) {
    throw collectorError('NETWORK_TIMEOUT', '网页重定向次数过多')
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    throw collectorError('NETWORK_TIMEOUT', `网页请求失败：HTTP ${response.status}`)
  }

  const rawText = (await readBoundedResponseText(response, MAX_RESPONSE_CHARS)).slice(
    0,
    MAX_RESPONSE_CHARS
  )
  const contentType = (response.headers.get('content-type') ?? '').toLowerCase()
  const looksLikeHtml =
    contentType.includes('html') ||
    contentType.includes('xml') ||
    /^\s*(<!doctype|<html|<head|<body|<article|<main)/i.test(rawText)

  if (!looksLikeHtml) {
    return {
      title: null,
      url: finalUrl,
      publishedAt: null,
      content: rawText.replace(/\r\n/g, '\n').trim().slice(0, MAX_CONTENT_CHARS),
      links: []
    }
  }

  const metaFallback = extractExcerptFromHtml(rawText, [])
  const { document } = parseHTML(rawText)
  const title = extractTitle(document, metaFallback?.title ?? null)
  const publishedAt = metaFallback?.publishedAt ?? extractIsoDate(rawText, document)
  const scope = pickReadableScope(document)
  const links = extractOutboundLinks(scope, finalUrl)
  const bodyText = scope ? htmlFragmentToText(scope.innerHTML) : ''
  const content = (bodyText || metaFallback?.excerpt || '').slice(0, MAX_CONTENT_CHARS)

  return {
    title,
    url: finalUrl,
    publishedAt,
    content,
    links
  }
}

function summarizeFocus(content: string, focus: string | undefined): string | null {
  const trimmed = focus?.trim()
  if (!trimmed || !content) return null

  const terms = trimmed
    .toLowerCase()
    .split(/[\s,，、;；]+/)
    .filter((term) => term.length >= 2)
  const queries = terms.length > 0 ? terms : [trimmed.toLowerCase()]
  const paragraphs = content
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)

  const matched = paragraphs.filter((p) => {
    const lower = p.toLowerCase()
    return queries.some((term) => lower.includes(term))
  })

  if (matched.length === 0) {
    return `重点核对（${trimmed}）：正文中未直接出现相关字样，请结合全文谨慎判断`
  }
  return `重点核对（${trimmed}）：命中 ${matched.length} 段相关表述——${matched[0]?.slice(0, 220) ?? ''}`
}

function formatPageSummary(page: WebpageContent, focus?: string): string {
  const lines: string[] = []
  if (page.title) lines.push(`标题：${page.title}`)
  lines.push(`链接：${page.url}`)
  if (page.publishedAt) lines.push(`发布时间：${page.publishedAt.slice(0, 10)}`)
  const focusNote = summarizeFocus(page.content, focus)
  if (focusNote) lines.push(focusNote)
  if (page.content) {
    const preview = page.content.length > 600 ? `${page.content.slice(0, 600)}…` : page.content
    lines.push(`正文摘录：\n${preview}`)
  }
  if (page.links.length > 0) {
    lines.push(`正文引用链接（${page.links.length} 条）：${page.links.map((l) => l.url).slice(0, 3).join('、')}`)
  }
  return lines.join('\n')
}

const webSearchSchema = z.object({
  query: z.string().min(2).max(200),
  limit: z.number().int().min(1).max(8).default(5)
})

const readWebpageSchema = z.object({
  url: z.string().url(),
  focus: z.string().max(120).optional()
})

export const LOCAL_WEB_TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: 'web_search',
    label: '全网网页检索',
    description:
      '按关键词执行通用网页检索，返回包含标题、链接、来源、时间与摘要的线索列表；适合追查细节、核对日期、价格或官方说明',
    schema: webSearchSchema,
    async execute(args, ctx) {
      const input = webSearchSchema.parse(args)
      const signal = ctx.signal
        ? AbortSignal.any([ctx.signal, AbortSignal.timeout(SEARCH_TIMEOUT_MS)])
        : AbortSignal.timeout(SEARCH_TIMEOUT_MS)

      try {
        const result = await searchWithChain({
          query: input.query,
          limit: input.limit,
          signal,
          config: ctx.modelConfig?.resolve?.() ?? null
        })
        const hits = result.hits.slice(0, input.limit)
        const items = hits.map((hit, index) => ({
          id: String(index + 1),
          title: hit.title,
          sourceUrl: hit.url,
          platform: hit.sourceName || '网页',
          createdAt: hit.publishedAt ?? '',
          snippet: hit.snippet
        }))

        return {
          ok: hits.length > 0,
          summary:
            hits.length > 0
              ? `已检索到 ${hits.length} 条与「${input.query}」相关的网页线索`
              : `网页检索未找到与「${input.query}」相关的公开结果`,
          blocks: [
            {
              type: 'source_list',
              version: 1,
              payload: {
                title: `网页检索：${input.query}`,
                total: hits.length,
                items
              },
              actions: []
            }
          ]
        }
      } catch (error) {
        if (ctx.signal?.aborted) throw error
        const code = (error as { code?: ErrorCode }).code ?? 'NETWORK_TIMEOUT'
        return fail(code, error instanceof Error ? error.message : '网页检索失败')
      }
    }
  },
  {
    name: 'read_webpage',
    label: '读取网页正文',
    description:
      '打开指定公开 HTTP/HTTPS 网页链接并提取标题、时间、干净正文与文内引用链接，用于核实检索线索中的一手细节',
    schema: readWebpageSchema,
    async execute(args, ctx) {
      const input = readWebpageSchema.parse(args)
      try {
        const page = await readWebpageContent(input.url, ctx.signal)
        if (!page.content && !page.title && page.links.length === 0) {
          return fail('EMPTY_RESULT', '网页未提取到可读正文，可能依赖前端脚本渲染或需要登录')
        }
        const formattedSummary = formatPageSummary(page, input.focus)
        return {
          ok: true,
          summary: page.title ? `已读取网页：${page.title}` : `已读取网页：${page.url}`,
          blocks: [
            {
              type: 'answer',
              version: 1,
              payload: {
                text: formattedSummary,
                page
              },
              actions: []
            }
          ]
        }
      } catch (error) {
        if (ctx.signal?.aborted) throw error
        const code = (error as { code?: ErrorCode }).code ?? 'NETWORK_TIMEOUT'
        return fail(code, error instanceof Error ? error.message : '读取网页失败')
      }
    }
  }
]
