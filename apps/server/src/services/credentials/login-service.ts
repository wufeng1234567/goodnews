import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { BrowserContext, Page, chromium as PlaywrightChromium } from 'playwright-core'
import type { PlatformCredentialService, PlatformName } from './platform-credentials.js'

export type LoginStatus = 'pending' | 'success' | 'failed' | 'cancelled' | 'timeout'

export type LoginView = {
  loginId: string
  platform: PlatformName
  status: LoginStatus
  message: string
  createdAt: number
}

export type PlatformLoginView = LoginView

type XhsState = {
  hasUserInfo: boolean
  guest: boolean | null
  hasUserId: boolean
  hasNickname: boolean
}

type LoginTask = LoginView & {
  context?: BrowserContext
  page?: Page
  xhsBaseline?: string
  xhsCheckedSession?: string
}

const LOGIN_URLS: Record<PlatformName, string> = {
  bilibili: 'https://passport.bilibili.com/login',
  douyin: 'https://www.douyin.com/',
  xiaohongshu: 'https://www.xiaohongshu.com/login'
}

const COOKIE_URLS: Record<PlatformName, string> = {
  bilibili: 'https://www.bilibili.com',
  douyin: 'https://www.douyin.com',
  xiaohongshu: 'https://www.xiaohongshu.com'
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
    private readonly dataDir: string
  ) {}

  start(platform: PlatformName): LoginView {
    const running = [...this.tasks.values()].find(
      (task) => task.platform === platform && task.status === 'pending'
    )
    if (running) return this.view(running)

    this.prune()

    const id = randomUUID()
    const task: LoginTask = {
      loginId: id,
      platform,
      status: 'pending',
      message:
        platform === 'xiaohongshu'
          ? '请在弹出的浏览器中登录；只有确认账号登录成功才会保存，游客会话不会保存'
          : '请在弹出的浏览器中完成登录，成功后自动保存登录态',
      createdAt: Date.now()
    }
    this.tasks.set(id, task)
    void this.run(task)
    return this.view(task)
  }

  get(loginId: string): LoginView | null {
    const task = this.tasks.get(loginId)
    return task ? this.view(task) : null
  }

  cancel(loginId: string): boolean {
    const task = this.tasks.get(loginId)
    if (!task || task.status !== 'pending') return false
    task.status = 'cancelled'
    task.message = '已取消登录'
    void task.context?.close().catch(() => undefined)
    return true
  }

  private prune(): void {
    const cutoff = Date.now() - 30 * 60_000
    for (const [id, task] of this.tasks) {
      if (task.status !== 'pending' && task.createdAt < cutoff) this.tasks.delete(id)
    }
  }

  private view(task: LoginTask): LoginView {
    return {
      loginId: task.loginId,
      platform: task.platform,
      status: task.status,
      message: task.message,
      createdAt: task.createdAt
    }
  }

  private async run(task: LoginTask): Promise<void> {
    try {
      const { chromium } = await import('playwright-core')
      const context = await this.launch(chromium, task.platform)
      task.context = context

      const page = context.pages()[0] ?? (await context.newPage())
      task.page = page
      await page
        .goto(LOGIN_URLS[task.platform], { waitUntil: 'domcontentloaded', timeout: 30_000 })
        .catch(() => undefined)

      const started = Date.now()
      while (Date.now() - started < LOGIN_TIMEOUT_MS) {
        if (task.status === 'cancelled') return

        const result = await this.checkLoggedIn(task)
        if (result.confirmed && result.cookie) {
          this.credentials.save(task.platform, { cookie: result.cookie })
          task.status = 'success'
          task.message = '登录成功，Cookie 已加密保存'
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
    platform: PlatformName
  ): Promise<BrowserContext> {
    const userDataDir = join(this.dataDir, 'browser-profiles', platform)
    const channels = ['chrome', 'msedge'] as const
    let lastError: unknown = null

    for (const channel of channels) {
      try {
        return await chromium.launchPersistentContext(userDataDir, {
          headless: false,
          channel,
          viewport: { width: 1280, height: 860 }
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
  ): Promise<{ confirmed: boolean; cookie?: string }> {
    const context = task.context
    if (!context) return { confirmed: false }

    const cookies = await context.cookies(COOKIE_URLS[task.platform])
    const map = new Map(cookies.map((cookie) => [cookie.name, cookie.value]))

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
        return { confirmed: true, cookie: cookieHeader(cookies) }
      }
      return { confirmed: false }
    }

    return this.checkXiaohongshu(task, cookies, map)
  }

  private async checkXiaohongshu(
    task: LoginTask,
    cookies: Array<{ name: string; value: string }>,
    map: Map<string, string>
  ): Promise<{ confirmed: boolean; cookie?: string }> {
    const session = map.get('web_session') ?? map.get('sns_web_session')
    // 游客也会写入 web_session，因此它只能作为“登录动作发生”的信号，不能作为登录证据
    if (!session || session.length < 10) return { confirmed: false }

    const current = await this.readXhsState(task)
    if (this.isXhsConfirmed(current)) {
      return { confirmed: true, cookie: cookieHeader(cookies) }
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
      return { confirmed: true, cookie: cookieHeader(cookies) }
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
          nickname?: unknown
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

        return {
          hasInfo: Boolean(source) && typeof source === 'object' && Object.keys(source).length > 0,
          guest: typeof source?.guest === 'boolean' ? source.guest : null,
          userId,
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
      hasNickname: Boolean(probe.nickname)
    }
  }

  private isXhsConfirmed(state: XhsState): boolean {
    // 必须显式确认非游客状态，且能拿到账号标识；缺任何一项都不保存
    return state.hasUserInfo && state.guest === false && (state.hasUserId || state.hasNickname)
  }
}