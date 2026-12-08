import type { BrowserContext, Page, Response } from 'playwright-core'
import { withProfileLock } from '../../infra/net/profile-lock.js'
import type {
  PlatformAutoAuthSecret,
  PlatformCredentialService
} from './platform-credentials.js'
import {
  connectOrLaunchXCdp,
  extractXCookieHeader,
  hasValidXCookieSnapshot,
  xProfileLockKey,
  type XCdpSession,
  type XCookieSnapshot
} from './x-cdp.js'
import {
  extractXIdentityFromGraphql,
  mergeXIdentity,
  probeXIdentityFromPage,
  type XIdentitySnapshot
} from './x-identity.js'

export type HumanInterventionReason =
  | 'CAPTCHA'
  | 'X_USERNAME_OR_PHONE'
  | 'EMAIL_OTP'
  | 'HARDWARE_KEY'
  | 'MANUAL_LOGIN_REQUIRED'

export type XAutoLoginAttemptResult =
  | { loggedIn: true; snapshot: XCookieSnapshot }
  | { loggedIn: false; humanReason: HumanInterventionReason; hint: string }

export type XLoginTaskState = {
  status: string
  message: string
  humanReason?: HumanInterventionReason
}

export type RunXBrowserLoginOptions = {
  dataDir: string
  credentials: PlatformCredentialService
  accountId?: string
  resolveAutoAuth?: () => PlatformAutoAuthSecret | null
  task: XLoginTaskState
  signal: AbortSignal
  waitForResumeTick: (ms: number) => Promise<void>
  onConfirmed: (cookieHeader: string, identity?: XIdentitySnapshot) => void
  onCancelled?: (message: string) => void
  onTimeout: (message: string) => void
  onFailed: (message: string) => void
}

function isClosedBrowserError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? '')
  return /Target page, context or browser has been closed|Browser has been closed|Execution context was destroyed/i.test(
    msg
  )
}

type PageInputSnapshot = {
  name: string
  type: string
  autocomplete: string
  inputmode: string
  maxlength: string
  testid: string
  inert: boolean
  visible: boolean
}

type PageStateSnapshot = {
  url: string
  inputs: PageInputSnapshot[]
  iframes: Array<{ id: string; title: string; src: string; visible: boolean }>
  headings: string[]
  testids: string[]
  bodyText: string
}

const HUMAN_WAIT_TIMEOUT_MS = 8 * 60_000
const POLL_INTERVAL_MS = 2_000

const HUMAN_REASON_MESSAGES: Record<HumanInterventionReason, string> = {
  CAPTCHA: 'X 登录触发人机验证（CAPTCHA/Turnstile），请在已打开的 Chrome 窗口中手动完成',
  X_USERNAME_OR_PHONE: 'X 触发异常登录核验（要求输入用户名或手机号），请在 Chrome 窗口中手动完成',
  EMAIL_OTP: 'X 要求输入邮箱验证码或双重认证码，请在 Chrome 窗口中手动完成',
  HARDWARE_KEY: 'X 提示硬件安全密钥/通行密钥校验，请在 Chrome 窗口中手动完成或切换验证方式',
  MANUAL_LOGIN_REQUIRED: '请在已打开的 Chrome 窗口中完成 X 账号登录（窗口将保留最多 8 分钟）'
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function redactText(text: string, autoAuth: PlatformAutoAuthSecret | null): string {
  let out = text
  const candidates = [autoAuth?.email, autoAuth?.password, autoAuth?.pin, autoAuth?.usernameHandle]
  for (const secret of candidates) {
    if (secret && secret.length >= 3) {
      out = out.split(secret).join('[已脱敏]')
    }
  }
  return out
}

function isLoginRoute(url: string): boolean {
  return /\/i\/flow\/login|\/i\/jf\/onboarding|\/login/i.test(url)
}

type BrowserDomEl = {
  inert?: boolean
  id?: string
  title?: string
  innerText?: string
  closest: (sel: string) => unknown
  getAttribute: (name: string) => string | null
  getBoundingClientRect: () => { width: number; height: number }
}

type BrowserDomScope = {
  location: { href: string }
  getComputedStyle: (el: BrowserDomEl) => { display: string; visibility: string }
  document: {
    body?: { innerText?: string }
    querySelectorAll: (sel: string) => Iterable<BrowserDomEl>
  }
}

async function inspectPageState(
  page: Page,
  autoAuth: PlatformAutoAuthSecret | null
): Promise<PageStateSnapshot> {
  const raw = await page.evaluate(() => {
    const scope = globalThis as unknown as BrowserDomScope
    const isVis = (el: BrowserDomEl | null): boolean => {
      if (!el) return false
      if (el.inert || el.closest('[inert]')) return false
      const style = scope.getComputedStyle(el)
      if (style.display === 'none' || style.visibility === 'hidden') return false
      const rect = el.getBoundingClientRect()
      return rect.width > 0 && rect.height > 0
    }

    const inputs = [...scope.document.querySelectorAll('input')].map((el) => ({
      name: el.getAttribute('name') ?? '',
      type: el.getAttribute('type') ?? '',
      autocomplete: el.getAttribute('autocomplete') ?? '',
      inputmode: el.getAttribute('inputmode') ?? '',
      maxlength: el.getAttribute('maxlength') ?? '',
      testid: el.getAttribute('data-testid') ?? '',
      inert: Boolean(el.inert || el.closest('[inert]')),
      visible: isVis(el)
    }))

    const iframes = [...scope.document.querySelectorAll('iframe')].map((frame) => ({
      id: frame.id ?? '',
      title: frame.title ?? '',
      src: (frame.getAttribute('src') ?? '').slice(0, 160),
      visible: isVis(frame)
    }))

    const headings = [
      ...scope.document.querySelectorAll(
        'h1, h2, [data-testid="ocfHeaderText"], [role="heading"]'
      )
    ]
      .filter((el) => isVis(el))
      .map((el) => (el.innerText ?? '').trim())
      .filter(Boolean)
      .slice(0, 8)

    const testids = [...scope.document.querySelectorAll('[data-testid]')]
      .filter((el) => isVis(el))
      .map((el) => el.getAttribute('data-testid') ?? '')
      .filter(Boolean)

    const bodyText = (scope.document.body?.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 800)
    return { url: scope.location.href, inputs, iframes, headings, testids, bodyText }
  })

  return {
    url: raw.url,
    inputs: raw.inputs,
    iframes: raw.iframes,
    headings: raw.headings.map((h) => redactText(h, autoAuth)),
    testids: [...new Set(raw.testids)].slice(0, 40),
    bodyText: redactText(raw.bodyText, autoAuth)
  }
}

function detectHumanChallenge(
  state: PageStateSnapshot,
  phase: 'pre_username' | 'post_username' | 'post_password'
): { reason: HumanInterventionReason; hint: string } | null {
  const captchaIframe = state.iframes.find((f) =>
    /arkose|funcaptcha|turnstile|challenges\.cloudflare|recaptcha|hcaptcha|captcha/i.test(
      `${f.id} ${f.title} ${f.src}`
    )
  )
  const captchaTestid = state.testids.find((t) => /arkose|captcha|turnstile/i.test(t))
  const textAll = `${state.headings.join(' ')} ${state.bodyText}`
  const captchaText = textAll.match(
    /(verify you are human|confirm you're not a robot|solve this puzzle|arkose|funcaptcha|turnstile|人机验证|确认您是真人|验证您不是机器人|请完成.*验证|拖动滑块)/i
  )

  if (captchaIframe || captchaTestid || captchaText) {
    return {
      reason: 'CAPTCHA',
      hint: state.headings[0] ?? captchaText?.[0] ?? '检测到人机挑战'
    }
  }

  const hasOcfInput = state.inputs.some(
    (i) => i.visible && !i.inert && i.testid === 'ocfEnterTextTextInput'
  )
  if (hasOcfInput) {
    const looksLikeEmailOtp =
      phase === 'post_password' ||
      /verification code|confirmation code|check your email|sent a code|two-factor|authenticator|验证码|确认代码|电子邮件|邮箱|双重认证/i.test(
        textAll
      )
    if (
      looksLikeEmailOtp &&
      !/unusual login activity|phone number or username|手机号码或用户名|异常登录/i.test(textAll)
    ) {
      return { reason: 'EMAIL_OTP', hint: state.bodyText.slice(0, 180) }
    }
    return { reason: 'X_USERNAME_OR_PHONE', hint: state.bodyText.slice(0, 180) }
  }

  if (phase === 'post_username') {
    const hasPass = state.inputs.some(
      (i) => i.visible && !i.inert && (i.name === 'password' || i.autocomplete === 'current-password')
    )
    const otherInput = state.inputs.find(
      (i) =>
        i.visible &&
        !i.inert &&
        i.name !== 'username_or_email' &&
        !i.autocomplete.includes('username')
    )
    if (
      !hasPass &&
      otherInput &&
      /unusual login activity|phone number|username|手机号码|用户名|异常登录/i.test(textAll)
    ) {
      return { reason: 'X_USERNAME_OR_PHONE', hint: state.bodyText.slice(0, 180) }
    }
  }

  if (phase === 'post_password') {
    const otpInput = state.inputs.find(
      (i) =>
        i.visible &&
        !i.inert &&
        (i.autocomplete === 'one-time-code' ||
          i.name === 'verfication_code' ||
          i.name === 'verification_code' ||
          i.testid.includes('Challenge') ||
          /verification code|confirmation code|check your email|sent a code|two-factor|authenticator|验证码|确认代码|确认码|电子邮件|邮箱|双重/i.test(
            textAll
          ))
    )
    if (otpInput && !/\bpin\b|passcode|encrypted|恢复密钥/i.test(textAll)) {
      return { reason: 'EMAIL_OTP', hint: state.bodyText.slice(0, 180) }
    }
  }

  return null
}

async function clickFirstMatchingButton(
  page: Page,
  matchers: Array<string | RegExp>
): Promise<boolean> {
  for (const matcher of matchers) {
    const loc =
      matcher instanceof RegExp
        ? page
            .locator('button:not([inert]), [role="button"]:not([inert])')
            .filter({ hasText: matcher })
            .first()
        : page.locator(matcher).first()
    try {
      if (await loc.isVisible({ timeout: 500 })) {
        await loc.click({ timeout: 5000 })
        return true
      }
    } catch {
      // 继续尝试下一个候选选择器
    }
  }
  return false
}

async function tryHandlePinOrPasskey(
  page: Page,
  autoAuth: PlatformAutoAuthSecret | null
): Promise<'handled' | 'hardware_key' | 'none'> {
  const state = await inspectPageState(page, autoAuth)
  const textAll = `${state.headings.join(' ')} ${state.bodyText}`

  // 若出现硬件安全密钥/通行密钥提示，先尝试回退到密码或跳过
  if (/passkey|security key|通行密钥|硬件|安全密钥/i.test(textAll) && !/\bpin\b|passcode/i.test(textAll)) {
    const clicked = await clickFirstMatchingButton(page, [
      /^\s*(Use password|Try another way|Choose a different|Skip|Cancel|跳过|取消|其他方式)\s*$/i,
      'button:has-text("Use password")',
      'button:has-text("Try another way")'
    ])
    if (clicked) {
      await delay(1800)
      return 'handled'
    }
    return 'hardware_key'
  }

  const singleBoxes = page.locator('input[maxlength="1"]:not([inert]):visible')
  const singleCount = await singleBoxes.count().catch(() => 0)
  const looksLikePin = /\bpin\b|passcode|encrypted|恢复密钥|密钥|6 位|六位/i.test(textAll)
  const notEmailOtp = !/email|verification code|sent a code|电子邮件|邮箱验证码/i.test(textAll)

  if (autoAuth?.pin && /^\d{4,8}$/.test(autoAuth.pin) && looksLikePin && notEmailOtp) {
    if (singleCount === autoAuth.pin.length) {
      for (let i = 0; i < autoAuth.pin.length; i += 1) {
        const digit = autoAuth.pin[i]
        if (digit) await singleBoxes.nth(i).fill(digit)
      }
      await delay(1200)
      await clickFirstMatchingButton(page, [
        /^\s*(Confirm|Submit|Next|Continue|确认|提交|继续)\s*$/i,
        'button[type="submit"]'
      ])
      await delay(2000)
      return 'handled'
    }

    const pinInput = state.inputs.find(
      (i) =>
        i.visible &&
        !i.inert &&
        (i.type === 'password' ||
          i.type === 'tel' ||
          i.type === 'number' ||
          i.inputmode === 'numeric' ||
          i.name.toLowerCase().includes('pin'))
    )
    if (pinInput) {
      const selector = pinInput.testid
        ? `input[data-testid="${pinInput.testid}"]:not([inert])`
        : pinInput.name
          ? `input[name="${pinInput.name}"]:not([inert])`
          : 'input:not([inert]):visible'
      await page.locator(selector).first().fill(autoAuth.pin)
      await delay(400)
      await clickFirstMatchingButton(page, [
        /^\s*(Confirm|Submit|Next|Continue|确认|提交|继续)\s*$/i,
        'button[type="submit"]'
      ])
      await delay(2000)
      return 'handled'
    }
  }

  return 'none'
}

/**
 * 执行一次 X 自动登录状态机（兼容新版 Jellyfish /i/jf/onboarding/web 与传统 OCF 流程）。
 * 严禁求解任何 CAPTCHA；遇到人机挑战或 OTP 立即保留页面返回 needs_human 原因。
 */
export async function attemptXAutoLogin(
  page: Page,
  context: BrowserContext,
  autoAuth: PlatformAutoAuthSecret | null
): Promise<XAutoLoginAttemptResult> {
  await page.goto('https://x.com/home', { waitUntil: 'domcontentloaded', timeout: 35_000 }).catch(() => undefined)
  await delay(3000)

  let snapshot = await extractXCookieHeader(context)
  if (hasValidXCookieSnapshot(snapshot) && !isLoginRoute(page.url())) {
    await tryHandlePinOrPasskey(page, autoAuth)
    snapshot = await extractXCookieHeader(context)
    return { loggedIn: true, snapshot }
  }

  if (!autoAuth?.email || !autoAuth?.password) {
    if (!isLoginRoute(page.url())) {
      await page
        .goto('https://x.com/i/flow/login', { waitUntil: 'domcontentloaded', timeout: 35_000 })
        .catch(() => undefined)
    }
    return {
      loggedIn: false,
      humanReason: 'MANUAL_LOGIN_REQUIRED',
      hint: HUMAN_REASON_MESSAGES.MANUAL_LOGIN_REQUIRED
    }
  }

  if (!isLoginRoute(page.url())) {
    await page
      .goto('https://x.com/i/flow/login', { waitUntil: 'domcontentloaded', timeout: 35_000 })
      .catch(() => undefined)
  }

  await page
    .waitForSelector(
      'input[autocomplete*="username"]:not([inert]), input[name="username_or_email"]:not([inert]), input[name="password"]:not([inert]), [data-testid="ocfEnterTextTextInput"]:not([inert]), iframe[src*="arkose"], iframe[src*="turnstile"], iframe[src*="captcha"]',
      { timeout: 20_000 }
    )
    .catch(() => undefined)
  await delay(1200)

  let state = await inspectPageState(page, autoAuth)
  let challenge = detectHumanChallenge(state, 'pre_username')
  if (challenge) {
    return { loggedIn: false, humanReason: challenge.reason, hint: challenge.hint }
  }

  const userLoc = page
    .locator('input[autocomplete*="username"]:not([inert]), input[name="username_or_email"]:not([inert])')
    .first()
  if (await userLoc.isVisible().catch(() => false)) {
    await userLoc.fill(autoAuth.email)
    await delay(400)
    // 使用完整正则匹配“继续/Continue/Next”，防止误触“使用手机继续”
    const clicked = await clickFirstMatchingButton(page, [
      /^\s*(Next|下一步|Continue|继续)\s*$/i,
      'button[type="submit"]'
    ])
    if (!clicked) {
      await userLoc.press('Enter')
    }

    await page
      .waitForSelector(
        'input[name="password"]:not([inert]), input[autocomplete="current-password"]:not([inert]), [data-testid="ocfEnterTextTextInput"]:not([inert]), input[autocomplete="one-time-code"]:not([inert]), button:has-text("使用密码"), button:has-text("Use password"), iframe[src*="arkose"], iframe[src*="turnstile"], iframe[src*="captcha"]',
        { timeout: 15_000 }
      )
      .catch(() => undefined)
    await delay(1200)
  }

  state = await inspectPageState(page, autoAuth)
  challenge = detectHumanChallenge(state, 'post_username')
  if (challenge) {
    return { loggedIn: false, humanReason: challenge.reason, hint: challenge.hint }
  }

  // 新版 Jellyfish 流程默认跳入邮箱验证码页，须主动点击“使用密码”切换密码输入
  let passLoc = page
    .locator('input[name="password"]:not([inert]), input[autocomplete="current-password"]:not([inert])')
    .first()
  if (!(await passLoc.isVisible().catch(() => false))) {
    const switched = await clickFirstMatchingButton(page, [
      /^\s*(使用密码|Use password|Enter password|Log in with password|Use password instead)\s*$/i,
      'button:has-text("使用密码")',
      'button:has-text("Use password")'
    ])
    if (switched) {
      await page
        .waitForSelector(
          'input[name="password"]:not([inert]), input[autocomplete="current-password"]:not([inert]), iframe[src*="arkose"], iframe[src*="turnstile"], iframe[src*="captcha"]',
          { timeout: 10_000 }
        )
        .catch(() => undefined)
      await delay(1000)
      state = await inspectPageState(page, autoAuth)
      challenge = detectHumanChallenge(state, 'post_username')
      if (challenge) {
        return { loggedIn: false, humanReason: challenge.reason, hint: challenge.hint }
      }
    }
  }

  let passwordSubmitted = false
  passLoc = page
    .locator('input[name="password"]:not([inert]), input[autocomplete="current-password"]:not([inert])')
    .first()
  if ((await passLoc.isVisible().catch(() => false)) && (await passLoc.isEditable().catch(() => false))) {
    await passLoc.fill(autoAuth.password)
    await delay(400)
    const clickedLogin = await clickFirstMatchingButton(page, [
      '[data-testid="LoginForm_Login_Button"]',
      /^\s*(Log in|登录|Sign in|Continue|继续|Next|下一步)\s*$/i,
      'button[type="submit"]'
    ])
    if (!clickedLogin) {
      await passLoc.press('Enter')
    }
    passwordSubmitted = true
    await delay(4500)
  }

  for (let round = 0; round < 3; round += 1) {
    snapshot = await extractXCookieHeader(context)
    if (hasValidXCookieSnapshot(snapshot) && !isLoginRoute(page.url())) {
      await tryHandlePinOrPasskey(page, autoAuth)
      snapshot = await extractXCookieHeader(context)
      return { loggedIn: true, snapshot }
    }

    state = await inspectPageState(page, autoAuth)
    challenge = detectHumanChallenge(state, passwordSubmitted ? 'post_password' : 'post_username')
    if (challenge) {
      return { loggedIn: false, humanReason: challenge.reason, hint: challenge.hint }
    }

    const pinResult = await tryHandlePinOrPasskey(page, autoAuth)
    if (pinResult === 'hardware_key') {
      return {
        loggedIn: false,
        humanReason: 'HARDWARE_KEY',
        hint: HUMAN_REASON_MESSAGES.HARDWARE_KEY
      }
    }
    if (pinResult === 'none') break
    await delay(2500)
  }

  for (let i = 0; i < 4; i += 1) {
    snapshot = await extractXCookieHeader(context)
    if (hasValidXCookieSnapshot(snapshot) && !isLoginRoute(page.url())) {
      return { loggedIn: true, snapshot }
    }
    await delay(1200)
  }

  return {
    loggedIn: false,
    humanReason: 'MANUAL_LOGIN_REQUIRED',
    hint: HUMAN_REASON_MESSAGES.MANUAL_LOGIN_REQUIRED
  }
}

/** 在 `withProfileLock(xProfileLockKey(accountId))` 保护下执行交互式浏览器登录与最多 8 分钟人工接管等待，并在登录成功后捕获当前账号身份。 */
export async function runXBrowserLogin(options: RunXBrowserLoginOptions): Promise<void> {
  const {
    dataDir,
    credentials,
    accountId,
    resolveAutoAuth,
    task,
    signal,
    waitForResumeTick,
    onConfirmed,
    onCancelled,
    onTimeout,
    onFailed
  } = options

  await withProfileLock(xProfileLockKey(accountId), async () => {
    let session: XCdpSession | null = null
    let page: Page | null = null
    let listener: ((res: Response) => void) | null = null
    let capturedIdentity: XIdentitySnapshot = {}

    const isAuthenticatedXUrl = (url: string) =>
      /^https:\/\/(www\.)?(x|twitter)\.com\//i.test(url) && !isLoginRoute(url)

    const collectIdentity = async (activeTab: Page, cookieHeader: string) => {
      if (!capturedIdentity.handle && !/https:\/\/x\.com\/home/i.test(activeTab.url())) {
        await activeTab
          .goto('https://x.com/home', { waitUntil: 'domcontentloaded', timeout: 8_000 })
          .catch(() => undefined)
      }
      if (!capturedIdentity.handle) {
        await activeTab
          .waitForSelector(
            'a[data-testid="AppTabBar_Profile_Link"], [data-testid="SideNav_AccountSwitcher_Button"]',
            { timeout: 2_500 }
          )
          .catch(() => undefined)
      }
      const domId = await probeXIdentityFromPage(activeTab, cookieHeader, { includeEmail: true })
      return mergeXIdentity(capturedIdentity, domId)
    }

    try {
      session = await connectOrLaunchXCdp(dataDir, { accountId })

      const existingPages = session.context
        .pages()
        .filter((p) => !p.url().startsWith('devtools://'))
      page = existingPages[0] ?? (await session.context.newPage())
      const activePage = page

      listener = (res: Response) => {
        const url = res.url()
        if (!url.includes('/i/api/') || res.status() < 200 || res.status() >= 300) return
        if (!/Viewer|verify_credentials/i.test(url)) return
        void res
          .json()
          .then((payload) => {
            const parsed = extractXIdentityFromGraphql(payload)
            if (parsed) capturedIdentity = mergeXIdentity(capturedIdentity, parsed)
          })
          .catch(() => undefined)
      }
      activePage.on('response', listener)

      if (signal.aborted) return

      const autoAuth = resolveAutoAuth ? resolveAutoAuth() : credentials.resolveAutoAuth('x')
      const attempt = await attemptXAutoLogin(activePage, session.context, autoAuth)
      if (attempt.loggedIn) {
        const identity = await collectIdentity(activePage, attempt.snapshot.cookieHeader)
        onConfirmed(attempt.snapshot.cookieHeader, identity)
        return
      }

      if (signal.aborted) return

      task.status = 'needs_human'
      task.humanReason = attempt.humanReason
      task.message = `${HUMAN_REASON_MESSAGES[attempt.humanReason]}${attempt.hint && attempt.hint !== HUMAN_REASON_MESSAGES[attempt.humanReason] ? `（页面提示：${attempt.hint.slice(0, 120)}）` : ''}`

      const deadline = Date.now() + HUMAN_WAIT_TIMEOUT_MS
      while (Date.now() < deadline) {
        if (signal.aborted) return

        const openPages = session.context.pages().filter((p) => !p.isClosed())
        if (openPages.length === 0) {
          onCancelled?.('已关闭登录窗口，登录已取消')
          return
        }

        const snap = await extractXCookieHeader(session.context).catch(() => null)
        const authTab =
          openPages.find((p) => /https:\/\/x\.com\/(home|explore|notifications|messages)/i.test(p.url())) ??
          (!activePage.isClosed() && isAuthenticatedXUrl(activePage.url()) ? activePage : null)
        if (snap && hasValidXCookieSnapshot(snap) && authTab) {
          const identity = await collectIdentity(authTab, snap.cookieHeader)
          onConfirmed(snap.cookieHeader, identity)
          return
        }

        await waitForResumeTick(POLL_INTERVAL_MS)
      }

      onTimeout('X 登录等待超时（8 分钟内未检测到完整 auth_token 与 ct0），请重试或使用 Cookie 导入')
    } catch (error) {
      if (!signal.aborted) {
        if (isClosedBrowserError(error)) {
          if (onCancelled) onCancelled('已关闭登录窗口，登录已取消')
          else onFailed('已关闭登录窗口，登录已取消')
        } else {
          onFailed(error instanceof Error ? error.message : 'X 登录浏览器启动失败')
        }
      }
    } finally {
      if (page && listener) page.off('response', listener)
      await session?.closeWindow()
    }
  })
}
