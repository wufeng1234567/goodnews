import { cleanText, parseDate, stripHtml } from './clean.js'
import type { FeedItem } from './types.js'

function unwrap(raw: string): string {
  const cdata = raw.match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/)
  return (cdata?.[1] ?? raw).trim()
}

function pickTag(block: string, names: string[]): string {
  for (const name of names) {
    const pattern = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i')
    const match = block.match(pattern)
    if (match?.[1]) return unwrap(match[1])
  }
  return ''
}

function pickLink(block: string): string {
  const text = pickTag(block, ['link'])
  if (text) return text

  const href = block.match(/<link[^>]*\bhref=["']([^"']+)["']/i)?.[1]
  return href ? unwrap(href) : ''
}

function splitEntries(xml: string): string[] {
  const items = [...xml.matchAll(/<item\b[\s\S]*?<\/item>/gi)].map((match) => match[0])
  if (items.length > 0) return items

  return [...xml.matchAll(/<entry\b[\s\S]*?<\/entry>/gi)].map((match) => match[0])
}

/**
 * 轻量 RSS 2.0 / Atom 解析，只取采集需要的字段。
 * 不引入 XML 依赖：订阅源结构稳定，正则足够；异常条目直接跳过。
 */
export function parseFeed(xml: string, limit = 30): FeedItem[] {
  const result: FeedItem[] = []

  for (const block of splitEntries(xml).slice(0, limit)) {
    const title = cleanText(stripHtml(pickTag(block, ['title'])))
    const url = pickLink(block).trim()
    if (!title || !url) continue

    const bodyHtml = pickTag(block, ['content:encoded', 'content', 'description', 'summary'])
    const content = cleanText(stripHtml(bodyHtml)) || title
    const author =
      cleanText(stripHtml(pickTag(block, ['dc:creator', 'author', 'name']))) || null
    const publishedAt = parseDate(pickTag(block, ['pubDate', 'published', 'updated', 'dc:date']))

    result.push({ title, url, content, author, publishedAt })
  }

  return result
}