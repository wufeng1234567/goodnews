export type HotCategory = 'ai' | 'tech' | 'politics' | 'other'
export type TriageStatus = 'kept' | 'dropped'
export type TriageMethod = 'rule_only' | 'flash_llm'

export type HotMetrics = {
  likes?: number
  retweets?: number
  replies?: number
  bookmarks?: number
  views?: number
  points?: number
  comments?: number
  upvotes?: number
  stars?: number
  todayStars?: number
  postCount?: string
}

export type RawGlobalCandidate = {
  sourceId: string
  platform: 'x' | 'hackernews' | 'huggingface' | 'reddit' | 'rss' | 'v2ex' | 'nodeseek' | 'telegram' | 'github'
  sourceName: string
  categoryHint: HotCategory
  title: string
  summary: string
  url: string
  author: string | null
  publishedAt: string | null
  metrics: HotMetrics
  isPromoted?: boolean
  lang?: string | null
}

export type ScoreBreakdown = {
  domainScore: number
  heatScore: number
  freshnessScore: number
  sourceBonus: number
  penalty: number
}

export type TriagedHotItem = RawGlobalCandidate & {
  id?: string
  urlHash: string
  titleKey: string
  contentHash: string
  category: HotCategory
  score: number
  scoreBreakdown: ScoreBreakdown
  matchedTags: string[]
  triageStatus: TriageStatus
  triageMethod: TriageMethod
  dropReason: string | null
  zhBrief: string | null
  alsoReportedBy: string[]
  fetchedAt: string
}

export type GlobalHotSource = {
  id: string
  name: string
  platform: string
  kind: 'x' | 'api' | 'rss'
  categoryHint: HotCategory
  url: string
  enabled: boolean
  requiresXAuth: boolean
  lastRunAt: string | null
  lastStatus: string | null
  lastError: string | null
}

export type XCaptureStatus = 'ok' | 'auth_required' | 'needs_human' | 'busy' | 'failed' | 'skipped'

export type GlobalHotRefreshResult = {
  items: TriagedHotItem[]
  stats: {
    fetched: number
    kept: number
    dropped: number
    flashUsed: boolean
    xStatus: XCaptureStatus
  }
  warnings: string[]
}

export type GlobalHotPreviewItem = {
  sourceId: string
  sourceName: string
  platform: RawGlobalCandidate['platform']
  categoryHint: HotCategory
  title: string
  url: string
  publishedAt: string | null
}

export type GlobalHotStreamEvent =
  | {
      type: 'stage'
      stage: 'prepare' | 'fetch' | 'triage' | 'flash' | 'done'
      label: string
      detail?: string
    }
  | {
      type: 'source_start'
      sourceId: string
      sourceName: string
      platform: string
    }
  | {
      type: 'source_done'
      sourceId: string
      sourceName: string
      platform: string
      status: 'ok' | 'failed' | 'skipped'
      count: number
      error?: string
      previewItems: GlobalHotPreviewItem[]
    }
  | {
      type: 'triage_done'
      fetched: number
      kept: number
      dropped: number
      items: TriagedHotItem[]
    }
  | {
      type: 'flash_batch'
      batchIndex: number
      batchTotal: number
      updatedItems: TriagedHotItem[]
    }
  | {
      type: 'done'
      result: GlobalHotRefreshResult
    }
  | {
      type: 'error'
      message: string
    }
