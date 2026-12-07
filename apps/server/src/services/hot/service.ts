import { fetch } from 'undici'
import { collectorError, asRecord, asArray, asString } from '../../collectors/base.js'
import type { Db } from '../../infra/db/connection.js'
import { proxyFetch } from '../../infra/net/proxy.js'
import { parseFeed } from '../ingest/rss.js'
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

const BILIBILI_HOT_URL = 'https://s.search.bilibili.com/main/hotword'

function formatHeat(value: unknown): string {
  const num = Number(value)
  if (!Number.isFinite(num) || num <= 0) return ''
  return num >= 10_000 ? `热度 ${(num / 10_000).toFixed(1)} 万` : `热度 ${num}`
}

/** 解析 B 站热搜 JSON；导出以便单测。 */
export function parseBilibiliItems(payload: unknown): HotItem[] {
  const list = asArray(asRecord(payload).list)
  const items: HotItem[] = []

  for (const raw of list) {
    const entry = asRecord(raw)
    const title = asString(entry.show_name) || asString(entry.keyword)
    if (!title) continue

    items.push({
      title,
      summary: formatHeat(entry.heat_score),
      source: 'B站热搜',
      url: `https://search.bilibili.com/all?keyword=${encodeURIComponent(title)}`,
      publishedAt: null,
      provider: 'bilibili-hotword',
      sourceLinkResolved: true
    })
  }

  return items
}

async function fetchBilibili(signal: AbortSignal): Promise<HotItem[]> {
  const response = await fetch(BILIBILI_HOT_URL, {
    headers: { 'user-agent': UA, accept: 'application/json' },
    signal: AbortSignal.any([signal, AbortSignal.timeout(SOURCE_TIMEOUT_MS)])
  })
  if (!response.ok) throw new Error(`B站热搜 HTTP ${response.status}`)

  const body = await response.json().catch(() => null)
  return parseBilibiliItems(body)
}

const DOMESTIC_TECH_RSS_SOURCES = [
  { name: 'IT之家', provider: 'ithome-rss', url: 'https://www.ithome.com/rss/', maxItems: 30 },
  { name: '36氪', provider: '36kr-rss', url: 'https://36kr.com/feed', maxItems: 25 },
  { name: '少数派', provider: 'sspai-rss', url: 'https://sspai.com/feed', maxItems: 20 }
] as const

async function fetchDomesticTechRss(
  cfg: (typeof DOMESTIC_TECH_RSS_SOURCES)[number],
  signal: AbortSignal
): Promise<HotItem[]> {
  const response = await proxyFetch(
    cfg.url,
    {
      headers: {
        'user-agent': UA,
        accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml'
      },
      signal: AbortSignal.any([signal, AbortSignal.timeout(SOURCE_TIMEOUT_MS)])
    },
    { mode: 'auto' }
  )
  if (!response.ok) throw new Error(`${cfg.name} HTTP ${response.status}`)
  const entries = parseFeed(await response.text(), cfg.maxItems)
  return entries
    .filter((entry) => Boolean(entry.title && entry.url))
    .map((entry) => ({
      title: entry.title,
      summary: entry.content === entry.title ? '' : entry.content.slice(0, 260),
      source: cfg.name,
      url: entry.url,
      publishedAt: entry.publishedAt,
      provider: cfg.provider,
      sourceLinkResolved: true
    }))
}

/** 各源按顺序交替，避免第一个源占满全部名额。 */
export function interleave(lists: HotItem[][]): HotItem[] {
  const result: HotItem[] = []
  const longest = lists.reduce((max, list) => Math.max(max, list.length), 0)

  for (let index = 0; index < longest; index += 1) {
    for (const list of lists) {
      const item = list[index]
      if (item) result.push(item)
    }
  }
  return result
}

export function dedupeByTitle(items: HotItem[]): HotItem[] {
  const seen = new Set<string>()
  return items.filter((item) => {
    const key = item.title.replace(/\s+/g, '').toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

const TRACKING_PARAMS = [
  'log_pb',
  'category_name',
  'event_type',
  'entrance_hotspot',
  'hot_board_cluster_id',
  'hot_board_impr_id',
  'jump_page',
  'location',
  'page_location',
  'source',
  'style_id',
  'topic_id',
  'rank'
]

/** 去掉热榜链接里的追踪参数；头条 trending 链接只保留可读的路径。 */
export function cleanHotUrl(raw: string): string {
  try {
    const url = new URL(raw)
    if (url.hostname.endsWith('toutiao.com') && url.pathname.startsWith('/trending/')) {
      return `${url.origin}${url.pathname}`
    }
    for (const key of TRACKING_PARAMS) url.searchParams.delete(key)
    return url.toString()
  } catch {
    return raw
  }
}

const GENERIC_KEYWORD_TERMS = [
  '热点',
  '热搜',
  '热榜',
  '热门',
  '新闻',
  '资讯',
  '今天',
  '今日',
  '现在',
  '最近',
  '当前',
  '有啥',
  '有什么'
]

/** 把「今天的热点」「科技热搜」这类泛词剥离，只保留真正要过滤的主题。 */
export function normalizeHotKeyword(keyword: string): string {
  let text = keyword
  for (const term of GENERIC_KEYWORD_TERMS) {
    text = text.split(term).join(' ')
  }
  return text
    .replace(/[的了吗呢]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * 按关键词过滤热榜。未命中时返回空列表，而不是回退成全量热榜——
 * 回退会让模型误以为“找到 N 条热点”，进而在无关榜单上反复换关键词。
 */
export function filterHotItems(
  items: HotItem[],
  keyword: string
): { items: HotItem[]; warnings: string[] } {
  const text = normalizeHotKeyword(keyword)
  if (!text) return { items, warnings: [] }

  const terms = text
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)

  const matched = items.filter((item) => {
    const haystack = `${item.title} ${item.summary}`.toLowerCase()
    return terms.every((term) => haystack.includes(term))
  })

  if (matched.length === 0) {
    return { items: [], warnings: ['keyword_not_in_hot_board'] }
  }
  return { items: matched, warnings: [] }
}

export class HotService {
  constructor(private readonly db: Db) {}

  async fetch(keyword: string, limit = 20): Promise<HotResult> {
    const warnings: string[] = []
    const errors: string[] = []

    const sources: Array<{ name: string; load: () => Promise<HotItem[]> }> = [
      ...(process.env.NODE_ENV !== 'test'
        ? DOMESTIC_TECH_RSS_SOURCES.map((cfg) => ({
            name: cfg.name,
            load: () => fetchDomesticTechRss(cfg, AbortSignal.timeout(SOURCE_TIMEOUT_MS + 2_000))
          }))
        : []),
      {
        name: '今日头条热榜',
        load: () => fetchToutiao(AbortSignal.timeout(SOURCE_TIMEOUT_MS + 2_000))
      },
      {
        name: '百度热搜',
        load: () => fetchBaidu(AbortSignal.timeout(SOURCE_TIMEOUT_MS + 2_000))
      },
      {
        name: 'B站热搜',
        load: () => fetchBilibili(AbortSignal.timeout(SOURCE_TIMEOUT_MS + 2_000))
      }
    ]

    const settled = await Promise.allSettled(sources.map((source) => source.load()))
    const lists: HotItem[][] = []

    settled.forEach((result, index) => {
      if (result.status === 'fulfilled') {
        lists.push(result.value)
        return
      }
      errors.push(`${sources[index]!.name}：${errorText(result.reason)}`)
      warnings.push('hot_source_partial')
    })

    const merged = dedupeByTitle(interleave(lists))
    if (merged.length === 0) {
      throw collectorError(
        'NETWORK_TIMEOUT',
        `热点搜索失败，所有数据源均不可用${errors.length > 0 ? `：${errors.join('；')}` : ''}`
      )
    }

    const keywordText = keyword.trim()
    const filtered = filterHotItems(merged, keywordText)
    warnings.push(...filtered.warnings)

    const result = filtered.items
      .slice(0, limit)
      .map((item) => ({ ...item, url: cleanHotUrl(item.url) }))

    if (result.length > 0) this.save(keywordText, result)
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
