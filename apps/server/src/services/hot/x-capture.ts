import type { Page, Response } from 'playwright-core'
import { isProfileBusy, withProfileLock } from '../../infra/net/profile-lock.js'
import type { PlatformLoginService } from '../credentials/login-service.js'
import type { PlatformCredentialService } from '../credentials/platform-credentials.js'
import type { XAccountService } from '../credentials/x-accounts.js'
import {
  extractXCookieHeader,
  hasValidXCookieSnapshot,
  launchSilentXCaptureSession,
  parseXCookieHeader,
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
import type {
  GlobalHotPreviewItem,
  GlobalHotSource,
  RawGlobalCandidate,
  XCaptureStatus
} from './triage/types.js'
import { extractXGraphqlErrorMessage, parseXGraphqlResponse } from './x-parser.js'

export type XSourceOutcome = {
  sourceId: string
  status: 'ok' | 'failed' | 'skipped'
  count: number
  error: string | null
  accountHandle?: string | null
}

export type XCaptureProgressEvent =
  | {
      type: 'source_start'
      source: GlobalHotSource
    }
  | {
      type: 'source_done'
      source: GlobalHotSource
      outcome: XSourceOutcome
      previewItems: GlobalHotPreviewItem[]
    }

export type XCaptureResult = {
  xStatus: XCaptureStatus
  candidates: RawGlobalCandidate[]
  sourceOutcomes: XSourceOutcome[]
  warnings: string[]
  usedAccounts?: string[]
}

export type CaptureXHotOptions = {
  dataDir: string
  credentials: PlatformCredentialService
  loginService?: PlatformLoginService
  xAccounts?: XAccountService
  xScheduler?: XAccountScheduler
  sources: GlobalHotSource[]
  signal?: AbortSignal
  onProgress?: (event: XCaptureProgressEvent) => void
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function isLoginRedirect(url: string): boolean {
  return /\/i\/flow\/login|\/i\/jf\/onboarding|\/login/i.test(url)
}

function extractGraphqlOperation(url: string): string | null {
  try {
    const parsed = new URL(url)
    const parts = parsed.pathname.split('/').filter(Boolean)
    const idx = parts.indexOf('graphql')
    if (idx !== -1 && parts.length > idx + 2) {
      return parts[idx + 2] ?? null
    }
    return null
  } catch {
    return null
  }
}

function toPreviewItems(items: RawGlobalCandidate[]): GlobalHotPreviewItem[] {
  return items.slice(0, 6).map((item) => ({
    sourceId: item.sourceId,
    sourceName: item.sourceName,
    platform: item.platform,
    categoryHint: item.categoryHint,
    title: item.title,
    url: item.url,
    publishedAt: item.publishedAt
  }))
}

async function waitForChannelGraphql(params: {
  page: Page
  maxWaitMs: number
  hasArrived: () => boolean
  isBlocked: () => boolean
  signal?: AbortSignal
}): Promise<void> {
  const { page, maxWaitMs, hasArrived, isBlocked, signal } = params
  const deadline = Date.now() + maxWaitMs
  let firstArrivalAt: number | null = null

  while (Date.now() < deadline) {
    if (signal?.aborted || isLoginRedirect(page.url()) || isBlocked()) return
    if (hasArrived()) {
      if (firstArrivalAt === null) {
        firstArrivalAt = Date.now()
      } else if (Date.now() - firstArrivalAt >= 1200) {
        return
      }
    }
    await delay(350)
  }
}

type AccountBatchRunResult = {
  candidates: RawGlobalCandidate[]
  outcomes: XSourceOutcome[]
  warnings: string[]
  requeueSources: GlobalHotSource[]
  hitRateLimit: boolean
  hitAuthExpired: boolean
  hitSuspended: boolean
  suspendedReason: string | null
  hitSearchRestricted: boolean
  hitSearchOk: boolean
  fatalError: string | null
  identity: XIdentitySnapshot
  refreshedCookie: string | null
}

async function runSourcesOnAccount(params: {
  dataDir: string
  accountId: string
  accountTag: string
  cookieHeader: string
  sources: GlobalHotSource[]
  signal?: AbortSignal
  onProgress?: (event: XCaptureProgressEvent) => void
}): Promise<AccountBatchRunResult> {
  const { dataDir, accountId, accountTag, cookieHeader, sources, signal, onProgress } = params

  return withProfileLock(xProfileLockKey(accountId), async () => {
    let session: SilentXCaptureSession | null = null
    let page: Page | null = null
    let capturedIdentity: XIdentitySnapshot = {}

    try {
      session = await launchSilentXCaptureSession(dataDir, { accountId })
      const currentCookies = await extractXCookieHeader(session.context)
      if (!hasValidXCookieSnapshot(currentCookies)) {
        const parsed = parseXCookieHeader(cookieHeader)
        if (parsed.length > 0) {
          await session.context.addCookies(parsed)
        }
      }

      page = await session.context.newPage()
      page.setDefaultTimeout(20_000)

      let currentSource: GlobalHotSource | null = null
      let sourceCandidates: RawGlobalCandidate[] = []
      let sourceSeenUrls = new Set<string>()
      let sourceBlockedStatus: number | null = null
      let sourceSearchRestricted = false
      let sourceSuspendedReason: string | null = null
      let pendingReads: Array<Promise<void>> = []

      const noteSuspension = (payload: unknown) => {
        const hit = detectSuspendedApiPayload(payload)
        if (hit && !sourceSuspendedReason) sourceSuspendedReason = hit
      }

      const onResponse = (res: Response) => {
        const url = res.url()
        if (!url.includes('/i/api/')) return

        const status = res.status()
        if (url.includes('/i/api/graphql/')) {
          if (status === 429) {
            sourceBlockedStatus = 429
            return
          }
          if (status === 401 || status === 403) {
            if (sourceBlockedStatus === null) sourceBlockedStatus = status
            if (status === 403) pendingReads.push(res.json().then(noteSuspension).catch(() => undefined))
            return
          }
          if (status >= 400 && /SearchTimeline/i.test(url)) {
            sourceSearchRestricted = true
            pendingReads.push(res.json().then(noteSuspension).catch(() => undefined))
            return
          }
        }
        if (status < 200 || status >= 300) return

        if (/Viewer|verify_credentials/i.test(url)) {
          pendingReads.push(
            res
              .json()
              .then((payload) => {
                noteSuspension(payload)
                const parsedId = extractXIdentityFromGraphql(payload)
                if (parsedId) capturedIdentity = mergeXIdentity(capturedIdentity, parsedId)
              })
              .catch(() => undefined)
          )
        }

        if (!url.includes('/i/api/graphql/')) return
        const activeSource = currentSource
        if (!activeSource) return

        const opName = extractGraphqlOperation(url)
        if (!opName) return
        // X 搜索页会并行触发右侧栏热点接口（useStoryTopicQuery），严禁混入搜索候选池
        if (/\/search\?/i.test(activeSource.url) && opName !== 'SearchTimeline') return

        pendingReads.push(
          res
            .json()
            .then((payload) => {
              noteSuspension(payload)
              if (opName === 'SearchTimeline') {
                const gqlErr = extractXGraphqlErrorMessage(payload)
                if (gqlErr && /DenySuspendedUsers|ProductDisabled/i.test(gqlErr)) sourceSearchRestricted = true
                else if (!gqlErr) hitSearchOk = true
              }
              for (const item of parseXGraphqlResponse(opName, payload, { sourceId: activeSource.id, sourceName: activeSource.name, categoryHint: activeSource.categoryHint })) {
                if (!sourceSeenUrls.has(item.url)) {
                  sourceSeenUrls.add(item.url)
                  sourceCandidates.push(item)
                }
              }
            })
            .catch(() => undefined)
        )
      }

      page.on('response', onResponse)

      const candidates: RawGlobalCandidate[] = []
      const seenUrls = new Set<string>()
      const outcomes: XSourceOutcome[] = []
      const warnings: string[] = []
      const requeueSources: GlobalHotSource[] = []
      let hitRateLimit = false
      let hitAuthExpired = false
      let hitSuspended = false
      let hitSearchRestricted = false
      let hitSearchOk = false

      try {
        for (let idx = 0; idx < sources.length; idx += 1) {
          const source = sources[idx]!
          if (signal?.aborted) {
            outcomes.push({ sourceId: source.id, status: 'skipped', count: 0, error: '已取消', accountHandle: accountTag })
            onProgress?.({ type: 'source_done', source, outcome: outcomes[outcomes.length - 1]!, previewItems: [] })
            continue
          }

          if (hitRateLimit || hitAuthExpired || hitSuspended) {
            requeueSources.push(source)
            continue
          }

          if (idx > 0) {
            await delay(750 + Math.floor(Math.random() * 650))
          }

          onProgress?.({ type: 'source_start', source })
          currentSource = source
          sourceCandidates = []
          sourceSeenUrls = new Set<string>()
          sourceBlockedStatus = null
          sourceSearchRestricted = false
          pendingReads = []

          try {
            await page.goto(source.url, { waitUntil: 'domcontentloaded', timeout: 25_000 })
            await waitForChannelGraphql({
              page,
              maxWaitMs: idx === 0 ? 12_000 : 7_000,
              hasArrived: () => sourceCandidates.length > 0,
              isBlocked: () => sourceBlockedStatus !== null || sourceSearchRestricted || Boolean(sourceSuspendedReason) || isSuspendedUrl(page!.url()),
              ...(signal ? { signal } : {})
            })

            if (isSuspendedUrl(page.url()) || sourceSuspendedReason) {
              hitSuspended = true
              if (!sourceSuspendedReason) sourceSuspendedReason = 'X 账号已跳转至冻结页面（Suspended）'
              requeueSources.push(source)
              continue
            }

            if (isLoginRedirect(page.url())) {
              hitAuthExpired = true
              requeueSources.push(source)
              continue
            }

            if (!signal?.aborted && sourceBlockedStatus === null && !sourceSearchRestricted) {
              await page
                .evaluate(() => {
                  const scope = globalThis as unknown as { scrollBy?: (x: number, y: number) => void }
                  scope.scrollBy?.(0, 650)
                })
                .catch(() => undefined)
              await delay(1800)
              await Promise.allSettled(pendingReads)
            }

            if (sourceSearchRestricted && sourceCandidates.length === 0) {
              hitSearchRestricted = true
              requeueSources.push(source)
              continue
            }

            if (sourceBlockedStatus === 429 && sourceCandidates.length === 0) {
              hitRateLimit = true
              requeueSources.push(source)
              continue
            }

            if (
              (sourceBlockedStatus === 401 || sourceBlockedStatus === 403) &&
              sourceCandidates.length === 0
            ) {
              hitAuthExpired = true
              requeueSources.push(source)
              continue
            }

            const addedItems: RawGlobalCandidate[] = []
            for (const item of sourceCandidates) {
              if (!seenUrls.has(item.url)) {
                seenUrls.add(item.url)
                candidates.push(item)
                addedItems.push(item)
              }
            }
            const outcome: XSourceOutcome = {
              sourceId: source.id,
              status: 'ok',
              count: addedItems.length,
              error: null,
              accountHandle: accountTag
            }
            outcomes.push(outcome)
            onProgress?.({
              type: 'source_done',
              source,
              outcome,
              previewItems: toPreviewItems(addedItems)
            })
          } catch (error) {
            const msg = error instanceof Error ? error.message : '页面加载失败'
            const outcome: XSourceOutcome = {
              sourceId: source.id,
              status: 'failed',
              count: 0,
              error: msg,
              accountHandle: accountTag
            }
            outcomes.push(outcome)
            onProgress?.({ type: 'source_done', source, outcome, previewItems: [] })
            warnings.push(`X 频道 ${source.name}（${accountTag}）抓取失败：${msg}`)
          }
        }
      } finally {
        page.off('response', onResponse)
        currentSource = null
      }

      let refreshedCookie: string | null = null
      if (candidates.length > 0 && !hitAuthExpired && !hitSuspended) {
        const latest = await extractXCookieHeader(session.context).catch(() => null)
        if (latest && hasValidXCookieSnapshot(latest)) refreshedCookie = latest.cookieHeader
      }

      return { candidates, outcomes, warnings, requeueSources, hitRateLimit, hitAuthExpired, hitSuspended, suspendedReason: sourceSuspendedReason, hitSearchRestricted, hitSearchOk, fatalError: null, identity: capturedIdentity, refreshedCookie }
    } catch (error) {
      return { candidates: [], outcomes: [], warnings: [], requeueSources: [...sources], hitRateLimit: false, hitAuthExpired: false, hitSuspended: false, suspendedReason: null, hitSearchRestricted: false, hitSearchOk: false, fatalError: error instanceof Error ? error.message : 'X 采集异常', identity: capturedIdentity, refreshedCookie: null }
    } finally {
      await page?.close().catch(() => undefined)
      await session?.close().catch(() => undefined)
    }
  })
}

async function captureWithSchedulerPool(params: {
  dataDir: string
  xAccounts: XAccountService
  xScheduler: XAccountScheduler
  enabledSources: GlobalHotSource[]
  signal?: AbortSignal
  onProgress?: (event: XCaptureProgressEvent) => void
}): Promise<XCaptureResult> {
  const { dataDir, xAccounts, xScheduler, enabledSources, signal, onProgress } = params

  const initialEligible = xScheduler.listEligibleForPublicScrape()
  if (initialEligible.length === 0) {
    const diag = xScheduler.diagnoseUnavailable()
    const sourceOutcomes: XSourceOutcome[] = enabledSources.map((source) => {
      const outcome: XSourceOutcome = {
        sourceId: source.id,
        status: diag.status === 'failed' ? 'failed' : 'skipped',
        count: 0,
        error: diag.message
      }
      onProgress?.({ type: 'source_done', source, outcome, previewItems: [] })
      return outcome
    })
    return {
      xStatus: diag.status,
      candidates: [],
      sourceOutcomes,
      warnings: [diag.message],
      usedAccounts: []
    }
  }

  const pendingQueue: GlobalHotSource[] = [...enabledSources]
  const retryAttempts = new Map<string, number>()
  const excludedAccountIds = new Set<string>()
  const allCandidates: RawGlobalCandidate[] = []
  const globalSeenUrls = new Set<string>()
  const sourceOutcomes: XSourceOutcome[] = []
  const warnings: string[] = []
  const usedAccounts = new Set<string>()

  const cfg = xAccounts.getSchedulerConfig()
  const workerSlots = Math.min(cfg.maxConcurrent, Math.max(1, initialEligible.length), pendingQueue.length)
  const chunkLimit = Math.max(1, Math.ceil(enabledSources.length / workerSlots))

  const runWorker = async () => {
    while (pendingQueue.length > 0 && !signal?.aborted) {
      const lease: XLease | null = await xScheduler.acquire({
        taskKind: 'public_scrape',
        excludeIds: excludedAccountIds,
        ...(signal ? { signal } : {}),
        waitTimeoutMs: 12_000
      })
      if (!lease) break

      const batch: GlobalHotSource[] = []
      while (batch.length < chunkLimit && pendingQueue.length > 0) {
        const next = pendingQueue.shift()
        if (next) batch.push(next)
      }
      if (batch.length === 0) {
        lease.release()
        break
      }

      const tag = lease.account.handle ? `@${lease.account.handle}` : lease.account.label || lease.account.id
      usedAccounts.add(tag)

      try {
        const res = await runSourcesOnAccount({
          dataDir,
          accountId: lease.account.id,
          accountTag: tag,
          cookieHeader: lease.cookie,
          sources: batch,
          ...(signal ? { signal } : {}),
          ...(onProgress ? { onProgress } : {})
        })

        for (const item of res.candidates) {
          if (!globalSeenUrls.has(item.url)) {
            globalSeenUrls.add(item.url)
            allCandidates.push(item)
          }
        }
        sourceOutcomes.push(...res.outcomes)
        warnings.push(...res.warnings)

        if (res.hitSuspended) {
          xAccounts.recordSuspended(lease.account.id, res.suspendedReason ?? '账号已被 X 冻结（Suspended）')
          excludedAccountIds.add(lease.account.id)
          warnings.push(`账号 ${tag} 已被 X 冻结（Suspended），已停用并尝试切换备用号`)
        } else if (res.hitRateLimit) {
          xAccounts.recordRateLimit(lease.account.id, '抓取中触发 HTTP 429 限流')
          excludedAccountIds.add(lease.account.id)
          warnings.push(`账号 ${tag} 触发 429 限流，已进入退避冷却并切换备用号接力`)
        } else if (res.hitAuthExpired) {
          xAccounts.recordExpired(lease.account.id, '登录态已失效或接口返回 401/403')
          excludedAccountIds.add(lease.account.id)
          warnings.push(`账号 ${tag} 登录态已失效，已切换备用号重试`)
        } else if (res.hitSearchRestricted) {
          xAccounts.updateSearchStatus(lease.account.id, 'restricted')
          excludedAccountIds.add(lease.account.id)
          warnings.push(`账号 ${tag} 的 X 搜索接口受限，已尝试切换备用号`)
        } else if (res.fatalError) {
          excludedAccountIds.add(lease.account.id)
          warnings.push(`账号 ${tag} 启动异常：${res.fatalError}`)
        } else {
          if (res.hitSearchOk && res.outcomes.some((o) => o.status === 'ok')) xAccounts.updateSearchStatus(lease.account.id, 'ok')
          xAccounts.recordSuccess(lease.account.id, {
            ...(res.refreshedCookie ? { refreshedCookie: res.refreshedCookie } : {}),
            identity: res.identity,
            weight: Math.max(1, res.outcomes.filter((o) => o.status === 'ok').length)
          })
        }

        for (const failedSource of res.requeueSources) {
          const attempts = retryAttempts.get(failedSource.id) ?? 0
          if (attempts < 2 && !signal?.aborted) {
            retryAttempts.set(failedSource.id, attempts + 1)
            pendingQueue.push(failedSource)
          } else {
            const outcome: XSourceOutcome = {
              sourceId: failedSource.id,
              status: 'failed',
              count: 0,
              error: res.hitAuthExpired ? 'X 登录态已失效' : 'X 账号受限且重试耗尽',
              accountHandle: tag
            }
            sourceOutcomes.push(outcome)
            onProgress?.({ type: 'source_done', source: failedSource, outcome, previewItems: [] })
          }
        }
      } finally {
        lease.release()
      }
    }
  }

  await Promise.all(Array.from({ length: workerSlots }, () => runWorker()))

  while (pendingQueue.length > 0) {
    const leftover = pendingQueue.shift()!
    const diag = xScheduler.diagnoseUnavailable(excludedAccountIds)
    const outcome: XSourceOutcome = {
      sourceId: leftover.id,
      status: 'failed',
      count: 0,
      error: diag.message
    }
    sourceOutcomes.push(outcome)
    onProgress?.({ type: 'source_done', source: leftover, outcome, previewItems: [] })
  }

  if (allCandidates.length === 0 && sourceOutcomes.some((o) => o.status === 'failed')) {
    const diag = xScheduler.diagnoseUnavailable()
    return {
      xStatus: diag.status,
      candidates: [],
      sourceOutcomes,
      warnings: warnings.length > 0 ? warnings : [diag.message],
      usedAccounts: [...usedAccounts]
    }
  }

  if (
    allCandidates.length === 0 &&
    initialEligible.every((a) => a.searchStatus === 'restricted') &&
    enabledSources.every((s) => /\/search\?/i.test(s.url))
  ) {
    const diag = xScheduler.diagnoseUnavailable()
    return { xStatus: diag.status, candidates: [], sourceOutcomes, warnings: [diag.message], usedAccounts: [...usedAccounts] }
  }

  return {
    xStatus: 'ok',
    candidates: allCandidates,
    sourceOutcomes,
    warnings,
    usedAccounts: [...usedAccounts]
  }
}

/**
 * 在纯后台无头模式下遍历已启用的 X 频道：
 * - 若传入多账号池与调度器，自动按角色/负载均衡分发，并在 429 或登录失效时熔断切号接力；
 * - 未传调度器时兼容单账号逻辑，严格以加密凭证库为准，全程无弹窗静默抓取。
 */
export async function captureXHot(options: CaptureXHotOptions): Promise<XCaptureResult> {
  const { dataDir, credentials, loginService, xAccounts, xScheduler, sources, signal, onProgress } =
    options
  const enabledSources = sources.filter(
    (source) => source.enabled && (source.kind === 'x' || source.platform === 'x')
  )

  if (enabledSources.length === 0) {
    return { xStatus: 'skipped', candidates: [], sourceOutcomes: [], warnings: [] }
  }
  if (signal?.aborted) {
    return { xStatus: 'skipped', candidates: [], sourceOutcomes: [], warnings: ['X 抓取已取消'] }
  }

  if (xAccounts && xScheduler) {
    return captureWithSchedulerPool({
      dataDir,
      xAccounts,
      xScheduler,
      enabledSources,
      ...(signal ? { signal } : {}),
      ...(onProgress ? { onProgress } : {})
    })
  }

  // 兼容未传多账号服务的单账号回退路径
  const emitSkipped = (error: string, xStatus: XCaptureStatus, warning: string): XCaptureResult => {
    const sourceOutcomes: XSourceOutcome[] = enabledSources.map((source) => {
      const outcome: XSourceOutcome = { sourceId: source.id, status: 'skipped', count: 0, error }
      onProgress?.({ type: 'source_done', source, outcome, previewItems: [] })
      return outcome
    })
    return { xStatus, candidates: [], sourceOutcomes, warnings: [warning] }
  }

  const savedCookie = credentials.resolveCookie('x')
  if (!savedCookie) {
    return emitSkipped(
      '请先登录 X',
      'auth_required',
      'X 尚未登录，本次仅采集免登录外网公开源；可在工具栏点击「① 登录 X」接入推文热榜'
    )
  }

  if (isProfileBusy('x') || loginService?.hasActiveTask('x')) {
    return emitSkipped('X 正在登录中', 'busy', 'X 登录窗口正在操作中，本次跳过 X 频道')
  }

  const single = await runSourcesOnAccount({
    dataDir,
    accountId: 'default',
    accountTag: 'X 默认账号',
    cookieHeader: savedCookie,
    sources: enabledSources,
    ...(signal ? { signal } : {}),
    ...(onProgress ? { onProgress } : {})
  })

  if (single.refreshedCookie && single.candidates.length > 0) {
    credentials.save('x', { cookie: single.refreshedCookie })
  }

  if (single.candidates.length === 0 && single.hitAuthExpired) {
    return {
      xStatus: 'auth_required',
      candidates: [],
      sourceOutcomes: single.outcomes,
      warnings: [...single.warnings, 'X 登录态已过期或被拦截，请在工具栏点击「① X 账号」重新登录']
    }
  }

  if (single.fatalError || (single.candidates.length === 0 && single.hitRateLimit)) {
    return {
      xStatus: 'failed',
      candidates: [],
      sourceOutcomes: single.outcomes,
      warnings: single.warnings.length > 0 ? single.warnings : [single.fatalError ?? 'X 抓取失败']
    }
  }

  return {
    xStatus: 'ok',
    candidates: single.candidates,
    sourceOutcomes: single.outcomes,
    warnings: single.warnings
  }
}
