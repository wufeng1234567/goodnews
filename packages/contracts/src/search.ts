import type { CollectCandidateAdvisory } from './social-collect.js'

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

export type KeywordSearchFocusPreset =
  | 'auto'
  | 'deals'
  | 'learn'
  | 'pitfalls'
  | 'alternatives'
  | 'tech_updates'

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

export type KeywordSearchXStatus =
  | 'ok'
  | 'auth_required'
  | 'needs_human'
  | 'busy'
  | 'failed'
  | 'skipped'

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
  | {
      type: 'stage'
      stage: 'planning' | 'searching' | 'synthesizing'
      message: string
    }
  | {
      type: 'plan'
      plan: KeywordSearchPlan
    }
  | {
      type: 'channel_start'
      channel: KeywordSearchChannel
      label: string
    }
  | {
      type: 'channel_done'
      stat: KeywordSearchChannelStat
      items: KeywordSearchItem[]
    }
  | {
      type: 'done'
      report: KeywordSearchReport
    }
  | {
      type: 'error'
      message: string
    }
