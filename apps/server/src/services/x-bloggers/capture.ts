import type { XBloggerStreamEvent, XBloggerTimeRange, XBloggerView } from '@goodnews/contracts'
import type { Page, Response } from 'playwright-core'
import { withProfileLock } from '../../infra/net/profile-lock.js'
import type { XAccountService } from '../credentials/x-accounts.js'
import {
  extractXCookieHeader,
  hasValidXCookieSnapshot,
  xProfileLockKey,
  type SilentXCaptureSession
} from '../credentials/x-cdp.js'
import {
  extractXIdentityFromGraphql,
  mergeXIdentity,
  type XIdentitySnapshot
} from '../credentials/x-identity.js'
import type { XAccountScheduler, XLease } from '../credentials/x-scheduler.js'
import { detectSuspendedApiPayload, isSuspendedUrl } from '../credentials/x-suspension.js'
import {
  extractXGraphqlErrorMessage,
  parseXBloggerTweets,
  type ParsedXBloggerTweet
} from '../hot/x-parser.js'
import {
  bloggerTimeCutoffMs,
  delay,
  extractGraphqlOperation,
  filterTweetsByTime,
  formatYmd,
  isLoginRedirect,
  openXSessionPage
} from './capture-shared.js'

export { bloggerTimeCutoffMs } from './capture-shared.js'
export { captureXFollowingTimeline, syncXAccountFollowing } from './capture-following.js'

type SearchTask = {
  id: string
  kind: 'group' | 'profile_fallback'
  label: string
  handles: string[]
  url: string
}

/** 分批并发抓取已标记重点博主：优先 `from:` 聚合检索并由多账号池均衡分摊，零结果自动降级单博主主页 `UserTweets` 兜底。 */
export async function captureTrackedXBloggers(params: {
  dataDir: string
  bloggers: XBloggerView[]
  xAccounts: XAccountService
  xScheduler: XAccountScheduler
  timeRange: XBloggerTimeRange
  includeRetweets?: boolean
  includeReplies?: boolean
  deepProfileFallback?: boolean
  signal?: AbortSignal
  onBatch?: (ev: Extract<XBloggerStreamEvent, { type: 'batch_start' | 'batch_done' }>) => void
}): Promise<{
  tweets: ParsedXBloggerTweet[]
  usedAccounts: string[]
  warnings: string[]
  countsByHandle: Map<string, number>
  errorsByHandle: Map<string, string>
}> {
  const {
    dataDir,
    bloggers,
    xAccounts,
    xScheduler,
    timeRange,
    includeRetweets = false,
    includeReplies = false,
    deepProfileFallback = true,
    signal,
    onBatch
  } = params

  const enabled = bloggers.filter((b) => b.enabled)
  if (enabled.length === 0) {
    return {
      tweets: [],
      usedAccounts: [],
      warnings: ['尚未启用任何重点博主，请先添加或勾选博主'],
      countsByHandle: new Map(),
      errorsByHandle: new Map()
    }
  }

  const cutoffMs = bloggerTimeCutoffMs(timeRange)
  const sinceStr = formatYmd(cutoffMs)
  const buildSearchQuery = (handles: string[]): string => {
    const fromExpr =
      handles.length === 1
        ? `from:${handles[0]}`
        : `(${handles.map((h) => `from:${h}`).join(' OR ')})`
    const clauses = [fromExpr, `since:${sinceStr}`]
    if (!includeReplies) clauses.push('-filter:replies')
    if (!includeRetweets) clauses.push('-filter:retweets')
    return clauses.join(' ')
  }

  const groupSize = 5
  const initialTasks: SearchTask[] = []
  for (let i = 0; i < enabled.length; i += groupSize) {
    const chunk = enabled.slice(i, i + groupSize).map((b) => b.handle)
    const query = buildSearchQuery(chunk)
    initialTasks.push({
      id: `grp-${Math.floor(i / groupSize) + 1}`,
      kind: 'group',
      label: chunk.map((h) => `@${h}`).join(' '),
      handles: chunk,
      url: `https://x.com/search?q=${encodeURIComponent(query)}&src=typed_query&f=live`
    })
  }

  const allTweetsByUrl = new Map<string, ParsedXBloggerTweet>()
  const countsByHandle = new Map<string, number>(enabled.map((b) => [b.handle.toLowerCase(), 0]))
  const errorsByHandle = new Map<string, string>()
  const usedAccounts = new Set<string>()
  const warnings: string[] = []
  const excludedAccountIds = new Set<string>()
  let searchRestricted = false

  const runBatchQueue = async (tasks: SearchTask[]) => {
    const queue = [...tasks]
    const retries = new Map<string, number>()
    const eligible = xScheduler.listEligibleForPublicScrape(excludedAccountIds)
    if (eligible.length === 0) {
      const diag = xScheduler.diagnoseUnavailable(excludedAccountIds)
      warnings.push(diag.message)
      for (const t of tasks) {
        onBatch?.({
          type: 'batch_done',
          batchId: t.id,
          label: t.label,
          accountHandle: null,
          status: 'skipped',
          count: 0,
          error: diag.message
        })
      }
      return
    }

    const cfg = xAccounts.getSchedulerConfig()
    const slots = Math.min(cfg.maxConcurrent, Math.max(1, eligible.length), queue.length)
    const chunkPerLease = Math.max(1, Math.ceil(queue.length / slots))

    const worker = async () => {
      while (queue.length > 0 && !signal?.aborted) {
        const lease: XLease | null = await xScheduler.acquire({
          taskKind: 'public_scrape',
          excludeIds: excludedAccountIds,
          ...(signal ? { signal } : {}),
          waitTimeoutMs: 12_000
        })
        if (!lease) break

        const batch: SearchTask[] = []
        while (batch.length < chunkPerLease && queue.length > 0) {
          const item = queue.shift()
          if (item) batch.push(item)
        }
        if (batch.length === 0) {
          lease.release()
          break
        }

        const tag = lease.account.handle
          ? `@${lease.account.handle}`
          : lease.account.label || lease.account.id
        usedAccounts.add(tag)

        let batch429 = false
        let batchExpired = false
        let batchSuspendedReason: string | null = null
        let batchSearchBlocked = false
        let batchSearchOk = false
        let capturedIdentity: XIdentitySnapshot = {}
        let refreshedCookie: string | null = null
        let okOps = 0

        try {
          await withProfileLock(xProfileLockKey(lease.account.id), async () => {
            let session: SilentXCaptureSession | null = null
            let page: Page | null = null
            try {
              const opened = await openXSessionPage(dataDir, lease.account.id, lease.cookie)
              session = opened.session
              page = opened.page

              let activeTask: SearchTask | null = null
              let taskTweets: ParsedXBloggerTweet[] = []
              let taskSeen = new Set<string>()
              let blockedStatus: number | null = null
              let pendingReads: Array<Promise<void>> = []

              const onResponse = (res: Response) => {
                const url = res.url()
                if (!url.includes('/i/api/')) return
                const status = res.status()
                const checkSuspended = (payload: unknown) => {
                  const hit = detectSuspendedApiPayload(payload)
                  if (hit && !batchSuspendedReason) batchSuspendedReason = hit
                }
                if (url.includes('/i/api/graphql/')) {
                  if (status === 429) {
                    blockedStatus = 429
                    return
                  }
                  if (status === 401 || status === 403) {
                    if (blockedStatus === null) blockedStatus = status
                    if (status === 403) pendingReads.push(res.json().then(checkSuspended).catch(() => undefined))
                    return
                  }
                }
                if (status < 200 || status >= 300) return

                if (/Viewer|verify_credentials/i.test(url)) {
                  pendingReads.push(
                    res
                      .json()
                      .then((payload) => {
                        checkSuspended(payload)
                        const idSnap = extractXIdentityFromGraphql(payload)
                        if (idSnap) capturedIdentity = mergeXIdentity(capturedIdentity, idSnap)
                      })
                      .catch(() => undefined)
                  )
                }

                if (!url.includes('/i/api/graphql/') || !activeTask) return
                const opName = extractGraphqlOperation(url)
                if (!opName) return

                pendingReads.push(
                  res
                    .json()
                    .then((payload) => {
                      checkSuspended(payload)
                      if (opName === 'SearchTimeline') {
                        const gqlErr = extractXGraphqlErrorMessage(payload)
                        if (gqlErr && /DenySuspendedUsers|ProductDisabled/i.test(gqlErr)) {
                          searchRestricted = true
                          batchSearchBlocked = true
                          warnings.push(
                            `账号 ${tag} 的 X 搜索接口受限（${gqlErr.slice(0, 75)}），已自动回退博主主页直抓`
                          )
                          return
                        }
                        if (!gqlErr) batchSearchOk = true
                      }
                      for (const tw of parseXBloggerTweets(opName, payload, {
                        includeRetweets,
                        includeReplies
                      })) {
                        if (!taskSeen.has(tw.url)) {
                          taskSeen.add(tw.url)
                          taskTweets.push(tw)
                        }
                      }
                    })
                    .catch(() => undefined)
                )
              }

              page.on('response', onResponse)
              try {
                for (let idx = 0; idx < batch.length; idx += 1) {
                  const t = batch[idx]!
                  if (signal?.aborted || batch429 || batchExpired || batchSuspendedReason) {
                    if (batch429 || batchExpired || batchSuspendedReason) queue.push(t)
                    continue
                  }
                  if (t.kind === 'group' && batchSearchBlocked) {
                    onBatch?.({
                      type: 'batch_done',
                      batchId: t.id,
                      label: t.label,
                      accountHandle: capturedIdentity.handle ?? lease.account.handle,
                      status: 'skipped',
                      count: 0,
                      error: '搜索接口受限，转交主页直抓'
                    })
                    continue
                  }
                  if (idx > 0) await delay(850 + Math.floor(Math.random() * 650))

                  onBatch?.({
                    type: 'batch_start',
                    batchId: t.id,
                    label: t.label,
                    accountHandle: capturedIdentity.handle ?? lease.account.handle,
                    handles: t.handles
                  })

                  activeTask = t
                  taskTweets = []
                  taskSeen = new Set<string>()
                  blockedStatus = null
                  pendingReads = []

                  try {
                    await page.goto(t.url, { waitUntil: 'domcontentloaded', timeout: 25_000 })
                    const deadline =
                      Date.now() + (idx === 0 || t.kind === 'profile_fallback' ? 15_000 : 8_000)
                    let firstAt: number | null = null
                    while (Date.now() < deadline) {
                      if (
                        signal?.aborted ||
                        isLoginRedirect(page.url()) ||
                        isSuspendedUrl(page.url()) ||
                        Boolean(batchSuspendedReason) ||
                        blockedStatus !== null ||
                        (t.kind === 'group' && batchSearchBlocked)
                      ) {
                        break
                      }
                      if (taskTweets.length > 0) {
                        if (firstAt === null) firstAt = Date.now()
                        else if (Date.now() - firstAt >= 1_100) break
                      }
                      await delay(350)
                    }

                    if (isSuspendedUrl(page.url()) || batchSuspendedReason) {
                      if (!batchSuspendedReason) batchSuspendedReason = 'X 账号已跳转至冻结页面（Suspended）'
                      const count = retries.get(t.id) ?? 0
                      if (count < 2) {
                        retries.set(t.id, count + 1)
                        queue.push(t)
                      }
                      continue
                    }

                    if (isLoginRedirect(page.url())) {
                      batchExpired = true
                      const count = retries.get(t.id) ?? 0
                      if (count < 2) {
                        retries.set(t.id, count + 1)
                        queue.push(t)
                      }
                      continue
                    }

                    if (!signal?.aborted && blockedStatus === null) {
                      await page
                        .evaluate(() => {
                          const scope = globalThis as unknown as {
                            scrollBy?: (x: number, y: number) => void
                          }
                          scope.scrollBy?.(0, 900)
                        })
                        .catch(() => undefined)
                      await delay(1_500)
                      await Promise.allSettled(pendingReads)
                    }

                    if (blockedStatus === 429 && taskTweets.length === 0) {
                      batch429 = true
                      const count = retries.get(t.id) ?? 0
                      if (count < 2) {
                        retries.set(t.id, count + 1)
                        queue.push(t)
                      }
                      continue
                    }
                    if ((blockedStatus === 401 || blockedStatus === 403) && taskTweets.length === 0) {
                      batchExpired = true
                      const count = retries.get(t.id) ?? 0
                      if (count < 2) {
                        retries.set(t.id, count + 1)
                        queue.push(t)
                      }
                      continue
                    }

                    const allowedSet = new Set(t.handles.map((h) => h.toLowerCase()))
                    const filtered = filterTweetsByTime(
                      taskTweets.filter((tw) => allowedSet.has(tw.bloggerHandle.toLowerCase())),
                      cutoffMs
                    )
                    for (const tw of filtered) {
                      if (!allTweetsByUrl.has(tw.url)) {
                        allTweetsByUrl.set(tw.url, tw)
                        const key = tw.bloggerHandle.toLowerCase()
                        countsByHandle.set(key, (countsByHandle.get(key) ?? 0) + 1)
                      }
                    }

                    okOps += 1
                    onBatch?.({
                      type: 'batch_done',
                      batchId: t.id,
                      label: t.label,
                      accountHandle: capturedIdentity.handle ?? lease.account.handle,
                      status: t.kind === 'profile_fallback' ? 'fallback' : 'ok',
                      count: filtered.length
                    })
                  } catch (err) {
                    const msg = err instanceof Error ? err.message : '抓取失败'
                    for (const h of t.handles) errorsByHandle.set(h.toLowerCase(), msg)
                    onBatch?.({
                      type: 'batch_done',
                      batchId: t.id,
                      label: t.label,
                      accountHandle: lease.account.handle,
                      status: 'failed',
                      count: 0,
                      error: msg
                    })
                  }
                }
              } finally {
                await Promise.allSettled(pendingReads)
                page.off('response', onResponse)
                activeTask = null
              }

              if (!batchExpired) {
                const latestCookie = await extractXCookieHeader(session.context).catch(() => null)
                if (latestCookie && hasValidXCookieSnapshot(latestCookie)) {
                  refreshedCookie = latestCookie.cookieHeader
                }
              }
            } finally {
              await page?.close().catch(() => undefined)
              await session?.close().catch(() => undefined)
            }
          })

          if (batchSearchBlocked) {
            xAccounts.updateSearchStatus(lease.account.id, 'restricted')
          } else if (batchSearchOk && okOps > 0) {
            xAccounts.updateSearchStatus(lease.account.id, 'ok')
          }

          if (batchSuspendedReason) {
            xAccounts.recordSuspended(lease.account.id, batchSuspendedReason)
            excludedAccountIds.add(lease.account.id)
            warnings.push(`账号 ${tag} 已被 X 冻结（Suspended），已停用并切换备用号`)
          } else if (batch429) {
            xAccounts.recordRateLimit(lease.account.id, '抓取重点博主触发 429 限流')
            excludedAccountIds.add(lease.account.id)
            warnings.push(`账号 ${tag} 触发 429 限流，已冷却并切换备用号接力`)
          } else if (batchExpired) {
            xAccounts.recordExpired(lease.account.id, '抓取重点博主时登录态失效')
            excludedAccountIds.add(lease.account.id)
            warnings.push(`账号 ${tag} 登录态已失效，已尝试切号重试`)
          } else {
            xAccounts.recordSuccess(lease.account.id, {
              ...(refreshedCookie ? { refreshedCookie } : {}),
              identity: capturedIdentity,
              weight: Math.max(1, okOps)
            })
          }
        } finally {
          lease.release()
        }
      }
    }

    await Promise.all(Array.from({ length: slots }, () => worker()))

    while (queue.length > 0) {
      const leftover = queue.shift()!
      const msg = xScheduler.diagnoseUnavailable(excludedAccountIds).message
      for (const h of leftover.handles) errorsByHandle.set(h.toLowerCase(), msg)
      onBatch?.({
        type: 'batch_done',
        batchId: leftover.id,
        label: leftover.label,
        accountHandle: null,
        status: 'failed',
        count: 0,
        error: msg
      })
    }
  }

  await runBatchQueue(initialTasks)

  // 对聚合搜索返回 0 条的博主自动补走主页 UserOriginalsTimeline / UserTweets 兜底；若账号搜索接口受限则放宽兜底人数上限
  if (deepProfileFallback && !signal?.aborted) {
    const fallbackCap = searchRestricted ? 10 : 4
    const missing = enabled
      .filter(
        (b) =>
          (countsByHandle.get(b.handle.toLowerCase()) ?? 0) === 0 &&
          !errorsByHandle.has(b.handle.toLowerCase())
      )
      .slice(0, fallbackCap)

    if (missing.length > 0) {
      const fallbackTasks: SearchTask[] = missing.map((b, i) => ({
        id: `fallback-${i + 1}`,
        kind: 'profile_fallback',
        label: `@${b.handle} 主页补抓`,
        handles: [b.handle],
        url: `https://x.com/${encodeURIComponent(b.handle)}`
      }))
      await runBatchQueue(fallbackTasks)
    }
  }

  const sorted = [...allTweetsByUrl.values()].sort((a, b) => {
    const ta = a.publishedAt ? Date.parse(a.publishedAt) : 0
    const tb = b.publishedAt ? Date.parse(b.publishedAt) : 0
    return tb - ta
  })

  return {
    tweets: sorted,
    usedAccounts: [...usedAccounts],
    warnings: [...new Set(warnings)],
    countsByHandle,
    errorsByHandle
  }
}
