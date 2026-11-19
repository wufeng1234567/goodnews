export type SourceKind = 'rss' | 'hot' | 'api'

export type ManagedSource = {
  id: string
  name: string
  platform: string
  kind: SourceKind
  url: string
  enabled: boolean
  intervalMinutes: number
  lastCursor: string | null
  lastRunAt: string | null
  lastStatus: string | null
  lastError: string | null
}

export type FeedItem = {
  title: string
  url: string
  content: string
  author: string | null
  publishedAt: string | null
}

export type CollectSummary = {
  sourceId: string
  sourceName: string
  fetched: number
  inserted: number
  duplicated: number
  failed: number
  error?: string
}

export type StoredDocument = {
  id: string
  sourceId: string
  platform: string
  title: string
  content: string
  author: string | null
  publishedAt: string | null
  url: string
  fetchedAt: string
  /** 最近一次采集时的去重结果。 */
  status: 'new' | 'duplicate'
}