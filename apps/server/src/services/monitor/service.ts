import { randomUUID } from 'node:crypto'
import type { Db } from '../../infra/db/connection.js'
import type { SettingsRepository } from '../../infra/db/repositories/settings-repository.js'
import type { GlobalHotService } from '../hot/global-service.js'
import { normalizeGlobalUrl } from '../hot/triage/layer1-clean.js'
import type { IngestService } from '../ingest/service.js'
import type { LlmClient } from '../llm/client.js'

const SETTINGS_KEY = 'monitor_config'
const MAX_KEPT_BRIEFS = 30
const SEEN_LOOKBACK_BRIEFS = 5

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

export type MonitorDeps = {
  db: Db
  settings: SettingsRepository
  globalHot: GlobalHotService
  ingest: IngestService
  llm?: LlmClient
  autoStart?: boolean
}

type BriefRow = {
  id: string
  trigger_type: 'manual' | 'schedule'
  summary: string
  highlights_json: string
  new_count: number
  seen_urls_json: string
  created_at: string
}

type CandidateItem = MonitorHighlight & {
  normUrl: string
  sortScore: number
}

const DEFAULT_CONFIG: MonitorConfig = {
  enabled: false,
  intervalMinutes: 120,
  includeGlobal: true,
  includeDomestic: true,
  keywords: []
}

const DOMESTIC_LABELS: Record<string, string> = {
  weibo: '微博热搜',
  toutiao: '今日头条',
  baidu: '百度热搜',
  bilibili: 'B站',
  kr36: '36氪',
  ithome: 'IT之家',
  oschina: '开源中国'
}

function clampInterval(value: unknown, fallback: number): number {
  const num = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback
  return Math.min(1440, Math.max(15, num))
}

function normalizeKeywords(input: unknown): string[] {
  if (!Array.isArray(input)) return []
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of input) {
    if (typeof item !== 'string') continue
    const clean = item.trim().slice(0, 40)
    if (!clean) continue
    const key = clean.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(clean)
    if (result.length >= 12) break
  }
  return result
}

function safeJsonArray<T>(raw: string): T[] {
  try {
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? (parsed as T[]) : []
  } catch {
    return []
  }
}

function toBriefView(row: BriefRow): MonitorBriefView {
  return {
    id: row.id,
    triggerType: row.trigger_type,
    summary: row.summary,
    highlights: safeJsonArray<MonitorHighlight>(row.highlights_json),
    newCount: row.new_count,
    createdAt: row.created_at
  }
}

/** 静默后台热点巡检与「今日速览」摘要服务（纯 HTTP/RSS/API，不拉起任何浏览器窗口）。 */
export class MonitorService {
  private readonly db: Db
  private readonly settings: SettingsRepository
  private readonly globalHot: GlobalHotService
  private readonly ingest: IngestService
  private readonly llm?: LlmClient
  private readonly autoStart: boolean

  private timer: ReturnType<typeof setInterval> | null = null
  private nextRunAt: string | null = null
  private running = false

  constructor(deps: MonitorDeps) {
    this.db = deps.db
    this.settings = deps.settings
    this.globalHot = deps.globalHot
    this.ingest = deps.ingest
    if (deps.llm) this.llm = deps.llm
    this.autoStart = Boolean(deps.autoStart)
    if (this.autoStart) this.start()
  }

  getConfig(): MonitorConfig {
    const row = this.settings.get(SETTINGS_KEY)
    if (!row) return { ...DEFAULT_CONFIG }
    try {
      const raw = JSON.parse(row.value_json) as Partial<MonitorConfig>
      return {
        enabled: typeof raw.enabled === 'boolean' ? raw.enabled : DEFAULT_CONFIG.enabled,
        intervalMinutes: clampInterval(raw.intervalMinutes, DEFAULT_CONFIG.intervalMinutes),
        includeGlobal:
          typeof raw.includeGlobal === 'boolean' ? raw.includeGlobal : DEFAULT_CONFIG.includeGlobal,
        includeDomestic:
          typeof raw.includeDomestic === 'boolean'
            ? raw.includeDomestic
            : DEFAULT_CONFIG.includeDomestic,
        keywords: Array.isArray(raw.keywords) ? normalizeKeywords(raw.keywords) : []
      }
    } catch {
      return { ...DEFAULT_CONFIG }
    }
  }

  updateConfig(patch: Partial<MonitorConfig>): MonitorStatusView {
    const current = this.getConfig()
    const next: MonitorConfig = {
      enabled: typeof patch.enabled === 'boolean' ? patch.enabled : current.enabled,
      intervalMinutes:
        patch.intervalMinutes !== undefined
          ? clampInterval(patch.intervalMinutes, current.intervalMinutes)
          : current.intervalMinutes,
      includeGlobal:
        typeof patch.includeGlobal === 'boolean' ? patch.includeGlobal : current.includeGlobal,
      includeDomestic:
        typeof patch.includeDomestic === 'boolean'
          ? patch.includeDomestic
          : current.includeDomestic,
      keywords:
        patch.keywords !== undefined ? normalizeKeywords(patch.keywords) : current.keywords
    }
    this.settings.set(SETTINGS_KEY, next)
    this.start()
    return this.getStatus()
  }

  getLatestBrief(): MonitorBriefView | null {
    const row = this.db
      .prepare('SELECT * FROM monitor_briefs ORDER BY created_at DESC LIMIT 1')
      .get() as BriefRow | undefined
    return row ? toBriefView(row) : null
  }

  listBriefs(limit = 10): MonitorBriefView[] {
    const safeLimit = Math.min(Math.max(1, Math.round(limit)), 30)
    const rows = this.db
      .prepare('SELECT * FROM monitor_briefs ORDER BY created_at DESC LIMIT ?')
      .all(safeLimit) as BriefRow[]
    return rows.map(toBriefView)
  }

  getStatus(): MonitorStatusView {
    const latestBrief = this.getLatestBrief()
    return {
      config: this.getConfig(),
      running: this.running,
      lastRunAt: latestBrief?.createdAt ?? null,
      nextRunAt: this.nextRunAt,
      latestBrief
    }
  }

  start(): void {
    this.stop()
    const config = this.getConfig()
    if (!this.autoStart || !config.enabled) return

    const intervalMs = config.intervalMinutes * 60_000
    this.nextRunAt = new Date(Date.now() + intervalMs).toISOString()
    this.timer = setInterval(() => {
      this.nextRunAt = new Date(Date.now() + intervalMs).toISOString()
      void this.runNow('schedule')
    }, intervalMs)
    this.timer.unref?.()
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
    this.nextRunAt = null
  }

  private loadRecentSeenUrls(): Set<string> {
    const rows = this.db
      .prepare('SELECT seen_urls_json FROM monitor_briefs ORDER BY created_at DESC LIMIT ?')
      .all(SEEN_LOOKBACK_BRIEFS) as Array<{ seen_urls_json: string }>
    const seen = new Set<string>()
    for (const row of rows) {
      for (const u of safeJsonArray<string>(row.seen_urls_json)) {
        if (typeof u === 'string' && u) seen.add(u)
      }
    }
    return seen
  }

  private collectCandidates(config: MonitorConfig, prevSeen: Set<string>): CandidateItem[] {
    const lowerKeywords = config.keywords.map((k) => k.toLowerCase())
    const byUrl = new Map<string, CandidateItem>()

    const register = (raw: Omit<CandidateItem, 'normUrl' | 'sortScore' | 'isNew'>) => {
      const url = raw.url.trim()
      if (!url) return
      const normUrl = normalizeGlobalUrl(url)
      if (!normUrl || byUrl.has(normUrl)) return

      const haystack = `${raw.title} ${raw.zhBrief ?? ''}`.toLowerCase()
      const matched = lowerKeywords.some((kw) => haystack.includes(kw))
      const sortScore = raw.score + (matched ? 25 : 0)
      byUrl.set(normUrl, {
        ...raw,
        normUrl,
        score: raw.score,
        isNew: !prevSeen.has(normUrl),
        sortScore
      })
    }

    if (config.includeGlobal) {
      const globalItems = this.globalHot.listItems({ status: 'kept', sort: 'score', limit: 30 }).items
      for (const item of globalItems) {
        register({
          title: item.title,
          url: item.url,
          sourceName: item.sourceName,
          platform: item.platform,
          category: item.category,
          zhBrief: item.zhBrief ?? (item.summary ? item.summary.slice(0, 140) : null),
          score: Math.round(item.score)
        })
      }
    }

    if (config.includeDomestic) {
      const docs = this.ingest.listDocuments('', 25)
      for (const doc of docs) {
        const snippet = doc.content && doc.content !== doc.title ? doc.content.slice(0, 140) : null
        register({
          title: doc.title,
          url: doc.url,
          sourceName: DOMESTIC_LABELS[doc.platform] ?? doc.platform,
          platform: doc.platform,
          category: 'domestic',
          zhBrief: snippet,
          score: doc.status === 'new' ? 68 : 58
        })
      }
    }

    return [...byUrl.values()].sort((a, b) => {
      if (a.isNew !== b.isNew) return a.isNew ? -1 : 1
      return b.sortScore - a.sortScore
    })
  }

  private async buildSummary(
    highlights: MonitorHighlight[],
    newCount: number
  ): Promise<string> {
    if (highlights.length === 0) {
      return '暂无可展示热点，请先检查网络或开启信源'
    }
    if (newCount === 0) {
      return '本轮巡检暂无新增条目，已保留近期高分动态'
    }

    const newOnes = highlights.filter((item) => item.isNew).slice(0, 3)
    const fallbackTitles = newOnes.map((item) => (item.zhBrief || item.title).slice(0, 36))
    const fallback = `本轮新增 ${newCount} 条：${fallbackTitles.join('；')}`.slice(0, 140)

    if (!this.autoStart || !this.llm?.hasApiKey()) {
      return fallback
    }

    try {
      const lines = highlights
        .slice(0, 6)
        .map((item, i) => `${i + 1}. [${item.sourceName}${item.isNew ? '·新' : ''}] ${item.zhBrief || item.title}`)
        .join('\n')
      const reply = await this.llm.complete(
        [
          {
            role: 'user',
            content: `你是信息速览助手。根据以下新增 ${newCount} 条最新采集焦点，用一句简洁中文概括今日重点（80-120 字，不要标题、不要列表或 Markdown 符号）：\n${lines}`
          }
        ],
        AbortSignal.timeout(12_000)
      )
      const cleaned = reply.replace(/\s+/g, ' ').trim().slice(0, 160)
      return cleaned.length >= 12 ? cleaned : fallback
    } catch {
      return fallback
    }
  }

  async runNow(
    triggerType: 'manual' | 'schedule' = 'manual',
    options?: { skipFetch?: boolean }
  ): Promise<MonitorBriefView> {
    if (this.running) {
      return (
        this.getLatestBrief() ?? {
          id: randomUUID(),
          triggerType,
          summary: '巡检正在进行中，请稍候查看结果',
          highlights: [],
          newCount: 0,
          createdAt: new Date().toISOString()
        }
      )
    }

    this.running = true
    try {
      const config = this.getConfig()
      if (!options?.skipFetch) {
        await Promise.allSettled([
          config.includeGlobal
            ? this.globalHot.refresh({ includeX: false, useLlm: false })
            : Promise.resolve(),
          config.includeDomestic ? this.ingest.collectAll() : Promise.resolve()
        ])
      }

      const prevSeen = this.loadRecentSeenUrls()
      const candidates = this.collectCandidates(config, prevSeen)
      const highlights: MonitorHighlight[] = candidates.slice(0, 8).map((item) => ({
        title: item.title,
        url: item.url,
        sourceName: item.sourceName,
        platform: item.platform,
        category: item.category,
        zhBrief: item.zhBrief,
        score: item.score,
        isNew: item.isNew
      }))

      const newCount = candidates.filter((item) => item.isNew).length
      const summary = await this.buildSummary(highlights, newCount)
      const seenUrls = candidates.map((item) => item.normUrl).slice(0, 300)
      const createdAt = new Date().toISOString()
      const id = randomUUID()

      this.db
        .prepare(
          `INSERT INTO monitor_briefs
             (id, trigger_type, summary, highlights_json, new_count, seen_urls_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          triggerType,
          summary,
          JSON.stringify(highlights),
          newCount,
          JSON.stringify(seenUrls),
          createdAt
        )

      this.db
        .prepare(
          `DELETE FROM monitor_briefs
           WHERE id NOT IN (SELECT id FROM monitor_briefs ORDER BY created_at DESC LIMIT ?)`
        )
        .run(MAX_KEPT_BRIEFS)

      return { id, triggerType, summary, highlights, newCount, createdAt }
    } finally {
      this.running = false
    }
  }
}
