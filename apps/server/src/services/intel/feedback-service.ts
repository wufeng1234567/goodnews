import { randomUUID } from 'node:crypto'
import type {
  CreateIntelFeedbackInput,
  IntelDiagnosticsSnapshot,
  IntelFeedbackEntry,
  IntelFeedbackStatus,
  KeywordSearchChannelStat,
  UpdateIntelFeedbackInput
} from '@goodnews/contracts'
import type { Db } from '../../infra/db/connection.js'
import type { XAccountService } from '../credentials/x-accounts.js'
import type { XBloggerService } from '../x-bloggers/service.js'
import type { XSearchApiConfigService } from '../x-public/search-api-config.js'
import { IntelMemoryStore } from './memory-store.js'
import { IntelTraceStore } from './trace-store.js'

type FeedbackRow = {
  id: string
  query: string
  host_agent: string
  intent: string | null
  used_tools_json: string
  recall_count: number | null
  quality_score: number
  gaps_json: string
  suggestions_json: string
  applied_actions_json: string
  status: IntelFeedbackStatus
  created_at: string
  updated_at: string
}

function parseJsonStrArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
  } catch {
    return []
  }
}

function toFeedbackEntry(row: FeedbackRow): IntelFeedbackEntry {
  return {
    id: row.id,
    query: row.query,
    hostAgent: row.host_agent,
    intent: row.intent,
    usedTools: parseJsonStrArray(row.used_tools_json),
    recallCount: row.recall_count,
    qualityScore: row.quality_score,
    gaps: parseJsonStrArray(row.gaps_json),
    suggestions: parseJsonStrArray(row.suggestions_json),
    appliedActions: parseJsonStrArray(row.applied_actions_json),
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

/** 情报系统自我迭代遥测与诊断服务：聚合健康指标、检索召回质量及外接 Agent 的改进建议。 */
export class IntelFeedbackService {
  readonly memoryStore: IntelMemoryStore
  readonly traceStore: IntelTraceStore

  constructor(
    private readonly db: Db,
    private readonly xBloggers: XBloggerService,
    private readonly xSearchApi: XSearchApiConfigService,
    private readonly xAccounts: XAccountService
  ) {
    this.memoryStore = new IntelMemoryStore(this.db)
    this.traceStore = new IntelTraceStore(this.db)
  }

  getDb(): Db {
    return this.db
  }

  create(input: CreateIntelFeedbackInput): IntelFeedbackEntry {
    const id = randomUUID()
    const now = new Date().toISOString()
    const hostAgent = input.hostAgent?.trim() || 'external'
    const intent = input.intent?.trim() || null
    const usedTools = input.usedTools ?? []
    const recallCount = input.recallCount ?? null
    const gaps = input.gaps ?? []
    const suggestions = input.suggestions ?? []
    const appliedActions = input.appliedActions ?? []

    this.db
      .prepare(
        `INSERT INTO intel_feedback (
           id, query, host_agent, intent, used_tools_json, recall_count,
           quality_score, gaps_json, suggestions_json, applied_actions_json,
           status, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`
      )
      .run(
        id,
        input.query.trim(),
        hostAgent,
        intent,
        JSON.stringify(usedTools),
        recallCount,
        input.qualityScore,
        JSON.stringify(gaps),
        JSON.stringify(suggestions),
        JSON.stringify(appliedActions),
        now,
        now
      )

    const row = this.db
      .prepare('SELECT * FROM intel_feedback WHERE id = ?')
      .get(id) as FeedbackRow
    return toFeedbackEntry(row)
  }

  list(options?: { status?: IntelFeedbackStatus; limit?: number }): IntelFeedbackEntry[] {
    const safeLimit = Math.min(100, Math.max(1, options?.limit ?? 20))
    const rows = options?.status
      ? (this.db
          .prepare(
            'SELECT * FROM intel_feedback WHERE status = ? ORDER BY created_at DESC LIMIT ?'
          )
          .all(options.status, safeLimit) as FeedbackRow[])
      : (this.db
          .prepare('SELECT * FROM intel_feedback ORDER BY created_at DESC LIMIT ?')
          .all(safeLimit) as FeedbackRow[])
    return rows.map(toFeedbackEntry)
  }

  update(id: string, patch: UpdateIntelFeedbackInput): IntelFeedbackEntry | null {
    const existing = this.db
      .prepare('SELECT * FROM intel_feedback WHERE id = ?')
      .get(id) as FeedbackRow | undefined
    if (!existing) return null

    const nextStatus = patch.status ?? existing.status
    const nextActions = patch.appliedActions ?? parseJsonStrArray(existing.applied_actions_json)
    const now = new Date().toISOString()

    this.db
      .prepare(
        `UPDATE intel_feedback
         SET status = ?, applied_actions_json = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(nextStatus, JSON.stringify(nextActions), now, id)

    const updated = this.db
      .prepare('SELECT * FROM intel_feedback WHERE id = ?')
      .get(id) as FeedbackRow
    return toFeedbackEntry(updated)
  }

  syncTweetMetrics(
    tweetId: string,
    metrics: { likes?: number; retweets?: number; comments?: number }
  ): number {
    if (
      metrics.likes === undefined &&
      metrics.retweets === undefined &&
      metrics.comments === undefined
    ) {
      return 0
    }
    const now = new Date().toISOString()
    const rows = this.db
      .prepare('SELECT id, metrics_json FROM x_blogger_posts WHERE tweet_id = ?')
      .all(tweetId) as Array<{ id: string; metrics_json: string }>
    if (rows.length === 0) return 0

    const stmt = this.db.prepare(
      'UPDATE x_blogger_posts SET metrics_json = ?, fetched_at = ? WHERE id = ?'
    )
    let updated = 0
    for (const row of rows) {
      let existing: Record<string, unknown> = {}
      try {
        existing = JSON.parse(row.metrics_json) as Record<string, unknown>
      } catch {
        existing = {}
      }
      const next = {
        ...existing,
        ...(metrics.likes !== undefined ? { likes: metrics.likes } : {}),
        ...(metrics.retweets !== undefined ? { retweets: metrics.retweets } : {}),
        ...(metrics.comments !== undefined ? { replies: metrics.comments } : {})
      }
      stmt.run(JSON.stringify(next), now, row.id)
      updated += 1
    }
    return updated
  }

  getDiagnostics(): IntelDiagnosticsSnapshot {
    const bloggers = this.xBloggers.listBloggers().items
    const staleCutoffMs = Date.now() - 24 * 3_600_000

    let enabled = 0
    let fetched = 0
    let staleOver24h = 0
    const failedHandles: string[] = []
    const emptyHandles: string[] = []

    for (const b of bloggers) {
      if (b.enabled) enabled += 1
      if (b.lastFetchedAt) fetched += 1
      if (b.enabled && (!b.lastFetchedAt || Date.parse(b.lastFetchedAt) < staleCutoffMs)) {
        staleOver24h += 1
      }
      // 仅把真正抓取报错（lastStatus === 'failed'）计入失败；窗口内无新推（empty）单独归入 quiet/empty 统计
      if (b.lastStatus === 'failed') {
        failedHandles.push(`@${b.handle}`)
      } else if (b.lastStatus === 'empty') {
        emptyHandles.push(`@${b.handle}`)
      }
    }

    const totalPostsRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM x_blogger_posts')
      .get() as { cnt: number }
    const xSearchPub = this.xSearchApi.getPublic()
    const acctSummary = this.xAccounts.getOverview().summary

    const recentRows = this.db
      .prepare(
        `SELECT id, query, scope, report_json, created_at
         FROM keyword_searches
         ORDER BY created_at DESC
         LIMIT 10`
      )
      .all() as Array<{
      id: string
      query: string
      scope: string
      report_json: string
      created_at: string
    }>

    const recentSearches = recentRows.map((row) => {
      let timeRange = '30d'
      let totalItems = 0
      let xCount = 0
      const failedChannels: string[] = []
      try {
        const parsed = JSON.parse(row.report_json) as {
          timeRange?: string
          items?: Array<{ channel?: string }>
          channelStats?: KeywordSearchChannelStat[]
        }
        if (parsed.timeRange) timeRange = parsed.timeRange
        const items = Array.isArray(parsed.items) ? parsed.items : []
        totalItems = items.length
        xCount = items.filter((i) => i.channel === 'x').length
        for (const stat of parsed.channelStats ?? []) {
          if (stat.status === 'failed') {
            failedChannels.push(stat.channel)
          }
        }
      } catch {
        // 忽略损坏的历史 JSON
      }
      return {
        id: row.id,
        query: row.query,
        scope: row.scope,
        timeRange,
        createdAt: row.created_at,
        totalItems,
        xCount,
        failedChannels
      }
    })

    const feedbackCounts = this.db
      .prepare(
        `SELECT
           SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS openCnt,
           SUM(CASE WHEN status = 'applied' THEN 1 ELSE 0 END) AS appliedCnt
         FROM intel_feedback`
      )
      .get() as { openCnt: number | null; appliedCnt: number | null }

    const bookmarksRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM bookmarks')
      .get() as { cnt: number }
    const globalHotRow = this.db
      .prepare("SELECT COUNT(*) AS cnt FROM global_hot_items WHERE triage_status = 'kept'")
      .get() as { cnt: number }
    const sourcesRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM sources WHERE enabled = 1')
      .get() as { cnt: number }

    return {
      generatedAt: new Date().toISOString(),
      xBloggers: {
        total: bloggers.length,
        enabled,
        fetched,
        staleOver24h,
        failedCount: failedHandles.length,
        failedHandles: failedHandles.slice(0, 15),
        emptyCount: emptyHandles.length,
        emptyHandles: emptyHandles.slice(0, 15),
        totalStoredPosts: totalPostsRow.cnt
      },
      xSearchConfig: {
        mode: xSearchPub.mode,
        indexProvider: xSearchPub.indexProvider,
        hasIndexApiKey: xSearchPub.hasIndexApiKey,
        allowLocalCookieFallback: xSearchPub.allowLocalCookieFallback
      },
      // 严禁输出任何个人 X 账号 handle、邮箱或 Cookie 凭据，仅提供匿名统计数字
      xAccountsSummary: {
        total: acctSummary.total,
        ready: acctSummary.ready,
        suspended: acctSummary.suspended,
        expired: acctSummary.expired,
        cooldown: acctSummary.cooldown
      },
      recentSearches,
      feedbackSummary: {
        openCount: feedbackCounts.openCnt ?? 0,
        appliedCount: feedbackCounts.appliedCnt ?? 0,
        recentOpen: this.list({ status: 'open', limit: 5 })
      },
      counts: {
        bookmarks: bookmarksRow.cnt,
        globalHot: globalHotRow.cnt,
        sources: sourcesRow.cnt,
        intelMemory: this.memoryStore.count(),
        traceEdges: this.traceStore.count()
      }
    }
  }
}
