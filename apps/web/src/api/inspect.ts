import { apiFetch } from './client'
import { readPostSse } from './sse'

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

export function inspectItem(input: CreateInspectRequest): Promise<ItemInspectionView> {
  return apiFetch<ItemInspectionView>('/inspect', {
    method: 'POST',
    body: JSON.stringify(input)
  })
}

export function streamInspectItem(
  input: CreateInspectRequest,
  handlers: { onEvent: (event: InspectStreamEvent) => void; signal?: AbortSignal }
): Promise<void> {
  return readPostSse('/inspect/stream', input, {
    ...handlers,
    errorMessage: 'AI 鉴定流式接口不可用'
  })
}

export function listInspections(limit = 50): Promise<{ items: ItemInspectionView[] }> {
  return apiFetch<{ items: ItemInspectionView[] }>(`/inspect?limit=${limit}`)
}

export function getInspectionByUrl(url: string): Promise<{ item: ItemInspectionView | null }> {
  return apiFetch<{ item: ItemInspectionView | null }>(
    `/inspect/by-url?url=${encodeURIComponent(url)}`
  )
}

export function deleteInspection(id: string): Promise<{ deleted: boolean }> {
  return apiFetch<{ deleted: boolean }>(`/inspect/${encodeURIComponent(id)}`, {
    method: 'DELETE'
  })
}
