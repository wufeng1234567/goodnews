import { randomUUID } from 'node:crypto'
import type { XAccountView } from '@goodnews/contracts'
import type { Db } from '../../infra/db/connection.js'
import { getProxyStatus, type ProxyStatus } from '../../infra/net/proxy.js'
import type { LoginView, PlatformLoginService } from '../credentials/login-service.js'
import type { PlatformCredentialService } from '../credentials/platform-credentials.js'
import type { XAccountService } from '../credentials/x-accounts.js'
import type { XAccountScheduler } from '../credentials/x-scheduler.js'
import type { LlmClient } from '../llm/client.js'
import { fetchPublicGlobalSource, GLOBAL_SEED_SOURCES } from './global-feeds.js'
import type { CachedBriefEntry } from './triage/layer3-flash.js'
import { runTriagePipeline } from './triage/pipeline.js'
import type {
  GlobalHotPreviewItem,
  GlobalHotRefreshResult,
  GlobalHotSource,
  GlobalHotStreamEvent,
  HotCategory,
  HotMetrics,
  RawGlobalCandidate,
  ScoreBreakdown,
  TriagedHotItem,
  TriageMethod,
  TriageStatus,
  XCaptureStatus
} from './triage/types.js'
import { captureXHot } from './x-capture.js'

const BRIEF_CACHE_HOURS = 12

type SourceRow = {
  id: string
  name: string
  platform: string
  kind: GlobalHotSource['kind']
  category_hint: HotCategory
  url: string
  enabled: number
  requires_x_auth: number
  last_run_at: string | null
  last_status: string | null
  last_error: string | null
}

type ItemRow = {
  id: string
  source_id: string
  platform: RawGlobalCandidate['platform']
  source_name: string
  category: HotCategory
  title: string
  title_key: string
  summary: string
  zh_brief: string | null
  url: string
  url_hash: string
  content_hash: string
  author: string | null
  published_at: string | null
  fetched_at: string
  metrics_json: string
  score: number
  score_breakdown_json: string
  matched_tags_json: string
  triage_status: TriageStatus
  triage_method: TriageMethod
  drop_reason: string | null
  also_reported_by_json: string
}

export type GlobalHotListQuery = {
  category?: 'all' | HotCategory
  platform?: string
  status?: 'kept' | 'dropped' | 'all'
  q?: string
  sort?: 'score' | 'latest' | 'heat'
  limit?: number
}

export type GlobalHotRefreshOptions = {
  category?: 'all' | HotCategory
  sourceIds?: string[]
  includeX?: boolean
  useLlm?: boolean
  limit?: number
  signal?: AbortSignal
}

export type XAuthStatusSummary = {
  loggedIn: boolean
  status: 'ready' | 'auth_required' | 'login_in_progress'
  cookieMasked: string | null
  updatedAt: string | null
  hasAutoAuth: boolean
  autoEmailMasked: string | null
  hasAutoPin: boolean
  activeLogin: LoginView | null
  accounts?: XAccountView[]
  readyCount?: number
  primaryHandle?: string | null
  primaryLabel?: string | null
}

function parseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function toSource(row: SourceRow): GlobalHotSource {
  return {
    id: row.id,
    name: row.name,
    platform: row.platform,
    kind: row.kind,
    categoryHint: row.category_hint,
    url: row.url,
    enabled: row.enabled === 1,
    requiresXAuth: row.requires_x_auth === 1,
    lastRunAt: row.last_run_at,
    lastStatus: row.last_status,
    lastError: row.last_error
  }
}

function toItem(row: ItemRow): TriagedHotItem {
  const defaultBreakdown: ScoreBreakdown = {
    domainScore: 0,
    heatScore: 0,
    freshnessScore: 0,
    sourceBonus: 0,
    penalty: 0
  }
  return {
    id: row.id,
    sourceId: row.source_id,
    platform: row.platform,
    sourceName: row.source_name,
    categoryHint: row.category,
    category: row.category,
    title: row.title,
    titleKey: row.title_key,
    summary: row.summary,
    zhBrief: row.zh_brief,
    url: row.url,
    urlHash: row.url_hash,
    contentHash: row.content_hash,
    author: row.author,
    publishedAt: row.published_at,
    fetchedAt: row.fetched_at,
    metrics: parseJson<HotMetrics>(row.metrics_json, {}),
    score: row.score,
    scoreBreakdown: parseJson<ScoreBreakdown>(row.score_breakdown_json, defaultBreakdown),
    matchedTags: parseJson<string[]>(row.matched_tags_json, []),
    triageStatus: row.triage_status,
    triageMethod: row.triage_method,
    dropReason: row.drop_reason,
    alsoReportedBy: parseJson<string[]>(row.also_reported_by_json, [])
  }
}

function heatValue(metrics: HotMetrics): number {
  return (
    (metrics.likes ?? 0) + (metrics.retweets ?? 0) * 2 + (metrics.points ?? 0) +
    (metrics.upvotes ?? 0) * 2 + (metrics.todayStars ?? 0) * 3 +
    Math.round((metrics.stars ?? 0) / 100) + (metrics.comments ?? metrics.replies ?? 0)
  )
}

/** 对综合热榜分叠加实时时间衰减，避免数周/数月前的陈旧高赞帖长期霸占前排。 */
export function decayGlobalHotScore(item: Pick<TriagedHotItem, 'score' | 'publishedAt' | 'fetchedAt'>, nowMs = Date.now()): number {
  const ts = Date.parse(item.publishedAt ?? item.fetchedAt ?? '')
  if (!Number.isFinite(ts)) return item.score
  const ageDays = Math.max(0, (nowMs - ts) / 86_400_000)
  if (ageDays <= 3) return item.score
  if (ageDays <= 7) return item.score - 6
  if (ageDays <= 14) return item.score - 16
  if (ageDays <= 30) return item.score - 28
  return item.score - 45
}

export class GlobalHotService {
  constructor(
    private readonly db: Db,
    private readonly credentials: PlatformCredentialService,
    private readonly dataDir: string,
    private readonly loginService?: PlatformLoginService,
    private readonly llm?: LlmClient,
    private readonly xAccounts?: XAccountService,
    private readonly xScheduler?: XAccountScheduler
  ) {
    this.seed()
  }

  private seed(): void {
    const now = new Date().toISOString()
    const insert = this.db.prepare(
      `INSERT OR IGNORE INTO global_hot_sources
         (id, name, platform, kind, category_hint, url, enabled, requires_x_auth, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    for (const source of GLOBAL_SEED_SOURCES) {
      insert.run(
        source.id,
        source.name,
        source.platform,
        source.kind,
        source.categoryHint,
        source.url,
        source.enabled ? 1 : 0,
        source.requiresXAuth ? 1 : 0,
        now
      )
    }
  }

  listSources(): GlobalHotSource[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM global_hot_sources
         ORDER BY requires_x_auth DESC, category_hint ASC, name ASC`
      )
      .all() as SourceRow[]
    return rows.map(toSource)
  }

  setSourceEnabled(id: string, enabled: boolean): GlobalHotSource | null {
    const now = new Date().toISOString()
    const result = this.db
      .prepare('UPDATE global_hot_sources SET enabled = ?, updated_at = ? WHERE id = ?')
      .run(enabled ? 1 : 0, now, id)
    if (result.changes === 0) return null
    const row = this.db
      .prepare('SELECT * FROM global_hot_sources WHERE id = ?')
      .get(id) as SourceRow | undefined
    return row ? toSource(row) : null
  }

  getProxyStatus(): ProxyStatus {
    return getProxyStatus()
  }

  getXAuthStatus(): XAuthStatusSummary {
    const activeLogin = this.loginService?.getActiveTask('x') ?? null
    if (this.xAccounts) {
      const accounts = this.xAccounts.list((id) => Boolean(this.xScheduler?.isAccountBusy(id)))
      const primary =
        accounts.find((a) => a.isDefault) ??
        accounts.find((a) => a.hasCookie) ??
        accounts[0] ??
        null
      const readyAccounts = accounts.filter(
        (a) => a.enabled && a.hasCookie && a.healthStatus !== 'expired'
      )
      const anyCookie = accounts.some((a) => a.hasCookie)
      return {
        loggedIn: anyCookie,
        status: activeLogin ? 'login_in_progress' : anyCookie ? 'ready' : 'auth_required',
        cookieMasked: primary?.cookieMasked ?? null,
        updatedAt: primary?.updatedAt ?? null,
        hasAutoAuth: Boolean(primary?.hasAutoAuth),
        autoEmailMasked: primary?.autoEmailMasked ?? null,
        hasAutoPin: Boolean(primary?.hasAutoPin),
        activeLogin,
        accounts,
        readyCount: readyAccounts.length,
        primaryHandle: primary?.handle ?? null,
        primaryLabel: primary?.label ?? null
      }
    }

    const cred = this.credentials.get('x')
    return {
      loggedIn: cred.hasCookie,
      status: activeLogin ? 'login_in_progress' : cred.hasCookie ? 'ready' : 'auth_required',
      cookieMasked: cred.cookieMasked,
      updatedAt: cred.updatedAt,
      hasAutoAuth: Boolean(cred.hasAutoAuth),
      autoEmailMasked: cred.autoEmailMasked ?? null,
      hasAutoPin: Boolean(cred.hasAutoPin),
      activeLogin
    }
  }

  /** 判断当前库内数据是否为空或超过给定有效期，供对话工具自动触发增量刷新。 */
  isStale(maxAgeMs: number): boolean {
    const row = this.db
      .prepare("SELECT MAX(fetched_at) AS latest FROM global_hot_items WHERE triage_status = 'kept'")
      .get() as { latest: string | null } | undefined
    if (!row?.latest) return true
    const parsed = Date.parse(row.latest)
    return !Number.isFinite(parsed) || Date.now() - parsed > maxAgeMs
  }

  listItems(query: GlobalHotListQuery = {}): {
    items: TriagedHotItem[]
    totalKept: number
    totalDropped: number
  } {
    const clauses: string[] = []
    const params: Array<string | number> = []

    if (query.category && query.category !== 'all') {
      clauses.push('category = ?')
      params.push(query.category)
    }
    if (query.platform?.trim()) {
      clauses.push('platform = ?')
      params.push(query.platform.trim())
    }
    const terms = (query.q ?? '').trim().split(/\s+/).filter(Boolean)
    for (const term of terms) {
      clauses.push('(title LIKE ? OR zh_brief LIKE ? OR summary LIKE ? OR source_name LIKE ? OR author LIKE ?)')
      const like = `%${term}%`
      params.push(like, like, like, like, like)
    }

    const baseWhere = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
    const statusFilter = query.status ?? 'kept'
    const statusClause = statusFilter === 'all' ? '' : `${clauses.length > 0 ? 'AND' : 'WHERE'} triage_status = ?`
    const queryParams = statusFilter === 'all' ? [...params] : [...params, statusFilter]

    const countRows = this.db
      .prepare(`SELECT triage_status, COUNT(*) AS cnt FROM global_hot_items ${baseWhere} GROUP BY triage_status`)
      .all(...params) as Array<{ triage_status: TriageStatus; cnt: number }>

    let totalKept = 0
    let totalDropped = 0
    for (const row of countRows) {
      if (row.triage_status === 'kept') totalKept = row.cnt
      else if (row.triage_status === 'dropped') totalDropped = row.cnt
    }

    const limit = Math.min(Math.max(query.limit ?? 80, 1), 200)
    const sort = query.sort ?? 'score'
    const orderBy =
      sort === 'latest'
        ? 'ORDER BY COALESCE(published_at, fetched_at) DESC, score DESC'
        : 'ORDER BY score DESC, COALESCE(published_at, fetched_at) DESC'

    const fetchLimit = sort === 'heat' || sort === 'score' ? Math.max(limit * 3, 200) : limit
    const rows = this.db
      .prepare(
        `SELECT * FROM global_hot_items ${baseWhere} ${statusClause} ${orderBy} LIMIT ?`
      )
      .all(...queryParams, fetchLimit) as ItemRow[]

    const items = rows.map(toItem)
    if (sort === 'heat') {
      items.sort((a, b) => heatValue(b.metrics) - heatValue(a.metrics) || b.score - a.score)
      return { items: items.slice(0, limit), totalKept, totalDropped }
    }
    if (sort === 'score') {
      const nowMs = Date.now()
      items.sort((a, b) => {
        const diff = decayGlobalHotScore(b, nowMs) - decayGlobalHotScore(a, nowMs)
        if (diff !== 0) return diff
        return (
          (Date.parse(b.publishedAt ?? b.fetchedAt ?? '') || 0) -
          (Date.parse(a.publishedAt ?? a.fetchedAt ?? '') || 0)
        )
      })
      return { items: items.slice(0, limit), totalKept, totalDropped }
    }

    return { items, totalKept, totalDropped }
  }

  private markSourceRun(id: string, status: string, error: string | null): void {
    const now = new Date().toISOString()
    this.db
      .prepare(
        'UPDATE global_hot_sources SET last_run_at = ?, last_status = ?, last_error = ?, updated_at = ? WHERE id = ?'
      )
      .run(now, status, error ? error.slice(0, 300) : null, now, id)
  }

  private loadRecentBriefs(): Map<string, CachedBriefEntry> {
    const cutoff = new Date(Date.now() - BRIEF_CACHE_HOURS * 3_600_000).toISOString()
    const rows = this.db
      .prepare(
        `SELECT content_hash, zh_brief, category, triage_method
         FROM global_hot_items
         WHERE triage_method = 'flash_llm' AND zh_brief IS NOT NULL AND fetched_at >= ?`
      )
      .all(cutoff) as Array<{
      content_hash: string
      zh_brief: string | null
      category: HotCategory
      triage_method: TriageMethod
    }>
    const map = new Map<string, CachedBriefEntry>()
    for (const row of rows) {
      map.set(row.content_hash, {
        zhBrief: row.zh_brief,
        category: row.category,
        triageMethod: row.triage_method
      })
    }
    return map
  }

  private saveTriagedItems(items: TriagedHotItem[]): void {
    if (items.length === 0) return

    const upsert = this.db.prepare(
      `INSERT INTO global_hot_items
         (id, source_id, platform, source_name, category, title, title_key, summary, zh_brief,
          url, url_hash, content_hash, author, published_at, fetched_at, metrics_json,
          score, score_breakdown_json, matched_tags_json, triage_status, triage_method,
          drop_reason, also_reported_by_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(url_hash) DO UPDATE SET
         source_id = excluded.source_id,
         source_name = excluded.source_name,
         category = excluded.category,
         title = excluded.title,
         title_key = excluded.title_key,
         summary = excluded.summary,
         zh_brief = CASE
           WHEN global_hot_items.content_hash = excluded.content_hash
             AND excluded.zh_brief IS NULL
             AND global_hot_items.zh_brief IS NOT NULL
           THEN global_hot_items.zh_brief
           ELSE excluded.zh_brief
         END,
         author = COALESCE(excluded.author, global_hot_items.author),
         published_at = COALESCE(excluded.published_at, global_hot_items.published_at),
         fetched_at = excluded.fetched_at,
         metrics_json = excluded.metrics_json,
         score = excluded.score,
         score_breakdown_json = excluded.score_breakdown_json,
         matched_tags_json = excluded.matched_tags_json,
         triage_status = excluded.triage_status,
         triage_method = excluded.triage_method,
         drop_reason = excluded.drop_reason,
         also_reported_by_json = excluded.also_reported_by_json,
         content_hash = excluded.content_hash`
    )

    const write = this.db.transaction((rows: TriagedHotItem[]) => {
      for (const item of rows) {
        upsert.run(
          item.id ?? randomUUID(),
          item.sourceId,
          item.platform,
          item.sourceName,
          item.category,
          item.title,
          item.titleKey,
          item.summary,
          item.zhBrief,
          item.url,
          item.urlHash,
          item.contentHash,
          item.author,
          item.publishedAt,
          item.fetchedAt,
          JSON.stringify(item.metrics),
          item.score,
          JSON.stringify(item.scoreBreakdown),
          JSON.stringify(item.matchedTags),
          item.triageStatus,
          item.triageMethod,
          item.dropReason,
          JSON.stringify(item.alsoReportedBy)
        )
      }
    })
    write(items)
  }

  private toPreviewItems(rows: RawGlobalCandidate[]): GlobalHotPreviewItem[] {
    return rows.slice(0, 6).map((row) => ({
      sourceId: row.sourceId,
      sourceName: row.sourceName,
      platform: row.platform,
      categoryHint: row.categoryHint,
      title: row.title,
      url: row.url,
      publishedAt: row.publishedAt
    }))
  }

  async refresh(
    options: GlobalHotRefreshOptions = {},
    onEvent?: (event: GlobalHotStreamEvent) => void
  ): Promise<GlobalHotRefreshResult> {
    const allSources = this.listSources().filter((s) => s.enabled)
    const selectedSet = options.sourceIds?.length ? new Set(options.sourceIds) : null
    const targetSources = selectedSet
      ? allSources.filter((s) => selectedSet.has(s.id))
      : allSources

    const publicSources = targetSources.filter((s) => !s.requiresXAuth)
    const xSources = options.includeX === false ? [] : targetSources.filter((s) => s.requiresXAuth)
    const warnings: string[] = []
    const allCandidates: RawGlobalCandidate[] = []

    const proxy = this.getProxyStatus()
    const xAuth = this.getXAuthStatus()
    onEvent?.({
      type: 'stage',
      stage: 'prepare',
      label: '准备抓取外网热点',
      detail: `${proxy.enabled ? `代理 ${proxy.serverMasked ?? '已启用'}` : '直连模式'} · ${xAuth.loggedIn ? 'X 已登录' : 'X 未登录'}`
    })

    const activeCount = publicSources.length + xSources.length
    onEvent?.({
      type: 'stage',
      stage: 'fetch',
      label: `正在并行采集 ${activeCount} 个信源`,
      detail: xSources.length > 0 && xAuth.loggedIn ? 'X 频道将在后台无头静默抓取' : undefined
    })

    const publicPromise = Promise.allSettled(
      publicSources.map(async (source) => {
        onEvent?.({
          type: 'source_start',
          sourceId: source.id,
          sourceName: source.name,
          platform: source.platform
        })
        try {
          const rows = await fetchPublicGlobalSource(source, options.signal)
          onEvent?.({
            type: 'source_done',
            sourceId: source.id,
            sourceName: source.name,
            platform: source.platform,
            status: 'ok',
            count: rows.length,
            previewItems: this.toPreviewItems(rows)
          })
          return { source, rows }
        } catch (error) {
          const msg = error instanceof Error ? error.message : '抓取失败'
          onEvent?.({
            type: 'source_done',
            sourceId: source.id,
            sourceName: source.name,
            platform: source.platform,
            status: 'failed',
            count: 0,
            error: msg,
            previewItems: []
          })
          throw error
        }
      })
    )

    const xPromise =
      xSources.length > 0
        ? captureXHot({
            dataDir: this.dataDir,
            credentials: this.credentials,
            ...(this.loginService ? { loginService: this.loginService } : {}),
            ...(this.xAccounts ? { xAccounts: this.xAccounts } : {}),
            ...(this.xScheduler ? { xScheduler: this.xScheduler } : {}),
            sources: xSources,
            ...(options.signal ? { signal: options.signal } : {}),
            ...(onEvent
              ? {
                  onProgress: (ev) => {
                    if (ev.type === 'source_start') {
                      onEvent({
                        type: 'source_start',
                        sourceId: ev.source.id,
                        sourceName: ev.source.name,
                        platform: ev.source.platform
                      })
                    } else {
                      onEvent({
                        type: 'source_done',
                        sourceId: ev.source.id,
                        sourceName: ev.source.name,
                        platform: ev.source.platform,
                        status: ev.outcome.status,
                        count: ev.outcome.count,
                        ...(ev.outcome.error ? { error: ev.outcome.error } : {}),
                        previewItems: ev.previewItems
                      })
                    }
                  }
                }
              : {})
          })
        : Promise.resolve({
            xStatus: 'skipped' as XCaptureStatus,
            candidates: [],
            sourceOutcomes: [],
            warnings: []
          })

    const [publicSettled, xResult] = await Promise.all([publicPromise, xPromise])

    publicSettled.forEach((settled, idx) => {
      const source = publicSources[idx]!
      if (settled.status === 'fulfilled') {
        allCandidates.push(...settled.value.rows)
        this.markSourceRun(source.id, 'ok', null)
      } else {
        const msg = settled.reason instanceof Error ? settled.reason.message : '抓取失败'
        this.markSourceRun(source.id, 'failed', msg)
        warnings.push(`${source.name}：${msg}`)
      }
    })

    for (const outcome of xResult.sourceOutcomes) {
      this.markSourceRun(outcome.sourceId, outcome.status, outcome.error)
    }
    allCandidates.push(...xResult.candidates)
    warnings.push(...xResult.warnings)

    const filterCat = options.category && options.category !== 'all' ? options.category : null
    const limit = Math.min(Math.max(options.limit ?? 80, 1), 200)

    onEvent?.({
      type: 'stage',
      stage: 'triage',
      label: `正在清洗去重并按领域打分（共 ${allCandidates.length} 条）`
    })

    const existingBriefs = this.loadRecentBriefs()
    const pipeline = await runTriagePipeline(allCandidates, {
      ...(this.llm ? { llm: this.llm } : {}),
      existingBriefs,
      useLlm: options.useLlm ?? true,
      ...(options.signal ? { signal: options.signal } : {}),
      ...(onEvent
        ? {
            onRuleTriageDone: ({ items: ruleItems, droppedCount }) => {
              const keptItems = ruleItems.filter((item) => item.triageStatus === 'kept')
              const visible = (
                filterCat ? keptItems.filter((item) => item.category === filterCat) : keptItems
              ).slice(0, limit)
              onEvent({
                type: 'triage_done',
                fetched: allCandidates.length,
                kept: keptItems.length,
                dropped: droppedCount,
                items: visible
              })
            },
            onFlashBatchStart: ({ batchIndex, batchTotal }) => {
              onEvent({
                type: 'stage',
                stage: 'flash',
                label: `正在生成中文速览（第 ${batchIndex + 1}/${batchTotal} 批）`
              })
            },
            onFlashBatchDone: ({ batchIndex, batchTotal, updated }) => {
              onEvent({
                type: 'flash_batch',
                batchIndex,
                batchTotal,
                updatedItems: updated
              })
            }
          }
        : {})
    })

    if (!options.signal?.aborted) {
      this.saveTriagedItems(pipeline.items)
    }

    const visibleKept = (
      filterCat ? pipeline.kept.filter((item) => item.category === filterCat) : pipeline.kept
    ).slice(0, limit)

    const result: GlobalHotRefreshResult = {
      items: visibleKept,
      stats: {
        fetched: allCandidates.length,
        kept: pipeline.kept.length,
        dropped: pipeline.dropped.length,
        flashUsed: pipeline.flashUsed,
        xStatus: xResult.xStatus
      },
      warnings: [...new Set(warnings)]
    }

    onEvent?.({
      type: 'stage',
      stage: 'done',
      label: `完成：入选 ${result.stats.kept} 条，过滤 ${result.stats.dropped} 条`
    })
    onEvent?.({ type: 'done', result })

    return result
  }
}
