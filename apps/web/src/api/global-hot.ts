import { apiFetch } from './client'
import { readPostSse } from './sse'
import type { PlatformCredentialView, PlatformLoginView, PlatformName } from './resources'
import type { XAccountView } from './x-accounts'

export type HotCategory = 'ai' | 'tech' | 'politics' | 'other'
export type TriageStatus = 'kept' | 'dropped'
export type TriageMethod = 'rule_only' | 'flash_llm'
export type XCaptureStatus = 'ok' | 'auth_required' | 'needs_human' | 'busy' | 'failed' | 'skipped'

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

export type ScoreBreakdown = {
  domainScore: number
  heatScore: number
  freshnessScore: number
  sourceBonus: number
  penalty: number
}

export type TriagedHotItem = {
  id?: string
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

export type ProxyStatus = {
  enabled: boolean
  serverMasked: string | null
  source: 'env' | 'winreg' | 'none'
}

export type XAuthStatusView = {
  loggedIn: boolean
  status: 'ready' | 'auth_required' | 'login_in_progress'
  cookieMasked: string | null
  updatedAt: string | null
  hasAutoAuth: boolean
  autoEmailMasked: string | null
  hasAutoPin: boolean
  activeLogin: PlatformLoginView | null
  accounts?: XAccountView[]
  readyCount?: number
  primaryHandle?: string | null
  primaryLabel?: string | null
}

export type GlobalHotPreviewItem = {
  sourceId: string
  sourceName: string
  platform: 'x' | 'hackernews' | 'huggingface' | 'reddit' | 'rss' | 'v2ex' | 'nodeseek' | 'telegram' | 'github'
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
      result: GlobalHotRefreshResponse
    }
  | {
      type: 'error'
      message: string
    }

export type GlobalHotListParams = {
  category?: 'all' | HotCategory
  platform?: string
  status?: 'kept' | 'dropped' | 'all'
  q?: string
  sort?: 'score' | 'latest' | 'heat'
  limit?: number
}

export type GlobalHotListResponse = {
  items: TriagedHotItem[]
  totalKept: number
  totalDropped: number
}

export type GlobalHotRefreshInput = {
  category?: 'all' | HotCategory
  sourceIds?: string[]
  includeX?: boolean
  useLlm?: boolean
  limit?: number
}

export type GlobalHotRefreshResponse = {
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

export type GlobalHotSourcesResponse = {
  items: GlobalHotSource[]
  proxy: ProxyStatus
  xAuth: XAuthStatusView
}

export type PlatformAutoAuthInput = {
  email?: string
  usernameHandle?: string
  password?: string
  pin?: string
}

/** 按筛选条件查询本地已落库的外网热点条目。 */
export function listGlobalHot(params: GlobalHotListParams = {}): Promise<GlobalHotListResponse> {
  const query = new URLSearchParams()
  if (params.category && params.category !== 'all') query.set('category', params.category)
  if (params.platform?.trim()) query.set('platform', params.platform.trim())
  if (params.status) query.set('status', params.status)
  if (params.q?.trim()) query.set('q', params.q.trim())
  if (params.sort) query.set('sort', params.sort)
  if (params.limit !== undefined) query.set('limit', String(params.limit))
  const suffix = query.toString()
  return apiFetch<GlobalHotListResponse>(`/global-hot${suffix ? `?${suffix}` : ''}`)
}

/** 触发一轮外网公开源与 X 频道抓取及三层筛选。 */
export function refreshGlobalHot(
  input: GlobalHotRefreshInput = {}
): Promise<GlobalHotRefreshResponse> {
  return apiFetch<GlobalHotRefreshResponse>('/global-hot/refresh', {
    method: 'POST',
    body: JSON.stringify(input)
  })
}

export type GlobalHotStreamHandlers = {
  onEvent: (event: GlobalHotStreamEvent) => void
  signal?: AbortSignal
}

/** 发起流式 SSE 刷新：实时推送采集来源进度、预览标题、规则初筛与逐批中文速览。 */
export function streamRefreshGlobalHot(
  input: GlobalHotRefreshInput = {},
  handlers: GlobalHotStreamHandlers
): Promise<void> {
  return readPostSse('/global-hot/refresh/stream', input, {
    ...handlers,
    errorMessage: '外网热点流式接口不可用'
  })
}

/** 读取外网信源清单及代理、X 登录态可用性。 */
export function listGlobalHotSources(): Promise<GlobalHotSourcesResponse> {
  return apiFetch<GlobalHotSourcesResponse>('/global-hot/sources')
}

/** 切换单个外网采集源的启用状态。 */
export function setGlobalHotSourceEnabled(id: string, enabled: boolean): Promise<GlobalHotSource> {
  return apiFetch<GlobalHotSource>(`/global-hot/sources/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ enabled })
  })
}

/** 加密保存平台可选自动登录凭据（服务端只返回掩码）。 */
export function savePlatformAutoAuth(
  platform: PlatformName,
  input: PlatformAutoAuthInput
): Promise<PlatformCredentialView> {
  return apiFetch<PlatformCredentialView>(`/platforms/${platform}/auto-auth`, {
    method: 'PUT',
    body: JSON.stringify(input)
  })
}

/** 清除平台已保存的自动登录凭据。 */
export function clearPlatformAutoAuth(
  platform: PlatformName
): Promise<PlatformCredentialView | { platform: string; removed?: boolean }> {
  return apiFetch(`/platforms/${platform}/auto-auth`, { method: 'DELETE' })
}

/** 人工完成验证码或二次核验后，触发登录任务立即复检。 */
export function resumePlatformLogin(loginId: string): Promise<PlatformLoginView> {
  return apiFetch<PlatformLoginView>(`/platforms/login/${encodeURIComponent(loginId)}/resume`, {
    method: 'POST',
    body: '{}'
  })
}

function formatIsoDate(value: string | null | undefined): string | null {
  if (!value) return null
  const match = value.match(/20\d{2}[-/]\d{1,2}[-/]\d{1,2}/)
  return match ? match[0].replace(/\//g, '-') : null
}

/** 将外网热点条目整理为信息核实页面可直接分析的事实上下文（剥离聚合站与搬运者用户名避免污染主体）。 */
export function formatGlobalHotForDiagnosis(item: {
  title: string
  zhBrief?: string | null
  summary?: string | null
  author?: string | null
  sourceName?: string | null
  publishedAt?: string | null
  url: string
}): string {
  const lines = [item.title]
  if (item.zhBrief && item.zhBrief.trim() !== item.title.trim()) {
    lines.push(`摘要：${item.zhBrief.trim()}`)
  }
  const summary = item.summary?.trim()
  if (summary && summary !== item.title.trim()) {
    lines.push(summary.slice(0, 1200))
  }
  const dateStr = formatIsoDate(item.publishedAt)
  if (dateStr) lines.push(`发布日期：${dateStr}`)
  lines.push(`原文链接：${item.url}`)
  return lines.join('\n')
}
