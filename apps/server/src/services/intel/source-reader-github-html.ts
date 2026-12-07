import type { ReadSourceComment, ReadSourceResult } from '@goodnews/contracts'
import { parseHTML } from 'linkedom'
import { htmlFragmentToText } from '../../agent/local-web-tools.js'
import { asArray, asRecord, asString } from '../../collectors/base.js'
import { proxyFetch } from '../../infra/net/proxy.js'
import { cleanText, parseDate, stripHtml } from '../ingest/clean.js'
import { buildTimeout } from '../search/channels.js'
import { extractImagesFromMarkup, extractOutboundWebLinks } from './media-extract.js'

const HTML_FALLBACK_TIMEOUT_MS = 12_000
const MAX_HTML_BYTES = 1_500_000
const MAX_FALLBACK_CONTENT_CHARS = 8_000
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

/** 递归查找 GitHub react-app.embeddedData 中的 Issue 对象节点。 */
function findEmbeddedIssueNode(root: unknown, depth = 0): Record<string, unknown> | null {
  if (depth > 8 || !root || typeof root !== 'object') return null
  if (Array.isArray(root)) {
    for (const item of root) {
      const hit = findEmbeddedIssueNode(item, depth + 1)
      if (hit) return hit
    }
    return null
  }
  const rec = root as Record<string, unknown>
  if (
    typeof rec.title === 'string' &&
    (typeof rec.body === 'string' || typeof rec.bodyHTML === 'string') &&
    (rec.number !== undefined || rec.state !== undefined || rec.author !== undefined)
  ) {
    return rec
  }
  for (const val of Object.values(rec)) {
    if (val && typeof val === 'object') {
      const hit = findEmbeddedIssueNode(val, depth + 1)
      if (hit) return hit
    }
  }
  return null
}

function collectEmbeddedComments(issueNode: Record<string, unknown>): ReadSourceComment[] {
  const rawNodes: unknown[] = []
  const candidates = [
    asRecord(issueNode.comments).nodes,
    asRecord(issueNode.comments).edges,
    asRecord(issueNode.frontTimelineItems).edges,
    asRecord(issueNode.backTimelineItems).edges
  ]
  for (const list of candidates) {
    for (const entry of asArray(list)) {
      const rec = asRecord(entry)
      rawNodes.push(rec.node ?? rec)
    }
  }

  const out: ReadSourceComment[] = []
  const seen = new Set<string>()
  for (const raw of rawNodes) {
    const c = asRecord(raw)
    const rawBody = asString(c.body) || asString(c.bodyHTML)
    if (!rawBody) continue
    const text = cleanText(stripHtml(rawBody))
    const images = extractImagesFromMarkup(rawBody, { limit: 4 })
    if (!text && images.length === 0) continue
    const author = asString(asRecord(c.author).login) || asString(asRecord(c.user).login) || null
    const publishedAt = parseDate(asString(c.createdAt) || asString(c.created_at))
    const key = `${author ?? ''}:${publishedAt ?? ''}:${text.slice(0, 60)}`
    if (seen.has(key)) continue
    seen.add(key)
    const commentUrl = asString(c.url) || asString(c.html_url)
    out.push({
      author,
      text: (text || '[附图]').slice(0, 560),
      publishedAt,
      ...(commentUrl ? { url: commentUrl } : {}),
      ...(images.length > 0 ? { images } : {})
    })
    if (out.length >= 30) break
  }
  return out
}

/** 专用于 GitHub Issue / PR 降级网页的清洗提取器：优先解析 embeddedData JSON，次选正文/评论 DOM 容器，彻底去除导航栏与侧边栏噪声并放宽上限至 8000 字。 */
export function parseGitHubIssueHtmlFallback(
  html: string,
  meta: {
    owner: string
    repo: string
    issueNumber: string
    isPr?: boolean
    url: string
    fallbackReason: string
  }
): ReadSourceResult | null {
  if (!html || !html.trim()) return null
  const { document } = parseHTML(html)
  const label = meta.isPr
    ? `GitHub · ${meta.owner}/${meta.repo} PR #${meta.issueNumber}`
    : `GitHub · ${meta.owner}/${meta.repo} #${meta.issueNumber}`

  // 1. 优先尝试提取 GitHub 新版 React 页面内嵌的结构化 JSON（零导航噪声 + 完整作者与评论）
  const embeddedScripts = Array.from(
    document.querySelectorAll('script[type="application/json"]') as Iterable<{ textContent: string | null }>
  )
  for (const script of embeddedScripts) {
    const rawJson = script.textContent?.trim() ?? ''
    if (!rawJson || rawJson.length < 40 || !rawJson.includes('"body')) continue
    let parsed: unknown
    try {
      parsed = JSON.parse(rawJson)
    } catch {
      continue
    }
    const issueNode = findEmbeddedIssueNode(parsed)
    if (!issueNode) continue
    const rawTitle = cleanText(asString(issueNode.title))
    const rawBody = asString(issueNode.body) || htmlFragmentToText(asString(issueNode.bodyHTML))
    const body = cleanText(stripHtml(rawBody)).slice(0, MAX_FALLBACK_CONTENT_CHARS)
    if (!rawTitle && !body) continue
    const state = asString(issueNode.state).toLowerCase()
    const author =
      asString(asRecord(issueNode.author).login) || asString(asRecord(issueNode.user).login) || null
    const publishedAt =
      parseDate(asString(issueNode.updatedAt) || asString(issueNode.updated_at)) ??
      parseDate(asString(issueNode.createdAt) || asString(issueNode.created_at))
    const comments = collectEmbeddedComments(issueNode)
    const images = extractImagesFromMarkup(rawBody, { limit: 8 })
    const links = extractOutboundWebLinks(rawBody, { limit: 6, excludeUrl: meta.url })
    return {
      ok: true,
      kind: 'github',
      platform: 'GitHub',
      source: label,
      url: meta.url,
      author,
      title: rawTitle ? (state ? `[${state}] ${rawTitle}` : rawTitle) : `${meta.owner}/${meta.repo}#${meta.issueNumber}`,
      publishedAt,
      metrics: comments.length > 0 ? { comments: comments.length } : {},
      content: body || rawTitle,
      ...(images.length > 0 ? { images } : {}),
      comments,
      links,
      fetchStrategy: 'github_html_fallback',
      fallbackReason: meta.fallbackReason
    }
  }

  // 2. 经典 GitHub HTML DOM 清洗：先移除导航栏、侧边栏、页脚与交互工具条，再抽取 Issue 标题与各楼层 markdown-body
  for (const sel of [
    'header',
    'footer',
    'nav',
    'aside',
    '.Layout-sidebar',
    '.discussion-sidebar',
    '.js-issue-sidebar-form',
    '.timeline-new-comment',
    '.gh-header-actions'
  ]) {
    const nodes = Array.from(document.querySelectorAll(sel) as Iterable<{ remove?: () => void }>)
    for (const n of nodes) n.remove?.()
  }

  const rawTitle = cleanText(
    document.querySelector('.js-issue-title, [data-testid="issue-title"], h1 bdi, h1')?.textContent ??
      document.querySelector('title')?.textContent?.replace(/\s*·\s*Issue\s*#\d+.*$/i, '') ??
      ''
  )
  const markdownBlocks = Array.from(
    document.querySelectorAll('.comment-body, .markdown-body, [data-testid="issue-body"]') as Iterable<{
      innerHTML: string
      closest?: (s: string) => { querySelector?: (q: string) => { textContent: string | null; getAttribute?: (k: string) => string | null } | null } | null
    }>
  )

  const blocks: Array<{ author: string | null; publishedAt: string | null; text: string; rawHtml: string }> = []
  const seenTexts = new Set<string>()
  for (const el of markdownBlocks) {
    const text = htmlFragmentToText(el.innerHTML)
    if (!text || text.length < 2) continue
    const dedupeKey = text.slice(0, 80)
    if (seenTexts.has(dedupeKey)) continue
    seenTexts.add(dedupeKey)
    const container = el.closest?.('.timeline-comment, .js-comment-container, article')
    const author = cleanText(container?.querySelector?.('.author, a[data-hovercard-type="user"]')?.textContent ?? '') || null
    const timeRaw = container?.querySelector?.('relative-time, time')?.getAttribute?.('datetime') ?? ''
    blocks.push({ author, publishedAt: parseDate(timeRaw), text, rawHtml: el.innerHTML })
  }

  if (blocks.length === 0) return null
  const primary = blocks[0]!
  const comments: ReadSourceComment[] = blocks.slice(1, 31).map((b) => ({
    author: b.author,
    text: b.text.slice(0, 560),
    publishedAt: b.publishedAt
  }))
  const fullContent =
    blocks.length === 1
      ? primary.text.slice(0, MAX_FALLBACK_CONTENT_CHARS)
      : primary.text.slice(0, 4_000)
  const publishedAt =
    primary.publishedAt ??
    parseDate(document.querySelector('relative-time[datetime], time[datetime]')?.getAttribute('datetime') ?? '')

  return {
    ok: true,
    kind: 'github',
    platform: 'GitHub',
    source: label,
    url: meta.url,
    author: primary.author,
    title: rawTitle || `${meta.owner}/${meta.repo}#${meta.issueNumber}`,
    publishedAt,
    metrics: comments.length > 0 ? { comments: comments.length } : {},
    content: fullContent || rawTitle,
    comments,
    links: extractOutboundWebLinks(primary.rawHtml, { limit: 6, excludeUrl: meta.url }),
    fetchStrategy: 'github_html_fallback',
    fallbackReason: meta.fallbackReason
  }
}

async function readBoundedHtml(
  res: { body?: ReadableStream<Uint8Array> | null; text(): Promise<string> },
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
      const slice = total + value.byteLength > maxBytes ? value.subarray(0, maxBytes - total) : value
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

/** 当 GitHub REST API 限流或超时时，抓取 GitHub Issue/PR 页面并用专用清洗器提取正文与评论。 */
export async function readGitHubIssueHtmlFallback(meta: {
  owner: string
  repo: string
  issueNumber: string
  isPr?: boolean
  url: string
  fallbackReason: string
  signal?: AbortSignal
}): Promise<ReadSourceResult | null> {
  try {
    const res = await proxyFetch(
      meta.url,
      {
        headers: { 'user-agent': BROWSER_UA, accept: 'text/html,application/xhtml+xml' },
        signal: buildTimeout(HTML_FALLBACK_TIMEOUT_MS, meta.signal)
      },
      { mode: 'auto' }
    )
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined)
      return null
    }
    const html = await readBoundedHtml(res, MAX_HTML_BYTES)
    return parseGitHubIssueHtmlFallback(html, meta)
  } catch {
    return null
  }
}
