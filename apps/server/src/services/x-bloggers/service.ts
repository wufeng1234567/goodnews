import type {
  XBloggerCaptureResult,
  XBloggerDigestHistoryEntry,
  XBloggerDigestPreset,
  XBloggerDigestView,
  XBloggerFeedMode,
  XBloggerPostView,
  XBloggerStreamEvent,
  XBloggerTimeRange,
  XBloggerView,
  XFollowingCandidate
} from '@goodnews/contracts'
import type { Db } from '../../infra/db/connection.js'
import type { XAccountService } from '../credentials/x-accounts.js'
import type { XAccountScheduler } from '../credentials/x-scheduler.js'
import type { ParsedXBloggerTweet } from '../hot/x-parser.js'
import type { LlmClient } from '../llm/client.js'
import type { XSearchApiConfigService } from '../x-public/search-api-config.js'
import {
  captureTrackedXBloggers,
  captureXFollowingTimeline,
  syncXAccountFollowing
} from './capture.js'
import { captureTrackedBloggersPublic } from './capture-public.js'
import {
  CURATED_X_BLOGGERS,
  seedCuratedBloggersOnce,
  type CuratedXBloggerPreset
} from './presets.js'
import { parseBloggerInput, XBloggerStore, type ParsedBloggerInputEntry } from './store.js'
import { summarizeBloggerPosts } from './summarizer.js'

export { parseBloggerInput, type ParsedBloggerInputEntry }

/** X 重点关注博主与个人关注流调度服务。 */
export class XBloggerService {
  private readonly store: XBloggerStore

  constructor(
    private readonly db: Db,
    private readonly xAccounts: XAccountService,
    private readonly xScheduler: XAccountScheduler,
    private readonly dataDir: string,
    private readonly llm?: LlmClient,
    private readonly xSearchApi?: XSearchApiConfigService
  ) {
    this.store = new XBloggerStore(db)
    this.store.seedDefaultIfNeeded()
  }

  seedDefaultIfNeeded(): void {
    this.store.seedDefaultIfNeeded()
  }

  seedCuratedPackIfNeeded(): number {
    return seedCuratedBloggersOnce(this.db)
  }

  listCuratedPresets(): Array<CuratedXBloggerPreset & { alreadyTracked: boolean }> {
    const tracked = this.store.listTrackedLowerSet()
    return CURATED_X_BLOGGERS.map((p) => ({
      ...p,
      alreadyTracked: tracked.has(p.handle.toLowerCase())
    }))
  }

  importCuratedPresets(handles?: string[]): { added: XBloggerView[]; skipped: number } {
    const filter =
      handles && handles.length > 0
        ? new Set(handles.map((h) => h.trim().replace(/^@+/, '').toLowerCase()).filter(Boolean))
        : null
    const selected = filter
      ? CURATED_X_BLOGGERS.filter((p) => filter.has(p.handle.toLowerCase()))
      : CURATED_X_BLOGGERS

    const byGroup = new Map<string, CuratedXBloggerPreset[]>()
    for (const p of selected) {
      const list = byGroup.get(p.groupName) ?? []
      list.push(p)
      byGroup.set(p.groupName, list)
    }

    const added: XBloggerView[] = []
    let skipped = 0
    for (const [groupName, items] of byGroup) {
      const res = this.store.addBloggers({
        groupName,
        items: items.map((p) => ({
          handle: p.handle,
          displayName: p.displayName,
          bio: p.bio
        }))
      })
      added.push(...res.added)
      skipped += res.skipped
    }
    return { added, skipped }
  }

  listBloggers(params?: { groupName?: string; enabledOnly?: boolean }): {
    items: XBloggerView[]
    groups: string[]
  } {
    return this.store.listBloggers(params)
  }

  addBloggers(input: {
    rawText?: string
    items?: Array<{
      handle: string
      displayName?: string | null
      xUserId?: string | null
      bio?: string | null
      followersCount?: number | null
      avatarUrl?: string | null
      sourceAccountId?: string | null
    }>
    groupName?: string
  }): { added: XBloggerView[]; skipped: number } {
    return this.store.addBloggers(input)
  }

  updateBlogger(
    id: string,
    patch: { displayName?: string; groupName?: string; enabled?: boolean; pinned?: boolean }
  ): XBloggerView {
    return this.store.updateBlogger(id, patch)
  }

  removeBlogger(id: string): boolean {
    return this.store.removeBlogger(id)
  }

  /** 从指定登录 X 账号一键拉取关注名单，标出哪些已在重点追踪清单中。 */
  async syncFollowing(
    accountId?: string,
    signal?: AbortSignal
  ): Promise<{
    accountId: string
    accountHandle: string | null
    users: XFollowingCandidate[]
    warnings: string[]
  }> {
    const res = await syncXAccountFollowing({
      dataDir: this.dataDir,
      ...(accountId ? { accountId } : {}),
      xAccounts: this.xAccounts,
      xScheduler: this.xScheduler,
      ...(signal ? { signal } : {})
    })
    const trackedSet = this.store.listTrackedLowerSet()

    return {
      accountId: res.accountId,
      accountHandle: res.accountHandle,
      users: res.users.map((u) => ({
        ...u,
        alreadyTracked: trackedSet.has(u.handle.toLowerCase())
      })),
      warnings: res.warnings
    }
  }

  listPosts(params?: {
    mode?: XBloggerFeedMode
    timeRange?: XBloggerTimeRange
    handle?: string
    groupName?: string
    accountId?: string
    postType?: 'all' | 'original_quote' | 'retweet' | 'reply'
    q?: string
    limit?: number
  }): XBloggerPostView[] {
    return this.store.listPosts(params)
  }

  async capture(
    options: {
      mode?: XBloggerFeedMode
      timeRange?: XBloggerTimeRange
      accountId?: string
      groupName?: string
      handles?: string[]
      includeRetweets?: boolean
      includeReplies?: boolean
      digestPreset?: XBloggerDigestPreset
      customPrompt?: string
      useLlm?: boolean
      signal?: AbortSignal
    },
    onEvent?: (event: XBloggerStreamEvent) => void
  ): Promise<XBloggerCaptureResult> {
    const mode: XBloggerFeedMode = options.mode ?? 'tracked'
    const timeRange: XBloggerTimeRange = options.timeRange ?? '7d'
    const includeRetweets = Boolean(options.includeRetweets)
    const includeReplies = Boolean(options.includeReplies)
    const customPrompt = options.customPrompt?.trim() || undefined
    const useLlm = options.useLlm ?? true
    const signal = options.signal

    onEvent?.({
      type: 'stage',
      stage: 'prepare',
      label: mode === 'following' ? '准备抓取个人关注流' : '准备调度重点博主抓取',
      detail: `时间窗口：${timeRange}`
    })

    let tweets: ParsedXBloggerTweet[] = []
    let usedAccounts: string[] = []
    let warnings: string[] = []
    let boundAccountId: string | null = null

    if (mode === 'following') {
      onEvent?.({
        type: 'stage',
        stage: 'fetch',
        label: '正在无头拉取个人「正在关注」时间线…'
      })
      const res = await captureXFollowingTimeline({
        dataDir: this.dataDir,
        ...(options.accountId ? { accountId: options.accountId } : {}),
        xAccounts: this.xAccounts,
        xScheduler: this.xScheduler,
        timeRange,
        includeRetweets,
        includeReplies,
        ...(signal ? { signal } : {}),
        onBatch: (ev) => onEvent?.(ev)
      })
      tweets = res.tweets
      boundAccountId = res.accountId
      usedAccounts = [res.accountHandle ? `@${res.accountHandle}` : res.accountId]
      warnings = res.warnings
    } else {
      const { items: allBloggers } = this.store.listBloggers({
        ...(options.groupName ? { groupName: options.groupName } : {}),
        enabledOnly: true
      })
      const handleFilter =
        options.handles && options.handles.length > 0
          ? new Set(options.handles.map((h) => h.trim().replace(/^@+/, '').toLowerCase()))
          : null
      const targetBloggers = handleFilter
        ? allBloggers.filter((b) => handleFilter.has(b.handle.toLowerCase()))
        : allBloggers

      if (targetBloggers.length === 0) {
        throw Object.assign(new Error('当前筛选下没有已启用的重点博主，请先在「博主名单」添加'), {
          code: 'INVALID_ARGUMENT',
          statusCode: 400
        })
      }

      onEvent?.({
        type: 'stage',
        stage: 'fetch',
        label: `正在免登录抓取 ${targetBloggers.length} 位重点博主近期动态…`
      })

      let res = await captureTrackedBloggersPublic({
        bloggers: targetBloggers,
        timeRange,
        includeRetweets,
        includeReplies,
        ...(signal ? { signal } : {}),
        onBatch: (ev) => onEvent?.(ev)
      })

      if (
        res.tweets.length === 0 &&
        !signal?.aborted &&
        this.xSearchApi?.resolve().allowLocalCookieFallback === true &&
        this.xAccounts.getOverview().summary.ready > 0
      ) {
        const cookieRes = await captureTrackedXBloggers({
          dataDir: this.dataDir,
          bloggers: targetBloggers,
          xAccounts: this.xAccounts,
          xScheduler: this.xScheduler,
          timeRange,
          includeRetweets,
          includeReplies,
          ...(signal ? { signal } : {}),
          onBatch: (ev) => onEvent?.(ev)
        })
        res = {
          ...cookieRes,
          warnings: [
            '免登录镜像未拉到推文，已按设置回退本地 X Cookie 兜底',
            ...res.warnings,
            ...cookieRes.warnings
          ]
        }
      }

      tweets = res.tweets
      usedAccounts = res.usedAccounts
      warnings = res.warnings
      this.store.updateBloggerStatuses(targetBloggers, res.countsByHandle, res.errorsByHandle)
    }

    const { savedPosts, newCount } = this.store.upsertPosts(mode, boundAccountId, tweets)
    if (savedPosts.length > 0) {
      onEvent?.({ type: 'posts', items: savedPosts })
    }

    const windowQuery = {
      mode,
      timeRange,
      ...(mode === 'following' && boundAccountId ? { accountId: boundAccountId } : {}),
      ...(mode === 'tracked' && options.groupName && options.groupName !== 'all'
        ? { groupName: options.groupName }
        : {}),
      limit: 120
    }
    const windowPosts = this.store.listPosts(windowQuery)

    let digest: XBloggerDigestView | null = null
    if (useLlm && windowPosts.length > 0 && !signal?.aborted) {
      onEvent?.({
        type: 'stage',
        stage: 'summarize',
        label: '正在用 Flash 模型汇总博主近期要点…'
      })
      const sumRes = await summarizeBloggerPosts(this.llm, {
        posts: windowPosts,
        mode,
        timeRange,
        ...(options.digestPreset ? { digestPreset: options.digestPreset } : {}),
        ...(customPrompt ? { customPrompt } : {}),
        accountId: boundAccountId,
        groupName: options.groupName ?? null,
        ...(signal ? { signal } : {})
      })
      if (sumRes.translatedBriefs.size > 0) {
        this.store.applyTranslatedBriefs(sumRes.translatedBriefs)
      }
      if (sumRes.warning) warnings.push(sumRes.warning)
      digest = sumRes.digest
      this.store.saveDigest(digest)
      onEvent?.({ type: 'digest', digest })
    }

    const result: XBloggerCaptureResult = {
      mode,
      timeRange,
      posts: this.store.listPosts(windowQuery),
      fetchedCount: tweets.length,
      newCount,
      usedAccounts,
      warnings,
      digest
    }
    onEvent?.({ type: 'done', result })
    return result
  }

  async summarizeStored(options: {
    mode?: XBloggerFeedMode
    timeRange?: XBloggerTimeRange
    digestPreset?: XBloggerDigestPreset
    customPrompt?: string
    accountId?: string
    groupName?: string
    handle?: string
    signal?: AbortSignal
  }): Promise<{ digest: XBloggerDigestView; posts: XBloggerPostView[]; warning?: string }> {
    const mode: XBloggerFeedMode = options.mode ?? 'tracked'
    const timeRange: XBloggerTimeRange = options.timeRange ?? '7d'
    const customPrompt = options.customPrompt?.trim() || undefined
    const query = {
      mode,
      timeRange,
      ...(options.accountId ? { accountId: options.accountId } : {}),
      ...(options.groupName ? { groupName: options.groupName } : {}),
      ...(options.handle ? { handle: options.handle } : {}),
      limit: 120
    }
    const posts = this.store.listPosts(query)

    const sumRes = await summarizeBloggerPosts(this.llm, {
      posts,
      mode,
      timeRange,
      ...(options.digestPreset ? { digestPreset: options.digestPreset } : {}),
      ...(customPrompt ? { customPrompt } : {}),
      accountId: options.accountId ?? null,
      groupName: options.groupName ?? null,
      ...(options.signal ? { signal: options.signal } : {})
    })
    if (sumRes.translatedBriefs.size > 0) {
      this.store.applyTranslatedBriefs(sumRes.translatedBriefs)
    }
    if (posts.length > 0) {
      this.store.saveDigest(sumRes.digest)
    }
    return {
      digest: sumRes.digest,
      posts: this.store.listPosts(query),
      ...(sumRes.warning ? { warning: sumRes.warning } : {})
    }
  }

  listDigests(limit = 15): { items: XBloggerDigestHistoryEntry[]; latest: XBloggerDigestView | null } {
    return this.store.listDigests(limit)
  }

  getDigest(id: string): XBloggerDigestView | null {
    return this.store.getDigest(id)
  }

  deleteDigest(id: string): boolean {
    return this.store.deleteDigest(id)
  }
}
