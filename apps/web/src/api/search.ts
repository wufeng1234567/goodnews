import { apiFetch } from './client'
import { readPostSse } from './sse'
import type { CollectCandidateAdvisory } from './social-collect'

export type KeywordSearchScope = 'all' | 'overseas' | 'domestic'
export type KeywordSearchTimeRange = '24h' | '7d' | '30d' | '90d' | 'all'
export type KeywordSearchChannel =
  | 'x'
  | 'reddit'
  | 'web'
  | 'bilibili'
  | 'domestic_news'
  | 'zh_guides'
  | 'github'
  | 'hn'
export type KeywordSearchIntent = 'deals' | 'vendor_news' | 'learn' | 'general'
/** 全网搜索视角预设；'learn' 启用找优质教程模式（优先官方、活跃仓库与社区口碑，降权内容农场）。 */
export type KeywordSearchFocusPreset =
  | 'auto'
  | 'deals'
  | 'learn'
  | 'pitfalls'
  | 'alternatives'
  | 'tech_updates'
export type KeywordSearchXStatus =
  | 'ok'
  | 'auth_required'
  | 'needs_human'
  | 'busy'
  | 'failed'
  | 'skipped'

export type KeywordSearchPlan = {
  intent: KeywordSearchIntent
  keywords?: string[]
  xZhQuery: string | null
  xEnQuery: string | null
  domesticNewsQuery: string | null
  zhGuideQuery: string | null
  githubQuery: string | null
  hnQuery: string | null
}

export type KeywordSearchMetrics = {
  likes?: number
  retweets?: number
  stars?: number
  points?: number
  comments?: number
  views?: number
  favorites?: number
  danmaku?: number
}

/** 命中信源信誉账本时的可信/风险警示摘要。 */
export type KeywordSearchItemReputation = {
  score: number
  tier: 'trusted' | 'neutral' | 'caution'
  contradictsCount: number
  supportsCount: number
  reason?: string
}

export type KeywordSearchItem = {
  id: string
  channel: KeywordSearchChannel
  sourceName: string
  region: 'overseas' | 'domestic'
  title: string
  zhBrief: string | null
  summary: string
  url: string
  author: string | null
  publishedAt: string | null
  metrics: KeywordSearchMetrics
  isAdOrReseller: boolean
  tags: string[]
  reputation?: KeywordSearchItemReputation
  qualityHints?: string[]
  collectAdvisory?: CollectCandidateAdvisory
}

export type KeywordSearchMethodSource = {
  label: string
  url: string
}

export type KeywordSearchMethod = {
  title: string
  product: string
  regionOrChannel: string
  howTo: string
  caveat: string
  sourceUrls: string[]
  sources?: KeywordSearchMethodSource[]
}

export type KeywordSearchChannelStat = {
  channel: KeywordSearchChannel
  label: string
  status: 'ok' | 'empty' | 'skipped' | 'failed'
  count: number
  message: string | null
}

export type KeywordSearchReport = {
  id: string
  query: string
  scope: KeywordSearchScope
  timeRange?: KeywordSearchTimeRange
  focusPreset?: KeywordSearchFocusPreset
  customPrompt?: string
  channels: KeywordSearchChannel[]
  xSort: 'top' | 'live'
  intent: KeywordSearchIntent
  plan: KeywordSearchPlan
  summary: string
  methods: KeywordSearchMethod[]
  items: KeywordSearchItem[]
  channelStats: KeywordSearchChannelStat[]
  warnings: string[]
  xStatus: KeywordSearchXStatus
  xPoolLastRefreshedAt?: string | null
  createdAt: string
}

export type KeywordSearchHistoryEntry = {
  id: string
  query: string
  scope: KeywordSearchScope
  intent: KeywordSearchIntent
  summary: string
  itemCount: number
  methodCount: number
  createdAt: string
}

export type KeywordSearchStreamEvent =
  | { type: 'stage'; stage: 'planning' | 'searching' | 'synthesizing'; message: string }
  | { type: 'plan'; plan: KeywordSearchPlan }
  | { type: 'channel_start'; channel: KeywordSearchChannel; label: string }
  | { type: 'channel_done'; stat: KeywordSearchChannelStat; items: KeywordSearchItem[] }
  | { type: 'done'; report: KeywordSearchReport }
  | { type: 'error'; message: string }

export type KeywordSearchInput = {
  query: string
  scope?: KeywordSearchScope
  timeRange?: KeywordSearchTimeRange
  focusPreset?: KeywordSearchFocusPreset
  customPrompt?: string
  channels?: KeywordSearchChannel[]
  xSort?: 'top' | 'live'
  useLlm?: boolean
}

export async function streamKeywordSearch(
  input: KeywordSearchInput,
  handlers: {
    signal?: AbortSignal
    onEvent: (event: KeywordSearchStreamEvent) => void
  }
): Promise<KeywordSearchReport | null> {
  let finalReport: KeywordSearchReport | null = null
  await readPostSse<KeywordSearchStreamEvent>('/search/stream', input, {
    ...(handlers.signal ? { signal: handlers.signal } : {}),
    onEvent(ev) {
      if (ev.type === 'done') finalReport = ev.report
      handlers.onEvent(ev)
    }
  })
  return finalReport
}

export function listKeywordSearchHistory(limit = 15): Promise<{
  items: KeywordSearchHistoryEntry[]
  latest: KeywordSearchReport | null
}> {
  return apiFetch(`/search/history?limit=${limit}`)
}

export function getKeywordSearch(id: string): Promise<KeywordSearchReport> {
  return apiFetch(`/search/${encodeURIComponent(id)}`)
}

export function deleteKeywordSearch(id: string): Promise<{ deleted: boolean }> {
  return apiFetch(`/search/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export function formatSearchItemForDiagnosis(item: KeywordSearchItem): string {
  const lines = [item.title.trim()]
  if (item.zhBrief && item.zhBrief.trim() !== item.title.trim()) {
    lines.push(`摘要：${item.zhBrief.trim()}`)
  }
  const summary = item.summary.trim()
  if (summary && summary !== item.title.trim() && summary !== item.zhBrief?.trim()) {
    lines.push(summary.slice(0, 1200))
  }
  const dateMatch = item.publishedAt?.match(/20\d{2}[-/]\d{1,2}[-/]\d{1,2}/)?.[0]
  if (dateMatch) {
    lines.push(`发布日期：${dateMatch.replace(/\//g, '-')}`)
  }
  lines.push(`原文链接：${item.url}`)
  return lines.join('\n')
}
