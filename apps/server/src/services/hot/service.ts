import { XMLParser } from 'fast-xml-parser'
import { fetch } from 'undici'
import { collectorError, asRecord, asArray, asString } from '../../collectors/base.js'
import type { Db } from '../../infra/db/connection.js'
import { randomUUID } from 'node:crypto'

export type HotItem = {
  title: string
  summary: string
  source: string
  url: string
  publishedAt: string | null
  provider: string
  sourceLinkResolved: boolean
}

export type HotResult = {
  items: HotItem[]
  warnings: string[]
}

function pick(value: unknown): string {
  if (value === undefined || value === null) return ''
  if (typeof value === 'object') {
    const record = asRecord(value)
    return asString(record['#text'])
  }
  return String(value)
}

export class HotService {
  constructor(private readonly db: Db) {}

  async fetch(keyword: string, limit = 20): Promise<HotResult> {
    const url = `https://news.google.com/rss/search?q=${encodeURIComponent(keyword)}&hl=zh-CN&gl=CN&ceid=CN:zh-Hans`

    let xml: string
    try {
      const response = await fetch(url, {
        headers: { 'user-agent': 'goodnews/0.1 (+local)' },
        signal: AbortSignal.timeout(15_000)
      })
      if (!response.ok) {
        throw collectorError('NETWORK_TIMEOUT', `热点搜索返回 HTTP ${response.status}`)
      }
      xml = await response.text()
    } catch (error) {
      if ((error as { code?: string }).code) throw error
      throw collectorError(
        'NETWORK_TIMEOUT',
        `热点搜索失败：${error instanceof Error ? error.message : '网络错误'}`
      )
    }

    const parser = new XMLParser({ ignoreAttributes: false })
    const document = asRecord(parser.parse(xml) as unknown)
    const channel = asRecord(asRecord(document.rss).channel)
    const rawItems = asArray(channel.item)

    if (rawItems.length === 0) {
      throw collectorError('EMPTY_RESULT', `未找到与“${keyword}”相关的热点`)
    }

    const warnings: string[] = []
    const items: HotItem[] = rawItems.slice(0, limit).map((raw) => {
      const item = asRecord(raw)
      const link = pick(item.link)
      const source = pick(asRecord(item.source)['#text'] ?? asRecord(item.source))
      const resolved = !link.includes('news.google.com')
      if (!resolved && !warnings.includes('unresolved_source_link')) {
        warnings.push('unresolved_source_link')
      }
      return {
        title: pick(item.title),
        summary: pick(item.description),
        source: source || '未知来源',
        url: link,
        publishedAt: pick(item.pubDate) || null,
        provider: 'google-news-rss',
        sourceLinkResolved: resolved
      }
    })

    this.save(keyword, items)
    return { items, warnings }
  }

  private save(keyword: string, items: HotItem[]): void {
    const insert = this.db.prepare(
      `INSERT OR IGNORE INTO hot_items
       (id, keyword, title, summary, source, url, published_at, provider, fetched_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    const now = new Date().toISOString()
    const write = this.db.transaction((rows: HotItem[]) => {
      for (const item of rows) {
        insert.run(
          randomUUID(),
          keyword,
          item.title,
          item.summary,
          item.source,
          item.url,
          item.publishedAt,
          item.provider,
          now
        )
      }
    })
    write(items)
  }
}
