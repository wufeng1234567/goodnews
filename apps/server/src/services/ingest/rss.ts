import { XMLParser } from 'fast-xml-parser'
import { asArray, asRecord } from '../../collectors/base.js'
import { cleanText, decodeEntities, parseDate, stripHtml } from './clean.js'
import type { FeedItem } from './types.js'

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  trimValues: true,
  parseTagValue: false
})

function normalizeList(value: unknown): unknown[] {
  if (value === undefined || value === null) return []
  return Array.isArray(value) ? value : [value]
}

/** 递归提取 XML 节点文本，兼容字符串、CDATA 与 Atom XHTML 嵌套节点。 */
function extractXmlText(node: unknown): string {
  if (typeof node === 'string') return node.trim()
  if (typeof node === 'number' && Number.isFinite(node)) return String(node)
  if (Array.isArray(node)) {
    return node.map(extractXmlText).filter(Boolean).join(' ').trim()
  }
  if (node && typeof node === 'object') {
    const record = node as Record<string, unknown>
    if (typeof record['#text'] === 'string') return record['#text'].trim()
    if (typeof record['#text'] === 'number') return String(record['#text'])
    if (record.name !== undefined) return extractXmlText(record.name)
    return Object.entries(record)
      .filter(([key]) => !key.startsWith('@_'))
      .map(([, val]) => extractXmlText(val))
      .filter(Boolean)
      .join(' ')
      .trim()
  }
  return ''
}

function pickLink(record: Record<string, unknown>): string {
  const candidates = normalizeList(record.link)
  for (const item of candidates) {
    if (typeof item === 'string' && item.trim()) return item.trim()
    const obj = asRecord(item)
    const rel = typeof obj['@_rel'] === 'string' ? obj['@_rel'].toLowerCase() : ''
    const href = typeof obj['@_href'] === 'string' ? obj['@_href'].trim() : ''
    if (href && (!rel || rel === 'alternate')) return href
  }
  for (const item of candidates) {
    const obj = asRecord(item)
    const href = typeof obj['@_href'] === 'string' ? obj['@_href'].trim() : ''
    if (href) return href
    const text = extractXmlText(item)
    if (text) return text
  }
  return extractXmlText(record.guid) || extractXmlText(record.id)
}

function pickAuthor(record: Record<string, unknown>): string | null {
  const raw =
    extractXmlText(record['dc:creator']) ||
    extractXmlText(record.author) ||
    ''
  const cleaned = cleanText(stripHtml(raw))
  return cleaned || null
}

function collectRawEntries(doc: Record<string, unknown>): unknown[] {
  const channel = asRecord(asRecord(doc.rss).channel)
  if (channel.item !== undefined) return normalizeList(channel.item)

  const feed = asRecord(doc.feed)
  if (feed.entry !== undefined) return normalizeList(feed.entry)

  const rdf = asRecord(doc['rdf:RDF'])
  if (rdf.item !== undefined) return normalizeList(rdf.item)

  return []
}

/**
 * 基于 fast-xml-parser 解析 RSS 2.0 / Atom / RDF。
 * 兼容 Atom `<link href="..."/>`、`dc:creator` 与 `<author><name>`，异常 XML 直接返回空列表。
 */
export function parseFeed(xml: string, limit = 30): FeedItem[] {
  if (!xml || !xml.trim() || limit <= 0) return []

  let parsed: unknown
  try {
    parsed = xmlParser.parse(xml)
  } catch {
    return []
  }

  const entries = asArray(collectRawEntries(asRecord(parsed)))
  const result: FeedItem[] = []

  for (const raw of entries) {
    if (result.length >= limit) break
    const record = asRecord(raw)

    const title = cleanText(stripHtml(extractXmlText(record.title)))
    const url = decodeEntities(pickLink(record)).trim()
    if (!title || !url) continue

    const bodyRaw =
      extractXmlText(record['content:encoded']) ||
      extractXmlText(record.content) ||
      extractXmlText(record.description) ||
      extractXmlText(record.summary)

    const content = cleanText(stripHtml(bodyRaw)) || title
    const author = pickAuthor(record)
    const publishedAt = parseDate(
      extractXmlText(record.pubDate) ||
        extractXmlText(record.published) ||
        extractXmlText(record.updated) ||
        extractXmlText(record['dc:date'])
    )

    result.push({ title, url, content, author, publishedAt })
  }

  return result
}
