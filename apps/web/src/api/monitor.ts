import { apiFetch } from './client'

export type MonitorConfig = {
  enabled: boolean
  intervalMinutes: number
  includeGlobal: boolean
  includeDomestic: boolean
  keywords: string[]
}

export type MonitorHighlight = {
  title: string
  url: string
  sourceName: string
  platform: string
  category: string
  zhBrief: string | null
  score: number
  isNew: boolean
}

export type MonitorBriefView = {
  id: string
  triggerType: 'manual' | 'schedule'
  summary: string
  highlights: MonitorHighlight[]
  newCount: number
  createdAt: string
}

export type MonitorStatusView = {
  config: MonitorConfig
  running: boolean
  lastRunAt: string | null
  nextRunAt: string | null
  latestBrief: MonitorBriefView | null
}

export function getMonitorStatus(): Promise<MonitorStatusView> {
  return apiFetch<MonitorStatusView>('/monitor/status')
}

export function updateMonitorConfig(patch: Partial<MonitorConfig>): Promise<MonitorStatusView> {
  return apiFetch<MonitorStatusView>('/monitor/config', {
    method: 'PUT',
    body: JSON.stringify(patch)
  })
}

export function runMonitorNow(): Promise<{
  brief: MonitorBriefView
  status: MonitorStatusView
}> {
  return apiFetch<{ brief: MonitorBriefView; status: MonitorStatusView }>('/monitor/run', {
    method: 'POST',
    body: '{}'
  })
}

export function listMonitorBriefs(limit = 6): Promise<{ items: MonitorBriefView[] }> {
  return apiFetch<{ items: MonitorBriefView[] }>(`/monitor/briefs?limit=${limit}`)
}
