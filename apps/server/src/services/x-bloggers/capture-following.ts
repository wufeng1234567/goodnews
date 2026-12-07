import type {
  XBloggerStreamEvent,
  XBloggerTimeRange,
  XFollowingCandidate
} from '@goodnews/contracts'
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
import type { XAccountScheduler } from '../credentials/x-scheduler.js'
import { detectSuspendedApiPayload, isSuspendedUrl } from '../credentials/x-suspension.js'
import {
  parseXBloggerTweets,
  parseXFollowingUsers,
  type ParsedXBloggerTweet,
  type ParsedXFollowingUser
} from '../hot/x-parser.js'
import {
  bloggerTimeCutoffMs,
  delay,
  extractGraphqlOperation,
  filterTweetsByTime,
  isLoginRedirect,
  openXSessionPage
} from './capture-shared.js'

/** 同步指定登录 X 账号的个人关注列表（强制走 `account_bound` 指定号，不跨号乱切）。 */
export async function syncXAccountFollowing(params: {
  dataDir: string
  accountId?: string
  xAccounts: XAccountService
  xScheduler: XAccountScheduler
  maxScrolls?: number
  signal?: AbortSignal
}): Promise<{
  accountId: string
  accountHandle: string | null
  users: Omit<XFollowingCandidate, 'alreadyTracked'>[]
  warnings: string[]
}> {
  const { dataDir, accountId, xAccounts, xScheduler, maxScrolls = 8, signal } = params
  const lease = await xScheduler.acquire({
    taskKind: 'account_bound',
    ...(accountId ? { accountId } : {}),
    ...(signal ? { signal } : {})
  })
  if (!lease) {
    throw new Error('同步关注列表已取消')
  }

  try {
    return await withProfileLock(xProfileLockKey(lease.account.id), async () => {
      let session: SilentXCaptureSession | null = null
      let page: Page | null = null
      let capturedIdentity: XIdentitySnapshot = {}

      try {
        const opened = await openXSessionPage(dataDir, lease.account.id, lease.cookie)
        session = opened.session
        page = opened.page

        const collected = new Map<string, ParsedXFollowingUser>()
        const pendingReads: Array<Promise<void>> = []
        let blockedStatus: number | null = null
        let sawFollowingPayload = false
        let suspendedErr: string | null = null

        const checkPayloadSuspension = (payload: unknown) => {
          const hit = detectSuspendedApiPayload(payload)
          if (hit && !suspendedErr) suspendedErr = hit
        }

        const onResponse = (res: Response) => {
          const url = res.url()
          if (!url.includes('/i/api/')) return
          const status = res.status()
          if (status === 429) {
            blockedStatus = 429
            return
          }
          if (status === 401 || status === 403) {
            if (blockedStatus === null) blockedStatus = status
            if (status === 403) pendingReads.push(res.json().then(checkPayloadSuspension).catch(() => undefined))
            return
          }
          if (status < 200 || status >= 300) return

          if (/Viewer|verify_credentials/i.test(url)) {
            pendingReads.push(
              res
                .json()
                .then((payload) => {
                  checkPayloadSuspension(payload)
                  const idSnap = extractXIdentityFromGraphql(payload)
                  if (idSnap) capturedIdentity = mergeXIdentity(capturedIdentity, idSnap)
                })
                .catch(() => undefined)
            )
          }

          if (!url.includes('/i/api/graphql/')) return
          const opName = extractGraphqlOperation(url)
          if (opName !== 'Following') return

          pendingReads.push(
            res
              .json()
              .then((payload) => {
                sawFollowingPayload = true
                for (const u of parseXFollowingUsers(payload)) {
                  const key = u.handle.toLowerCase()
                  if (!collected.has(key)) collected.set(key, u)
                }
              })
              .catch(() => undefined)
          )
        }

        page.on('response', onResponse)
        const warnings: string[] = []
        try {
          await page.goto('https://x.com/following', {
            waitUntil: 'domcontentloaded',
            timeout: 25_000
          })

          const deadline = Date.now() + 12_000
          while (Date.now() < deadline) {
            if (signal?.aborted || isLoginRedirect(page.url()) || isSuspendedUrl(page.url()) || Boolean(suspendedErr) || blockedStatus !== null) break
            if (sawFollowingPayload && collected.size > 0) break
            await delay(350)
          }
          await Promise.allSettled(pendingReads)

          if (isSuspendedUrl(page.url()) && !suspendedErr) {
            suspendedErr = '账号已被 X 官方冻结（Suspended），无法同步关注列表'
          }
          if (suspendedErr) {
            xAccounts.recordSuspended(lease.account.id, suspendedErr)
            throw new Error(suspendedErr)
          }
          if (isLoginRedirect(page.url()) || blockedStatus === 401 || blockedStatus === 403) {
            xAccounts.recordExpired(lease.account.id, '同步关注页登录态失效或被拒绝')
            throw new Error(`账号 @${lease.account.handle ?? lease.account.label} 登录态已失效，请重新登录`)
          }
          if (blockedStatus === 429) {
            xAccounts.recordRateLimit(lease.account.id, '同步关注列表触发 429 限流')
            throw new Error(`账号 @${lease.account.handle ?? lease.account.label} 触发 429 限流，请稍后再试`)
          }

          let idleRounds = 0
          for (let round = 0; round < maxScrolls; round += 1) {
            if (signal?.aborted || collected.size >= 250 || blockedStatus !== null) break
            const before = collected.size
            await page
              .evaluate(() => {
                const scope = globalThis as unknown as { scrollBy?: (x: number, y: number) => void }
                scope.scrollBy?.(0, 1400)
              })
              .catch(() => undefined)
            await delay(1_200)
            await Promise.allSettled(pendingReads)
            if (collected.size === before) {
              idleRounds += 1
              if (idleRounds >= 2) break
            } else {
              idleRounds = 0
            }
          }

          await Promise.allSettled(pendingReads)
          const latestCookie = await extractXCookieHeader(session.context).catch(() => null)
          xAccounts.recordSuccess(lease.account.id, {
            ...(latestCookie && hasValidXCookieSnapshot(latestCookie)
              ? { refreshedCookie: latestCookie.cookieHeader }
              : {}),
            identity: capturedIdentity,
            weight: 1
          })

          if (collected.size === 0) {
            warnings.push('未抓到关注博主数据，可能该账号暂无关注或页面加载被限制')
          }

          return {
            accountId: lease.account.id,
            accountHandle: capturedIdentity.handle ?? lease.account.handle ?? null,
            users: [...collected.values()],
            warnings
          }
        } finally {
          page.off('response', onResponse)
        }
      } finally {
        await page?.close().catch(() => undefined)
        await session?.close().catch(() => undefined)
      }
    })
  } finally {
    lease.release()
  }
}

/** 抓取指定登录号 X 首页的「正在关注（Following）」时间线。 */
export async function captureXFollowingTimeline(params: {
  dataDir: string
  accountId?: string
  xAccounts: XAccountService
  xScheduler: XAccountScheduler
  timeRange: XBloggerTimeRange
  includeRetweets?: boolean
  includeReplies?: boolean
  signal?: AbortSignal
  onBatch?: (ev: Extract<XBloggerStreamEvent, { type: 'batch_start' | 'batch_done' }>) => void
}): Promise<{
  accountId: string
  accountHandle: string | null
  tweets: ParsedXBloggerTweet[]
  warnings: string[]
}> {
  const {
    dataDir,
    accountId,
    xAccounts,
    xScheduler,
    timeRange,
    includeRetweets = false,
    includeReplies = false,
    signal,
    onBatch
  } = params

  const lease = await xScheduler.acquire({
    taskKind: 'account_bound',
    ...(accountId ? { accountId } : {}),
    ...(signal ? { signal } : {})
  })
  if (!lease) {
    throw new Error('抓取关注流已取消')
  }

  const tag = lease.account.handle ? `@${lease.account.handle}` : lease.account.label
  const batchId = `following-${lease.account.id}`
  onBatch?.({
    type: 'batch_start',
    batchId,
    label: `个人关注流（${tag}）`,
    accountHandle: lease.account.handle,
    handles: []
  })

  try {
    return await withProfileLock(xProfileLockKey(lease.account.id), async () => {
      let session: SilentXCaptureSession | null = null
      let page: Page | null = null
      let capturedIdentity: XIdentitySnapshot = {}

      try {
        const opened = await openXSessionPage(dataDir, lease.account.id, lease.cookie)
        session = opened.session
        page = opened.page

        const tweetsByUrl = new Map<string, ParsedXBloggerTweet>()
        const pendingReads: Array<Promise<void>> = []
        let acceptFollowingFeed = false
        let sawHomeLatest = false
        let blockedStatus: number | null = null

        const onResponse = (res: Response) => {
          const url = res.url()
          if (!url.includes('/i/api/')) return
          const status = res.status()
          if (status === 429) {
            blockedStatus = 429
            return
          }
          if (status === 401 || status === 403) {
            if (blockedStatus === null) blockedStatus = status
            return
          }
          if (status < 200 || status >= 300) return

          if (/Viewer|verify_credentials/i.test(url)) {
            pendingReads.push(
              res
                .json()
                .then((payload) => {
                  const idSnap = extractXIdentityFromGraphql(payload)
                  if (idSnap) capturedIdentity = mergeXIdentity(capturedIdentity, idSnap)
                })
                .catch(() => undefined)
            )
          }

          if (!url.includes('/i/api/graphql/')) return
          const opName = extractGraphqlOperation(url)
          if (opName !== 'HomeLatestTimeline' && (!acceptFollowingFeed || opName !== 'HomeTimeline')) {
            return
          }

          pendingReads.push(
            res
              .json()
              .then((payload) => {
                if (opName === 'HomeLatestTimeline') sawHomeLatest = true
                for (const t of parseXBloggerTweets(opName, payload, {
                  includeRetweets,
                  includeReplies
                })) {
                  if (!tweetsByUrl.has(t.url)) tweetsByUrl.set(t.url, t)
                }
              })
              .catch(() => undefined)
          )
        }

        page.on('response', onResponse)
        const warnings: string[] = []
        try {
          await page.goto('https://x.com/home', { waitUntil: 'domcontentloaded', timeout: 25_000 })
          await page.waitForSelector('[role="tab"]', { timeout: 10_000 }).catch(() => undefined)

          if (isLoginRedirect(page.url()) || blockedStatus === 401 || blockedStatus === 403) {
            xAccounts.recordExpired(lease.account.id, '访问 X 首页时登录态已失效')
            throw new Error(`账号 ${tag} 登录态已失效，请重新登录`)
          }

          const tab = page
            .locator('[role="tab"]')
            .filter({ hasText: /Following|正在关注/i })
            .first()
          if (await tab.isVisible().catch(() => false)) {
            acceptFollowingFeed = true
            await tab.click().catch(() => undefined)
          } else {
            warnings.push('未定位到「正在关注」标签页，已等待默认关注时间线接口')
          }

          const deadline = Date.now() + 10_000
          while (Date.now() < deadline) {
            if (signal?.aborted || isLoginRedirect(page.url()) || isSuspendedUrl(page.url()) || blockedStatus !== null) break
            if (sawHomeLatest && tweetsByUrl.size > 0) break
            await delay(350)
          }

          if (isSuspendedUrl(page.url())) {
            const msg = `账号 ${tag} 已被 X 冻结（Suspended），无法抓取个人关注流`
            xAccounts.recordSuspended(lease.account.id, msg)
            throw new Error(msg)
          }

          const cutoffMs = bloggerTimeCutoffMs(timeRange)
          let idleRounds = 0
          for (let round = 0; round < 5; round += 1) {
            if (signal?.aborted || blockedStatus !== null) break
            const before = tweetsByUrl.size
            await page
              .evaluate(() => {
                const scope = globalThis as unknown as { scrollBy?: (x: number, y: number) => void }
                scope.scrollBy?.(0, 1200)
              })
              .catch(() => undefined)
            await delay(1_400)
            await Promise.allSettled(pendingReads)

            const all = [...tweetsByUrl.values()]
            const hasOlder = all.some(
              (item) => item.publishedAt && Date.parse(item.publishedAt) < cutoffMs
            )
            if (hasOlder) break
            if (tweetsByUrl.size === before) {
              idleRounds += 1
              if (idleRounds >= 2) break
            } else {
              idleRounds = 0
            }
          }

          await Promise.allSettled(pendingReads)
          if (blockedStatus === 429 && tweetsByUrl.size === 0) {
            xAccounts.recordRateLimit(lease.account.id, '抓取个人关注流触发 429 限流')
            throw new Error(`账号 ${tag} 触发 429 限流，请冷却后重试`)
          }

          const filtered = filterTweetsByTime([...tweetsByUrl.values()], cutoffMs)
          const latestCookie = await extractXCookieHeader(session.context).catch(() => null)
          xAccounts.recordSuccess(lease.account.id, {
            ...(latestCookie && hasValidXCookieSnapshot(latestCookie)
              ? { refreshedCookie: latestCookie.cookieHeader }
              : {}),
            identity: capturedIdentity,
            weight: 1
          })

          onBatch?.({
            type: 'batch_done',
            batchId,
            label: `个人关注流（${tag}）`,
            accountHandle: capturedIdentity.handle ?? lease.account.handle,
            status: 'ok',
            count: filtered.length
          })

          return {
            accountId: lease.account.id,
            accountHandle: capturedIdentity.handle ?? lease.account.handle ?? null,
            tweets: filtered,
            warnings
          }
        } catch (err) {
          onBatch?.({
            type: 'batch_done',
            batchId,
            label: `个人关注流（${tag}）`,
            accountHandle: lease.account.handle,
            status: 'failed',
            count: 0,
            error: err instanceof Error ? err.message : '抓取失败'
          })
          throw err
        } finally {
          page.off('response', onResponse)
        }
      } finally {
        await page?.close().catch(() => undefined)
        await session?.close().catch(() => undefined)
      }
    })
  } finally {
    lease.release()
  }
}
