import type { XAccountView } from '@goodnews/contracts'
import { isProfileBusy } from '../../infra/net/profile-lock.js'
import { type XAccountService } from './x-accounts.js'
import { xProfileLockKey } from './x-cdp.js'

export type XTaskKind = 'public_scrape' | 'account_bound'

export type XLease = {
  account: XAccountView
  cookie: string
  release: () => void
}

export type XSchedulerUnavailable = {
  status: 'auth_required' | 'busy' | 'failed'
  message: string
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function displayAccountTag(account: XAccountView): string {
  if (account.handle) return `@${account.handle}`
  return account.label || account.id
}

function isCooldownActive(account: XAccountView, nowIso: string): boolean {
  return account.healthStatus === 'cooldown' && Boolean(account.cooldownUntil && account.cooldownUntil > nowIso)
}

/**
 * X 多账号抓取调度器：
 * - 身份绑定任务（同步个人关注、抓个人关注流）严格锁定指定账号，绝不跨号错乱；
 * - 公开检索/热榜/重点博主任务仅分配给健康采集号（必要时主号兜底），按今日频次最少 + 最久未用均衡派发；
 * - 全局限流并保护在借账号不重入。
 */
export class XAccountScheduler {
  private readonly inFlightAccounts = new Set<string>()
  private readonly waiters: Array<() => void> = []

  constructor(
    private readonly accounts: XAccountService,
    private readonly options?: {
      isExternalBusy?: (accountId: string) => boolean
      now?: () => number
    }
  ) {}

  isAccountBusy(accountId: string): boolean {
    if (this.inFlightAccounts.has(accountId)) return true
    if (isProfileBusy(xProfileLockKey(accountId))) return true
    return Boolean(this.options?.isExternalBusy?.(accountId))
  }

  /** 列出当前可用于公开抓取的健康账号，按角色分流与均衡策略排序。 */
  listEligibleForPublicScrape(excludeIds?: Set<string>): XAccountView[] {
    const cfg = this.accounts.getSchedulerConfig()
    const nowIso = new Date(this.nowMs()).toISOString()
    const all = this.accounts.list((id) => this.isAccountBusy(id))

    const eligible = all.filter((acc) => {
      if (!acc.enabled || !acc.hasCookie) return false
      if (excludeIds?.has(acc.id)) return false
      if (acc.busy) return false
      if (acc.healthStatus === 'expired' || acc.healthStatus === 'suspended') return false
      if (isCooldownActive(acc, nowIso)) return false
      return true
    })

    const pool = eligible.filter((acc) => cfg.allowMainFallback || acc.role === 'worker')
    const unrestrictedWorkers = pool.filter(
      (a) => a.role === 'worker' && a.searchStatus !== 'restricted'
    )
    // 仍有可用无受限采集号时，不把主号放进公开抓取候选队列；当无健康采集号时再按层级放行主号兜底
    const scopedPool =
      unrestrictedWorkers.length > 0 ? pool.filter((a) => a.role === 'worker') : pool

    const tierOf = (acc: XAccountView): number =>
      (acc.searchStatus === 'restricted' ? 2 : 0) + (acc.role === 'worker' ? 0 : 1)

    return scopedPool.sort((a, b) => {
      const tierDiff = tierOf(a) - tierOf(b)
      if (tierDiff !== 0) return tierDiff
      if (a.requestsToday !== b.requestsToday) return a.requestsToday - b.requestsToday
      const ta = a.lastUsedAt ? Date.parse(a.lastUsedAt) : 0
      const tb = b.lastUsedAt ? Date.parse(b.lastUsedAt) : 0
      if (ta !== tb) return ta - tb
      return a.createdAt.localeCompare(b.createdAt)
    })
  }

  /** 解释当前为何没有可用公开抓取账号，供 SSE 进度条与页面弹窗展示明确诊断。 */
  diagnoseUnavailable(excludeIds?: Set<string>): XSchedulerUnavailable {
    const all = this.accounts.list((id) => this.isAccountBusy(id))
    const cfg = this.accounts.getSchedulerConfig()
    const loggedIn = all.filter((a) => a.enabled && a.hasCookie)

    if (loggedIn.length === 0) {
      return {
        status: 'auth_required',
        message: '尚未登录任何已启用的 X 账号；请先添加或登录采集号/主号'
      }
    }

    const notExcluded = loggedIn.filter((a) => !excludeIds?.has(a.id))
    const pool = notExcluded.length > 0 ? notExcluded : loggedIn

    const candidatePool = cfg.allowMainFallback
      ? pool
      : pool.some((a) => a.role === 'worker')
        ? pool.filter((a) => a.role === 'worker')
        : pool

    if (candidatePool.every((a) => a.busy)) {
      return {
        status: 'busy',
        message: 'X 账号正在登录或执行其他抓取任务，请稍候重试'
      }
    }

    const suspendedList = candidatePool.filter((a) => a.healthStatus === 'suspended')
    if (suspendedList.length > 0 && suspendedList.length === candidatePool.length) {
      const names = suspendedList.map(displayAccountTag).join('、')
      return {
        status: 'failed',
        message: `X 账号已被官方冻结（${names}），无法继续采集，建议在设置中删除`
      }
    }

    const expiredList = candidatePool.filter((a) => a.healthStatus === 'expired')
    if (expiredList.length + suspendedList.length === candidatePool.length) {
      if (suspendedList.length > 0 && expiredList.length > 0) {
        const sNames = suspendedList.map(displayAccountTag).join('、')
        return {
          status: 'failed',
          message: `X 账号已冻结（${sNames}）且其余账号登录态已失效，无法采集`
        }
      }
      const names = expiredList.map(displayAccountTag).join('、')
      return {
        status: 'auth_required',
        message: `X 账号登录态已失效（${names}），请重新登录或校验 Cookie`
      }
    }

    const nowIso = new Date(this.nowMs()).toISOString()
    const cooling = candidatePool.filter((a) => isCooldownActive(a, nowIso))
    if (
      cooling.length > 0 &&
      cooling.length + expiredList.length + suspendedList.length === candidatePool.length
    ) {
      const earliest = cooling
        .map((a) => a.cooldownUntil)
        .filter((v): v is string => Boolean(v))
        .sort()[0]
      const minsLeft = earliest
        ? Math.max(1, Math.ceil((Date.parse(earliest) - this.nowMs()) / 60_000))
        : 15
      return {
        status: 'failed',
        message: `可用 X 账号均因 429 限流冷却中（约 ${minsLeft} 分钟后自动恢复，或可手动点「恢复」）`
      }
    }

    if (!cfg.allowMainFallback && pool.every((a) => a.role === 'main')) {
      return {
        status: 'failed',
        message: '当前仅配置了主号，且已关闭「主号兜底」；请添加采集号或开启主号兜底'
      }
    }

    if (candidatePool.length > 0 && candidatePool.every((a) => a.searchStatus === 'restricted')) {
      const names = candidatePool.map(displayAccountTag).join('、')
      return {
        status: 'failed',
        message: `当前 X 账号（${names}）搜索权限受限（X 风控限制），请更换正常老号或参考其余渠道结果`
      }
    }

    return {
      status: 'failed',
      message: '暂无可用 X 账号完成本次抓取'
    }
  }

  /**
   * 借用 X 账号会话租约；调用方必须在 `finally` 中执行 `lease.release()` 释放并发名额。
   */
  async acquire(params: {
    taskKind: XTaskKind
    accountId?: string
    excludeIds?: Set<string>
    signal?: AbortSignal
    waitTimeoutMs?: number
  }): Promise<XLease | null> {
    const { taskKind, accountId, excludeIds, signal, waitTimeoutMs = 25_000 } = params

    if (taskKind === 'account_bound') {
      const targetId = accountId ?? this.accounts.resolveDefaultAccountId()
      if (!targetId) {
        throw Object.assign(new Error('尚未配置可用的 X 账号，请先在设置中登录 X'), {
          code: 'AUTH_REQUIRED',
          statusCode: 400
        })
      }
      const target = this.accounts.get(targetId, (id) => this.isAccountBusy(id))
      if (!target) {
        throw Object.assign(new Error('指定的 X 账号不存在'), {
          code: 'NOT_FOUND',
          statusCode: 404
        })
      }
      if (!target.hasCookie) {
        throw Object.assign(
          new Error(`账号 ${displayAccountTag(target)} 尚未保存登录 Cookie，请先登录`),
          { code: 'AUTH_REQUIRED', statusCode: 400 }
        )
      }
      if (target.healthStatus === 'suspended') {
        throw Object.assign(
          new Error(`账号 ${displayAccountTag(target)} 已被 X 官方冻结（Suspended），无法采集`),
          { code: 'ACCOUNT_SUSPENDED', statusCode: 400 }
        )
      }
      if (target.healthStatus === 'expired') {
        throw Object.assign(
          new Error(`账号 ${displayAccountTag(target)} 登录态已失效，请重新登录`),
          { code: 'AUTH_EXPIRED', statusCode: 400 }
        )
      }

      const deadline = this.nowMs() + waitTimeoutMs
      while (true) {
        if (signal?.aborted) return null
        const cfg = this.accounts.getSchedulerConfig()
        const slotFree = this.inFlightAccounts.size < cfg.maxConcurrent
        if (slotFree && !this.isAccountBusy(targetId)) {
          const cookie = this.accounts.resolveCookie(targetId)
          if (!cookie) {
            throw Object.assign(new Error(`账号 ${displayAccountTag(target)} Cookie 无法解密`), {
              code: 'AUTH_REQUIRED',
              statusCode: 400
            })
          }
          return this.createLease(target, cookie)
        }
        if (this.nowMs() >= deadline) {
          throw Object.assign(
            new Error(`账号 ${displayAccountTag(target)} 正被占用，请稍后再试`),
            { code: 'ACCOUNT_BUSY', statusCode: 409 }
          )
        }
        await this.waitForChangeOrTick(Math.min(600, deadline - this.nowMs()), signal)
      }
    }

    const deadline = this.nowMs() + waitTimeoutMs
    while (true) {
      if (signal?.aborted) return null
      const cfg = this.accounts.getSchedulerConfig()
      if (this.inFlightAccounts.size < cfg.maxConcurrent) {
        const candidates = this.listEligibleForPublicScrape(excludeIds)
        for (const candidate of candidates) {
          const cookie = this.accounts.resolveCookie(candidate.id)
          if (cookie) {
            return this.createLease(candidate, cookie)
          }
        }
        // 若全局没有并发占用但依然没有可用账号，立即返回 null 让上层进入诊断，避免无意义等待
        if (this.inFlightAccounts.size === 0) {
          return null
        }
      }
      if (this.nowMs() >= deadline) return null
      await this.waitForChangeOrTick(Math.min(600, deadline - this.nowMs()), signal)
    }
  }

  private createLease(account: XAccountView, cookie: string): XLease {
    this.inFlightAccounts.add(account.id)
    let released = false
    return {
      account,
      cookie,
      release: () => {
        if (released) return
        released = true
        this.inFlightAccounts.delete(account.id)
        this.notifyWaiters()
      }
    }
  }

  private notifyWaiters(): void {
    while (this.waiters.length > 0) {
      const wake = this.waiters.shift()
      wake?.()
    }
  }

  private async waitForChangeOrTick(ms: number, signal?: AbortSignal): Promise<void> {
    if (ms <= 0 || signal?.aborted) return
    await Promise.race([
      new Promise<void>((resolve) => {
        let done = false
        const finish = () => {
          if (done) return
          done = true
          clearTimeout(timer)
          const idx = this.waiters.indexOf(finish)
          if (idx >= 0) this.waiters.splice(idx, 1)
          resolve()
        }
        const timer = setTimeout(finish, ms)
        this.waiters.push(finish)
        signal?.addEventListener('abort', finish, { once: true })
      }),
      delay(ms)
    ])
  }

  private nowMs(): number {
    return this.options?.now ? this.options.now() : Date.now()
  }
}
