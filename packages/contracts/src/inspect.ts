export type InspectVerdict =
  | 'real_perk'
  | 'useful_tool'
  | 'hype_pr'
  | 'reseller_ad'
  | 'expired'
  | 'unverified'

export const INSPECT_VERDICT_LABELS: Record<InspectVerdict, string> = {
  real_perk: '真福利',
  useful_tool: '实用工具',
  hype_pr: '营销软文',
  reseller_ad: '代充引流',
  expired: '已过期',
  unverified: '待求证'
}

export type InspectSentiment = 'positive' | 'mixed' | 'warning'

export type InspectCommunityNote = {
  source: string
  title: string
  snippet: string
  url: string
  sentiment: InspectSentiment
}

export type ItemInspectionView = {
  id: string
  url: string
  title: string
  sourceName: string
  verdict: InspectVerdict
  verdictReason: string
  summary: string
  quotaAndPrice: string
  steps: string[]
  pitfalls: string[]
  communityNotes: InspectCommunityNote[]
  webpageRead: boolean
  cached?: boolean
  createdAt: string
  updatedAt: string
}

export type CreateInspectRequest = {
  url: string
  title: string
  summary?: string
  sourceName?: string
  forceRefresh?: boolean
}

export type InspectStep = 'page' | 'community' | 'synthesize'

export type InspectStreamEvent =
  | { type: 'progress'; step: InspectStep; message: string }
  | { type: 'done'; item: ItemInspectionView }
  | { type: 'error'; message: string }

export type InspectListResponse = {
  items: ItemInspectionView[]
}
