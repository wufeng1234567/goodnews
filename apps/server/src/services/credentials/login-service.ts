import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import type { BrowserContext, Page, chromium as PlaywrightChromium } from 'playwright-core'
import type { PlatformCredentialService, PlatformName } from './platform-credentials.js'
import type { PlatformAccountService } from './platform-accounts.js'
import {
  extractIdentityFromCookie,
  isSocialAccountPlatform,
  resolvePlatformProfileDir,
  verifyPlatformSession,
  type PlatformIdentitySnapshot
} from './platform-identity.js'
import type { XAccountService } from './x-accounts.js'
import { runXBrowserLogin, type HumanInterventionReason } from './x-login.js'

export type { HumanInterventionReason }

export type LoginStatus =
  | 'pending'
  | 'needs_human'
  | 'success'
  | 'failed'
  | 'cancelled'
  | 'timeout'

export type LoginView = {
  loginId: string
  platform: PlatformName
  accountId?: string
  status: LoginStatus
  humanReason?: HumanInterventionReason
  message: string
  createdAt: number
}

export type PlatformLoginView = LoginView

type XhsState = {
  hasUserInfo: boolean
  guest: boolean | null
  hasUserId: boolean
  hasNickname: boolean
  identity?: PlatformIdentitySnapshot
}

type LoginTask = LoginView & {
  context?: BrowserContext
  page?: Page
  xhsBaseline?: string
  xhsCheckedSession?: string
  abortController?: AbortController
  wakeWaiter?: () => void
  onPollCompleted?: () => void
}

const LOGIN_URLS: Record<PlatformName, string> = {
  bilibili: 'https://passport.bilibili.com/login',
  douyin: 'https://www.douyin.com/',
  xiaohongshu: 'https://www.xiaohongshu.com/login',
  taobao: 'https://login.taobao.com/member/login.jhtml?style=mini&newMini2=true',
  jd: 'https://passport.jd.com/new/login.aspx',
  x: 'https://x.com/i/flow/login'
}

const COOKIE_URLS: Record<PlatformName, string> = {
  bilibili: 'https://www.bilibili.com',
  douyin: 'https://www.douyin.com',
  xiaohongshu: 'https://www.xiaohongshu.com',
  taobao: 'https://www.taobao.com',
  jd: 'https://www.jd.com',
  x: 'https://x.com'
}

const MULTI_COOKIE_URLS: Partial<Record<PlatformName, string[]>> = {
  taobao: ['https://www.taobao.com', 'https://www.tmall.com', 'https://h5api.m.tmall.com'],
  jd: ['https://www.jd.com', 'https://item.jd.com', 'https://club.jd.com']
}

const XHS_HOME = 'https://www.xiaohongshu.com/explore'
const LOGIN_TIMEOUT_MS = 5 * 60_000
const POLL_INTERVAL_MS = 2_000
const EMPTY_XHS_STATE: XhsState = {
  hasUserInfo: false,
  guest: null,
  hasUserId: false,
  hasNickname: false
}

function isClosedBrowserError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? '')
  return /Target page, context or browser has been closed|Browser has been closed|Execution context was destroyed/i.test(
    msg
  )
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function cookieHeader(cookies: Array<{ name: string; value: string }>): string {
  return cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; ')
}

export class PlatformLoginService {
  private readonly tasks = new Map<string, LoginTask>()

  constructor(
    private readonly credentials: PlatformCredentialService,
    private readonly dataDir: string,
    private readonly xAccounts?: XAccountService,
    private readonly platformAccounts?: PlatformAccountService
  ) {}

  start(platform: PlatformName, options?: { accountId?: string }): LoginView {
    let targetAccountId: string | undefined
    if (platform === 'x') {
      const requested = options?.accountId?.trim()
      if (requested) {
        targetAccountId = requested
      } else if (this.xAccounts) {
        const existingDefault = this.xAccounts.resolveDefaultAccountId()
        targetAccountId = existingDefault ?? this.xAccounts.create({ label: '默认账号', role: 'main', isDefault: true }).id
      } else {
        targetAccountId = 'default'
      }
    } else if (isSocialAccountPlatform(platform) && this.platformAccounts) {
      const requested = options?.accountId?.trim()
      if (requested) {
        targetAccountId = requested
      } else {
        const existingDefault = this.platformAccounts.list(platform)[0]
        targetAccountId =
          existingDefault?.id ??
          this.platformAccounts.create({ platform, label: '默认账号', role: 'main', isDefault: true }).id
      }
    }

    const running = [...this.tasks.values()].find(
      (task) =>
        task.platform === platform &&
        (!targetAccountId || task.accountId === targetAccountId) &&
        (task.status === 'pending' || task.status === 'needs_human')
    )
    if (running) return this.view(running)

    this.prune()

    const id = randomUUID()
    const task: LoginTask = {
      loginId: id,
      platform,
      ...(targetAccountId ? { accountId: targetAccountId } : {}),
      status: 'pending',
      message:
        platform === 'xiaohongshu'
          ? '请在弹出的浏览器中登录；只有确认账号登录成功才会保存，游客会话不会保存'
          : platform === 'x'
            ? '正在连接 Chrome 并尝试登录 X，如遇人机校验将提示人工接管…'
            : '请在弹出的浏览器中完成登录，成功后自动保存登录态',
      createdAt: Date.now(),
      abortController: new AbortController()
    }
    this.tasks.set(id, task)
    if (platform === 'x') {
      void this.runX(task)
    } else {
      void this.run(task)
    }
    return this.view(task)
  }

  get(loginId: string): LoginView | null {
    const task = this.tasks.get(loginId)
    return task ? this.view(task) : null
  }

  /** 查询指定平台（及可选 X 账号）是否正处于打开浏览器登录窗口中。 */
  hasActiveTask(platform: PlatformName, accountId?: string): boolean {
    return this.getActiveTask(platform, accountId) !== null
  }

  /** 获取指定平台（及可选 X 账号）正在进行的登录任务视图，供前端同步进度与人工接管状态。 */
  getActiveTask(platform: PlatformName, accountId?: string): LoginView | null {
    const found = [...this.tasks.values()].find(
      (task) =>
        task.platform === platform &&
        (!accountId || task.accountId === accountId) &&
        (task.status === 'pending' || task.status === 'needs_human')
    )
    return found ? this.view(found) : null
  }

  /** 触发立即复检 X 登录态（供用户完成人机验证后点击“我已完成验证”调用）。 */
  async resume(loginId: string): Promise<LoginView | null> {
    const task = this.tasks.get(loginId)
    if (!task) return null
    if (task.status !== 'pending' && task.status !== 'needs_human') {
      return this.view(task)
    }

    if (task.wakeWaiter) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 2_500)
        task.onPollCompleted = () => {
          clearTimeout(timer)
          resolve()
        }
        task.wakeWaiter?.()
      })
      task.onPollCompleted = undefined
    }
    return this.view(task)
  }

  cancel(loginId: string): boolean {
    const task = this.tasks.get(loginId)
    if (!task || (task.status !== 'pending' && task.status !== 'needs_human')) return false
    task.status = 'cancelled'
    task.message = '已取消登录'
    task.abortController?.abort()
    task.wakeWaiter?.()
    task.onPollCompleted?.()
    void task.context?.close().catch(() => undefined)
    return true
  }

  private prune(): void {
    const cutoff = Date.now() - 30 * 60_000
    for (const [id, task] of this.tasks) {
      if (
        task.status !== 'pending' &&
        task.status !== 'needs_human' &&
        task.createdAt < cutoff
      ) {
        this.tasks.delete(id)
      }
    }
  }

  private view(task: LoginTask): LoginView {
    return {
      loginId: task.loginId,
      platform: task.platform,
      ...(task.accountId ? { accountId: task.accountId } : {}),
      status: task.status,
      ...(task.humanReason ? { humanReason: task.humanReason } : {}),
      message: task.message,
      createdAt: task.createdAt
    }
  }

  private async runX(task: LoginTask): Promise<void> {
    const signal = task.abortController?.signal ?? new AbortController().signal
    const accountId = task.accountId ?? 'default'
    await runXBrowserLogin({
      dataDir: this.dataDir,
      credentials: this.credentials,
      accountId,
      ...(this.xAccounts ? { resolveAutoAuth: () => this.xAccounts!.resolveAutoAuth(accountId) } : {}),
      task,
      signal,
      waitForResumeTick: async (ms) => {
        task.onPollCompleted?.()
        await new Promise<void>((resolve) => {
          let settled = false
          const finish = () => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            signal.removeEventListener('abort', finish)
            if (task.wakeWaiter === finish) task.wakeWaiter = undefined
            resolve()
          }
          const timer = setTimeout(finish, ms)
          task.wakeWaiter = finish
          signal.addEventListener('abort', finish, { once: true })
        })
      },
      onConfirmed: (cookie, identity) => {
        if (task.status === 'cancelled') return
        if (this.xAccounts && this.xAccounts.get(accountId)) {
          this.xAccounts.saveCookie(accountId, cookie, identity)
        } else {
          this.credentials.save('x', { cookie })
          this.xAccounts?.syncFromLegacyX()
        }
        task.status = 'success'
        task.humanReason = undefined
        const handleNote = identity?.handle ? `（@${identity.handle}）` : ''
        task.message = `X 登录成功${handleNote}，Cookie 已加密保存`
        task.onPollCompleted?.()
      },
      onCancelled: (message) => {
        if (task.status === 'cancelled') return
        task.status = 'cancelled'
        task.humanReason = undefined
        task.message = message
        task.onPollCompleted?.()
      },
      onTimeout: (message) => {
        if (task.status === 'cancelled') return
        task.status = 'timeout'
        task.message = message
        task.onPollCompleted?.()
      },
      onFailed: (message) => {
        if (task.status === 'cancelled') return
        task.status = 'failed'
        task.message = message
        task.onPollCompleted?.()
      }
    })
  }

  private async run(task: LoginTask): Promise<void> {
    try {
      const { chromium } = await import('playwright-core')
      const context = await this.launch(chromium, task.platform, task.accountId)
      task.context = context

      const page = context.pages()[0] ?? (await context.newPage())
      task.page = page
      await page
        .goto(LOGIN_URLS[task.platform], { waitUntil: 'domcontentloaded', timeout: 30_000 })
        .catch(() => undefined)

      const started = Date.now()
      while (Date.now() - started < LOGIN_TIMEOUT_MS) {
        if (task.status === 'cancelled') return
        if (page.isClosed()) {
          task.status = 'cancelled'
          task.message = '已关闭登录窗口，登录已取消'
          return
        }

        const result = await this.checkLoggedIn(task)
        if (result.confirmed && result.cookie) {
          let identity: PlatformIdentitySnapshot | undefined = result.identity
          if (isSocialAccountPlatform(task.platform)) {
            const fromCookie = extractIdentityFromCookie(task.platform, result.cookie)
            let fromVerify: PlatformIdentitySnapshot | undefined
            if (process.env.NODE_ENV !== 'test') {
              const verified = await verifyPlatformSession(task.platform, result.cookie, {
                signal: AbortSignal.timeout(5_000)
              }).catch(() => null)
              fromVerify = verified?.identity
            }
            identity = {
              ...(fromCookie.nickname || result.identity?.nickname || fromVerify?.nickname
                ? { nickname: fromVerify?.nickname || result.identity?.nickname || fromCookie.nickname }
                : {}),
              ...(fromCookie.handle || result.identity?.handle || fromVerify?.handle
                ? { handle: fromVerify?.handle || result.identity?.handle || fromCookie.handle }
                : {}),
              ...(fromCookie.accountUid || result.identity?.accountUid || fromVerify?.accountUid
                ? { accountUid: fromVerify?.accountUid || result.identity?.accountUid || fromCookie.accountUid }
                : {}),
              ...(result.identity?.avatarUrl || fromVerify?.avatarUrl
                ? { avatarUrl: fromVerify?.avatarUrl || result.identity?.avatarUrl }
                : {}),
              loginMeta: {
                ...(fromCookie.loginMeta ?? {}),
                ...(result.identity?.loginMeta ?? {}),
                ...(fromVerify?.loginMeta ?? {})
              }
            }
          }
          if (
            isSocialAccountPlatform(task.platform) &&
            this.platformAccounts &&
            task.accountId &&
            this.platformAccounts.get(task.accountId)
          ) {
            this.platformAccounts.saveCookie(task.accountId, result.cookie, {
              ...(identity ? { identity } : {}),
              markLoggedIn: true
            })
          } else {
            this.credentials.save(task.platform, { cookie: result.cookie })
          }
          const display = identity?.nickname || identity?.handle || identity?.accountUid
          task.status = 'success'
          task.message = display
            ? `登录成功（${display}），Cookie 与账号信息已保存`
            : '登录成功，Cookie 已加密保存'
          return
        }

        await delay(POLL_INTERVAL_MS)
      }

      task.status = 'timeout'
      task.message =
        task.platform === 'xiaohongshu'
          ? '登录超时：未确认到账号登录态（游客会话不会保存）。请确认页面右上角显示你的账号后重试'
          : '登录超时，未捕获到有效登录态，请重试'
    } catch (error) {
      if (task.status === 'cancelled') return
      if (isClosedBrowserError(error)) {
        task.status = 'cancelled'
        task.message = '已关闭登录窗口，登录已取消'
        return
      }
      task.status = 'failed'
      task.message = error instanceof Error ? error.message : '登录窗口启动失败'
    } finally {
      await task.context?.close().catch(() => undefined)
      task.context = undefined
      task.page = undefined
    }
  }

  private async launch(
    chromium: typeof PlaywrightChromium,
    platform: PlatformName,
    accountId?: string
  ): Promise<BrowserContext> {
    const userDataDir = isSocialAccountPlatform(platform)
      ? resolvePlatformProfileDir(this.dataDir, platform, accountId)
      : resolve(this.dataDir, 'browser-profiles', platform)
    mkdirSync(userDataDir, { recursive: true })
    const channels = ['chrome', 'msedge'] as const
    let lastError: unknown = null

    for (const channel of channels) {
      try {
        return await chromium.launchPersistentContext(userDataDir, {
          headless: false,
          channel,
          viewport: { width: 1280, height: 860 },
          args: [
            '--profile-directory=Default',
            '--disable-features=ProfilePickerOnStartup',
            '--no-first-run',
            '--no-default-browser-check'
          ]
        })
      } catch (error) {
        lastError = error
      }
    }

    throw new Error(
      `未找到可用的 Chrome 或 Edge，无法打开登录窗口${lastError instanceof Error ? `：${lastError.message}` : ''}`
    )
  }

  private async checkLoggedIn(
    task: LoginTask
  ): Promise<{ confirmed: boolean; cookie?: string; identity?: PlatformIdentitySnapshot }> {
    const context = task.context
    if (!context) return { confirmed: false }

    const multiUrls = MULTI_COOKIE_URLS[task.platform]
    const rawCookies = multiUrls
      ? await context.cookies(multiUrls)
      : await context.cookies(COOKIE_URLS[task.platform])
    const map = new Map<string, string>()
    for (const cookie of rawCookies) {
      if (cookie.name && cookie.value) map.set(cookie.name, cookie.value)
    }
    const cookies = [...map.entries()].map(([name, value]) => ({ name, value }))

    if (task.platform === 'bilibili') {
      const sess = map.get('SESSDATA')
      const uid = map.get('DedeUserID')
      if (sess && sess.length > 10 && uid) {
        return { confirmed: true, cookie: cookieHeader(cookies) }
      }
      return { confirmed: false }
    }

    if (task.platform === 'douyin') {
      const session = map.get('sessionid') ?? map.get('sessionid_ss')
      // 游客只有 ttwid/msToken，没有 sessionid
      if (session && session.length > 10) {
        const info = await task.page
          ?.evaluate(async () => {
            try {
              const r = await fetch('/passport/web/account/info/?aid=6383', { credentials: 'include' })
              return r.ok ? ((await r.json()) as { message?: string; data?: Record<string, unknown> }) : null
            } catch {
              return null
            }
          })
          .catch(() => null)
        const data = info?.message === 'success' ? info.data : undefined
        const nickname =
          typeof data?.screen_name === 'string' && data.screen_name
            ? data.screen_name
            : typeof data?.name === 'string' && data.name
              ? data.name
              : null
        const uidRaw = data?.user_id_str ?? data?.user_id ?? data?.uid
        const accountUid = uidRaw !== undefined && uidRaw !== null && String(uidRaw) ? String(uidRaw) : null
        const secUid = typeof data?.sec_user_id === 'string' && data.sec_user_id ? data.sec_user_id : null
        const avatar = typeof data?.avatar_url === 'string' && data.avatar_url ? data.avatar_url : null
        const mobile = typeof data?.mobile === 'string' && data.mobile ? data.mobile : undefined
        return {
          confirmed: true,
          cookie: cookieHeader(cookies),
          identity: {
            ...(nickname ? { nickname } : {}),
            ...(accountUid ? { accountUid } : {}),
            ...(secUid ? { handle: secUid } : {}),
            ...(avatar ? { avatarUrl: avatar } : {}),
            ...(mobile ? { loginMeta: { mobile } } : {})
          }
        }
      }
      return { confirmed: false }
    }

    if (task.platform === 'taobao') {
      const hasUser = [map.get('unb'), map.get('lgc'), map.get('_nk_'), map.get('tracknick')].some(
        (v) => Boolean(v && v.trim().length > 0)
      )
      const hasSession = [map.get('cookie2'), map.get('_tb_token_'), map.get('sgcookie')].some(
        (v) => Boolean(v && v.trim().length >= 6)
      )
      if (hasUser && hasSession) {
        return { confirmed: true, cookie: cookieHeader(cookies) }
      }
      return { confirmed: false }
    }

    if (task.platform === 'jd') {
      const ptKey = map.get('pt_key')?.trim() ?? ''
      const ptPin = map.get('pt_pin')?.trim() ?? ''
      const thor = map.get('thor')?.trim() ?? ''
      const hasJdUser = [map.get('pin'), map.get('unick'), map.get('pt_pin')].some((v) =>
        Boolean(v && v.trim().length > 0)
      )
      if ((ptKey.length >= 10 && ptPin.length > 0) || (thor.length > 0 && hasJdUser)) {
        return { confirmed: true, cookie: cookieHeader(cookies) }
      }
      return { confirmed: false }
    }

    if (task.platform === 'x') {
      return { confirmed: false }
    }

    return this.checkXiaohongshu(task, cookies, map)
  }

  private async checkXiaohongshu(
    task: LoginTask,
    cookies: Array<{ name: string; value: string }>,
    map: Map<string, string>
  ): Promise<{ confirmed: boolean; cookie?: string; identity?: PlatformIdentitySnapshot }> {
    const session = map.get('web_session') ?? map.get('sns_web_session')
    // 游客也会写入 web_session，因此它只能作为“登录动作发生”的信号，不能作为登录证据
    if (!session || session.length < 10) return { confirmed: false }

    const current = await this.readXhsState(task)
    if (this.isXhsConfirmed(current)) {
      return {
        confirmed: true,
        cookie: cookieHeader(cookies),
        ...(current.identity ? { identity: current.identity } : {})
      }
    }

    if (task.xhsBaseline === undefined) {
      task.xhsBaseline = session
      return { confirmed: false }
    }

    const url = task.page?.url() ?? ''
    const leftLoginPage = url.length > 0 && !url.includes('/login')
    const sessionChanged = session !== task.xhsBaseline
    const needsProbe = sessionChanged || (leftLoginPage && task.xhsCheckedSession === undefined)

    // 每次 cookie 变化只强制刷新一次，避免反复跳转打断用户操作
    if (!needsProbe || task.xhsCheckedSession === session) return { confirmed: false }

    task.xhsCheckedSession = session
    task.message = '检测到登录动作，正在确认账号状态…'
    await task.page
      ?.goto(XHS_HOME, { waitUntil: 'domcontentloaded', timeout: 20_000 })
      .catch(() => undefined)

    const refreshed = await this.readXhsState(task)
    if (this.isXhsConfirmed(refreshed)) {
      return {
        confirmed: true,
        cookie: cookieHeader(cookies),
        ...(refreshed.identity ? { identity: refreshed.identity } : {})
      }
    }

    if (refreshed.hasUserInfo && refreshed.guest === true) {
      task.message = '当前仍为游客状态，请在页面右上角完成账号登录'
    }
    return { confirmed: false }
  }

  private async readXhsState(task: LoginTask): Promise<XhsState> {
    const probe = await task.page
      ?.evaluate(() => {
        type Info = {
          guest?: unknown
          userId?: unknown
          user_id?: unknown
          redId?: unknown
          red_id?: unknown
          nickname?: unknown
          images?: unknown
          imageb?: unknown
          __v_isRef?: unknown
          _rawValue?: unknown
          _value?: unknown
        }
        const scope = globalThis as unknown as {
          __INITIAL_STATE__?: { user?: { userInfo?: Info } }
        }
        const info = scope.__INITIAL_STATE__?.user?.userInfo
        // 小红书可能把 userInfo 包成 Vue ref，真实数据在 _rawValue/_value
        const source = (info?.__v_isRef ? (info._rawValue ?? info._value) : info) as
          | Info
          | undefined

        const userId =
          typeof source?.userId === 'string' && source.userId
            ? source.userId
            : typeof source?.user_id === 'string' && source.user_id
              ? source.user_id
              : null
        const redId =
          typeof source?.redId === 'string' && source.redId
            ? source.redId
            : typeof source?.red_id === 'string' && source.red_id
              ? source.red_id
              : null
        const avatar =
          typeof source?.images === 'string' && source.images
            ? source.images
            : typeof source?.imageb === 'string' && source.imageb
              ? source.imageb
              : null

        return {
          hasInfo: Boolean(source) && typeof source === 'object' && Object.keys(source).length > 0,
          guest: typeof source?.guest === 'boolean' ? source.guest : null,
          userId,
          redId,
          avatar,
          nickname:
            typeof source?.nickname === 'string' && source.nickname ? source.nickname : null
        }
      })
      .catch(() => null)

    if (!probe) return EMPTY_XHS_STATE

    return {
      hasUserInfo: probe.hasInfo,
      guest: probe.guest,
      hasUserId: Boolean(probe.userId),
      hasNickname: Boolean(probe.nickname),
      identity: {
        ...(probe.nickname ? { nickname: probe.nickname } : {}),
        ...(probe.userId ? { accountUid: probe.userId } : {}),
        ...(probe.redId ? { handle: probe.redId } : {}),
        ...(probe.avatar ? { avatarUrl: probe.avatar } : {}),
        ...(probe.guest === false
          ? { loginMeta: { guest: false, ...(probe.redId ? { redId: probe.redId } : {}) } }
          : {})
      }
    }
  }

  private isXhsConfirmed(state: XhsState): boolean {
    // 必须显式确认非游客状态，且能拿到账号标识；缺任何一项都不保存
    return state.hasUserInfo && state.guest === false && (state.hasUserId || state.hasNickname)
  }
}
