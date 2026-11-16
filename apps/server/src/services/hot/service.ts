import { fetch } from 'undici'
import { collectorError, asRecord, asArray, asString } from '../../collectors/base.js'
import type { Db } from '../../infra/db/connection.js'
import { randomUUID } from 'node:crypto'

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const TOUTIAO_HOT_URL = 'https://www.toutiao.com/hot-event/hot-board/?origin=toutiao_pc'
const BAIDU_HOT_URL = 'https://top.baidu.com/board?tab=realtime'
const SOURCE_TIMEOUT_MS = 8_000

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

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : '网络错误'
}

async function fetchToutiao(signal: AbortSignal): Promise<HotItem[]> {
  const response = await fetch(TOUTIAO_HOT_URL, {
    headers: { 'user-agent': UA, accept: 'application/json' },
    signal: AbortSignal.any([signal, AbortSignal.timeout(SOURCE_TIMEOUT_MS)])
  })
  if (!response.ok) throw new Error(`头条热榜 HTTP ${response.status}`)

  const body = (await response.json().catch(() => null)) as { data?: unknown } | null
  const items: HotItem[] = []

  for (const raw of asArray(body?.data)) {
    const entry = asRecord(raw)
    const title = asString(entry.Title)
    const url = asString(entry.Url)
    if (!title || !url) continue

    const hotValue = asString(entry.HotValue)
    const label = asString(entry.LabelDesc)
    items.push({
      title,
      summary: label || (hotValue ? `热度 ${hotValue}` : ''),
      source: '今日头条热榜',
      url,
      publishedAt: null,
      provider: 'toutiao-hot-board',
      sourceLinkResolved: true
    })
  }

  return items
}

async function fetchBaidu(signal: AbortSignal): Promise<HotItem[]> {
  const response = await fetch(BAIDU_HOT_URL, {
    headers: { 'user-agent': UA, accept: 'text/html' },
    signal: AbortSignal.any([signal, AbortSignal.timeout(SOURCE_TIMEOUT_MS)])
  })
  if (!response.ok) throw new Error(`百度热搜 HTTP ${response.status}`)

  const html = await response.text()
  const match = html.match(/<!--s-data:([\s\S]*?)-->/)
  if (!match?.[1]) return []

  let payload: unknown
  try {
    payload = JSON.parse(match[1])
  } catch {
    return []
  }

  const cards = asArray(asRecord(asRecord(payload).data).cards)
  const content = asArray(asRecord(cards[0]).content)
  const items: HotItem[] = []

  for (const raw of content) {
    const entry = asRecord(raw)
    const title = asString(entry.word)
    const url = asString(entry.url) || asString(entry.rawUrl)
    if (!title || !url) continue

    items.push({
      title,
      summary: asString(entry.desc),
      source: '百度热搜',
      url,
      publishedAt: null,
      provider: 'baidu-hot',
      sourceLinkResolved: true
    })
  }

  return items
}

export class HotService {
  constructor(private readonly db: Db) {}

  async fetch(keyword: string, limit = 20): Promise<HotResult> {
    const warnings: string[] = []
    const errors: string[] = []
    let items: HotItem[] = []

    try {
      items = await fetchToutiao(AbortSignal.timeout(SOURCE_TIMEOUT_MS + 2_000))
    } catch (error) {
      errors.push(`头条热榜：${errorText(error)}`)
    }

    if (items.length === 0) {
      try {
        items = await fetchBaidu(AbortSignal.timeout(SOURCE_TIMEOUT_MS + 2_000))
      } catch (error) {
        errors.push(`百度热搜：${errorText(error)}`)
      }
    }

    if (items.length === 0) {
      throw collectorError(
        'NETWORK_TIMEOUT',
        `热点搜索失败，所有数据源均不可用${errors.length > 0 ? `：${errors.join('；')}` : ''}`
      )
    }

    const keywordText = keyword.trim()
    let filtered = items

    if (keywordText) {
      const lower = keywordText.toLowerCase()
      filtered = items.filter((item) =>
        `${item.title} ${item.summary}`.toLowerCase().includes(lower)
      )

      if (filtered.length === 0) {
        warnings.push('keyword_not_in_hot_board')
        filtered = items
      }
    }

    const result = filtered.slice(0, limit)
    this.save(keywordText, result)
    return { items: result, warnings }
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
