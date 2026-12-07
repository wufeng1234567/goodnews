import type { XAccountSearchStatus } from '@goodnews/contracts'
import type { Page, Response } from 'playwright-core'
import { withProfileLock } from '../../infra/net/profile-lock.js'
import {
  extractXCookieHeader,
  hasValidXCookieSnapshot,
  launchSilentXCaptureSession,
  parseXCookieHeader,
  xProfileLockKey
} from './x-cdp.js'
import {
  detectSuspendedApiPayload,
  isSuspendedUrl,
  probeFxEmbedHandleSuspended,
  probeSuspendedBannerFromPage
} from './x-suspension.js'

export type XIdentitySnapshot = {
  handle?: string | null
  displayName?: string | null
  xUserId?: string | null
  avatarUrl?: string | null
  email?: string | null
  searchStatus?: XAccountSearchStatus
}

export type XSessionVerifyResult = {
  ok: boolean
  expired: boolean
  suspended: boolean
  rateLimited: boolean
  searchStatus: XAccountSearchStatus
  identity: XIdentitySnapshot
  refreshedCookie: string | null
  error: string | null
}

type JsonRecord = Record<string, unknown>

const X_WEB_BEARER =
  'Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA'

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function normalizeHandle(raw: string | null | undefined): string | null {
  if (!raw) return null
  const clean = raw.trim().replace(/^@+/, '')
  return /^[A-Za-z0-9_]{1,30}$/.test(clean) ? clean : null
}

function normalizeEmail(raw: string | null | undefined): string | null {
  if (!raw) return null
  const clean = raw.trim()
  if (!clean || clean.length > 320 || /\s/.test(clean)) return null
  const atIdx = clean.indexOf('@')
  if (atIdx <= 0) return null
  const domain = clean.slice(atIdx + 1)
  if (!domain.includes('.') || domain.startsWith('.') || domain.endsWith('.')) return null
  return clean
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function isLoginRedirect(url: string): boolean {
  return /\/i\/flow\/login|\/i\/jf\/onboarding|\/login/i.test(url)
}

function extractIdentityFromUserResult(result: unknown): XIdentitySnapshot | null {
  if (!isRecord(result) || result.__typename === 'UserUnavailable') return null

  const core = isRecord(result.core) ? result.core : null
  const legacy = isRecord(result.legacy) ? result.legacy : null
  const avatar = isRecord(result.avatar) ? result.avatar : null

  const handle = normalizeHandle(asString(core?.screen_name) ?? asString(legacy?.screen_name))
  const displayName = asString(core?.name) ?? asString(legacy?.name)
  const xUserId = asString(result.rest_id) ?? asString(legacy?.id_str)
  const avatarUrl = asString(avatar?.image_url) ?? asString(legacy?.profile_image_url_https)

  if (!handle && !displayName && !xUserId && !avatarUrl) return null
  return {
    ...(handle ? { handle } : {}),
    ...(displayName ? { displayName } : {}),
    ...(xUserId ? { xUserId } : {}),
    ...(avatarUrl ? { avatarUrl } : {})
  }
}

function extractProfileIdentityFromGraphql(payload: unknown): XIdentitySnapshot | null {
  if (!isRecord(payload)) return null
  const data = isRecord(payload.data) ? payload.data : null
  const user = data && isRecord(data.user) ? data.user : null
  return extractIdentityFromUserResult(user?.result)
}

function hasSearchRestrictionError(payload: unknown): boolean {
  if (!isRecord(payload) || !Array.isArray(payload.errors)) return false
  return payload.errors.some((err) => {
    if (!isRecord(err)) return false
    const combined = `${asString(err.name) ?? ''} ${asString(err.message) ?? ''}`
    return /DenySuspendedUsers|ProductDisabled/i.test(combined)
  })
}

/** 从 X Cookie 的 `twid=u%3D123456` 字段解析数字用户 ID。 */
export function extractXUserIdFromCookie(cookieHeader: string | null | undefined): string | null {
  if (!cookieHeader) return null
  for (const part of cookieHeader.split(';')) {
    const trimmed = part.trim()
    if (!trimmed.toLowerCase().startsWith('twid=')) continue
    const raw = trimmed.slice('twid='.length)
    try {
      const decoded = decodeURIComponent(raw)
      const match = decoded.match(/u=(\d{4,25})/)
      if (match?.[1]) return match[1]
    } catch {
      const match = raw.match(/(\d{4,25})/)
      if (match?.[1]) return match[1]
    }
  }
  return null
}

/** 合并两份 X 账号身份信息，后者仅填补前者空缺（其中有效搜索状态优先于 unknown）。 */
export function mergeXIdentity(
  base: XIdentitySnapshot,
  incoming: XIdentitySnapshot | null | undefined
): XIdentitySnapshot {
  if (!incoming) return base
  const handle = normalizeHandle(base.handle) ?? normalizeHandle(incoming.handle)
  const displayName = asString(base.displayName) ?? asString(incoming.displayName)
  const xUserId = asString(base.xUserId) ?? asString(incoming.xUserId)
  const avatarUrl = asString(base.avatarUrl) ?? asString(incoming.avatarUrl)
  const email = normalizeEmail(base.email) ?? normalizeEmail(incoming.email)
  const searchStatus =
    base.searchStatus && base.searchStatus !== 'unknown'
      ? base.searchStatus
      : incoming.searchStatus && incoming.searchStatus !== 'unknown'
        ? incoming.searchStatus
        : (base.searchStatus ?? incoming.searchStatus)

  return {
    ...(handle ? { handle } : {}),
    ...(displayName ? { displayName } : {}),
    ...(xUserId ? { xUserId } : {}),
    ...(avatarUrl ? { avatarUrl } : {}),
    ...(email ? { email } : {}),
    ...(searchStatus ? { searchStatus } : {})
  }
}

/** 从 X `Viewer` GraphQL 或 `verify_credentials.json` 载荷提取当前登录用户 `@handle` / 昵称 / ID。 */
export function extractXIdentityFromGraphql(payload: unknown): XIdentitySnapshot | null {
  if (!isRecord(payload)) return null

  // 1) REST account/verify_credentials.json 格式
  if (typeof payload.screen_name === 'string') {
    const handle = normalizeHandle(payload.screen_name)
    const displayName = asString(payload.name)
    const xUserId =
      asString(payload.id_str) ?? (typeof payload.id === 'number' ? String(payload.id) : null)
    const avatarUrl = asString(payload.profile_image_url_https)
    if (handle || xUserId) {
      return {
        ...(handle ? { handle } : {}),
        ...(displayName ? { displayName } : {}),
        ...(xUserId ? { xUserId } : {}),
        ...(avatarUrl ? { avatarUrl } : {})
      }
    }
  }

  // 2) GraphQL data.viewer.user_results.result（兼容 core 与 legacy）
  const data = isRecord(payload.data) ? payload.data : null
  const viewer = data && isRecord(data.viewer) ? data.viewer : null
  const userResults = viewer && isRecord(viewer.user_results) ? viewer.user_results : null
  return extractIdentityFromUserResult(userResults?.result)
}

type DomProbeNode = {
  getAttribute?: (name: string) => string | null
  innerText?: string
  src?: string
  querySelector?: (sel: string) => DomProbeNode | null
}

type InitialStateUser = {
  name?: string
  screen_name?: string
  profile_image_url_https?: string
}

type DomEvalScope = {
  location?: { protocol?: string; hostname?: string }
  document?: {
    cookie?: string
    querySelector: (sel: string) => DomProbeNode | null
  }
  __INITIAL_STATE__?: {
    entities?: {
      users?: {
        entities?: Record<string, InitialStateUser | undefined>
      }
    }
  }
}

/** 从 X 已登录页面侧栏 DOM、`__INITIAL_STATE__`、Cookie `twid` 与可选邮箱接口提取当前登录身份。 */
export async function probeXIdentityFromPage(
  page: Page,
  cookieHeader?: string | null,
  options?: { includeEmail?: boolean }
): Promise<XIdentitySnapshot> {
  const fromCookie = extractXUserIdFromCookie(cookieHeader)
  const currentUrl = page.url()
  if (!isLoginRedirect(currentUrl) && /^https:\/\/(www\.)?(x|twitter)\.com\//i.test(currentUrl)) {
    await page
      .waitForSelector(
        'a[data-testid="AppTabBar_Profile_Link"], [data-testid="SideNav_AccountSwitcher_Button"]',
        { timeout: 1_500 }
      )
      .catch(() => undefined)
  }

  let domSnap: XIdentitySnapshot = {}
  try {
    domSnap = await page.evaluate(
      async ({ xUserId, includeEmail, bearer }) => {
        const scope = globalThis as unknown as DomEvalScope
        const doc = scope.document
        if (!doc) return {}

        let handle: string | null = null
        let displayName: string | null = null
        let avatarUrl: string | null = null
        let email: string | null = null

        const profileLink = doc.querySelector('a[data-testid="AppTabBar_Profile_Link"]')
        const href = profileLink?.getAttribute?.('href') ?? ''
        const hrefClean = href.replace(/^\/+/, '').split('/')[0] ?? ''
        if (
          /^[A-Za-z0-9_]{1,30}$/.test(hrefClean) &&
          !/^(login|home|explore|i|notifications|messages|settings)$/i.test(hrefClean)
        ) {
          handle = hrefClean
        }

        const switcher = doc.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]')
        if (switcher) {
          const text = (switcher.innerText ?? '').trim()
          const lines = text
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean)
          const handleLine = lines.find((line) => /^@[A-Za-z0-9_]{1,30}$/.test(line))
          if (!handle && handleLine) {
            handle = handleLine.slice(1)
          }
          const nameLine = lines.find((line) => !line.startsWith('@'))
          if (nameLine) displayName = nameLine

          const img = switcher.querySelector?.('img[src]')
          if (!displayName) {
            const altText = img?.getAttribute?.('alt')?.trim()
            if (altText && altText !== 'Image' && altText !== handle) {
              displayName = altText
            }
          }
          const imgSrc = img?.src ?? img?.getAttribute?.('src') ?? ''
          if (imgSrc.startsWith('https://')) {
            avatarUrl = imgSrc
          }
        }

        const stateUser = xUserId
          ? scope.__INITIAL_STATE__?.entities?.users?.entities?.[xUserId]
          : undefined
        if (stateUser) {
          if (!handle && typeof stateUser.screen_name === 'string') {
            const cleanScreen = stateUser.screen_name.trim().replace(/^@+/, '')
            if (/^[A-Za-z0-9_]{1,30}$/.test(cleanScreen)) handle = cleanScreen
          }
          if (!displayName && typeof stateUser.name === 'string' && stateUser.name.trim()) {
            displayName = stateUser.name.trim()
          }
          if (
            !avatarUrl &&
            typeof stateUser.profile_image_url_https === 'string' &&
            stateUser.profile_image_url_https.startsWith('https://')
          ) {
            avatarUrl = stateUser.profile_image_url_https
          }
        }

        const hostname = scope.location?.hostname ?? ''
        const isXOrigin =
          scope.location?.protocol === 'https:' &&
          (hostname === 'x.com' || hostname.endsWith('.x.com'))

        if (includeEmail && isXOrigin) {
          let ct0 = ''
          for (const part of (doc.cookie ?? '').split(';')) {
            const trimmed = part.trim()
            if (trimmed.startsWith('ct0=')) {
              ct0 = trimmed.slice(4).trim()
              break
            }
          }
          if (ct0) {
            try {
              const resp = await fetch('https://x.com/i/api/1.1/users/email_phone_info.json', {
                credentials: 'include',
                headers: {
                  authorization: bearer,
                  'x-csrf-token': ct0,
                  'x-twitter-auth-type': 'OAuth2Session',
                  'x-twitter-active-user': 'yes'
                },
                signal: AbortSignal.timeout(5000)
              })
              if (resp.ok) {
                const payload = (await resp.json()) as {
                  emails?: Array<{ email?: string }>
                }
                const rawEmail = payload?.emails?.[0]?.email
                if (typeof rawEmail === 'string') {
                  const trimmedEmail = rawEmail.trim()
                  if (trimmedEmail.includes('@') && trimmedEmail.includes('.')) {
                    email = trimmedEmail
                  }
                }
              }
            } catch {
              // 邮箱探测失败不影响身份校验
            }
          }
        }

        return {
          ...(handle ? { handle } : {}),
          ...(displayName ? { displayName } : {}),
          ...(avatarUrl ? { avatarUrl } : {}),
          ...(email ? { email } : {})
        }
      },
      {
        xUserId: fromCookie,
        includeEmail: Boolean(options?.includeEmail),
        bearer: X_WEB_BEARER
      }
    )
  } catch {
    // 页面跳转中忽略 DOM 读取失败
  }

  return mergeXIdentity(domSnap, fromCookie ? { xUserId: fromCookie } : null)
}

async function probeProfileHeaderFromPage(page: Page): Promise<XIdentitySnapshot> {
  try {
    return await page.evaluate(() => {
      const scope = globalThis as unknown as DomEvalScope
      const doc = scope.document
      if (!doc) return {}

      let displayName: string | null = null
      let avatarUrl: string | null = null

      const userNameEl = doc.querySelector('[data-testid="UserName"]')
      if (userNameEl) {
        const lines = (userNameEl.innerText ?? '')
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean)
        const nameLine = lines.find((line) => !line.startsWith('@'))
        if (nameLine) displayName = nameLine
      }

      const avatarImg =
        doc.querySelector('a[href$="/photo"] img[src]') ??
        doc.querySelector('[data-testid^="UserAvatar-Container"] img[src]')
      const imgSrc = avatarImg?.src ?? avatarImg?.getAttribute?.('src') ?? ''
      if (imgSrc.startsWith('https://')) {
        avatarUrl = imgSrc
      }

      return {
        ...(displayName ? { displayName } : {}),
        ...(avatarUrl ? { avatarUrl } : {})
      }
    })
  } catch {
    return {}
  }
}

/** 后台静默启动指定账号的 Chrome Profile 验证 Cookie 有效性、真实 X 身份、邮箱及搜索可用性。 */
export async function verifyXAccountSession(options: {
  dataDir: string
  accountId: string
  cookieHeader: string
  signal?: AbortSignal
}): Promise<XSessionVerifyResult> {
  const { dataDir, accountId, cookieHeader, signal } = options
  const lockKey = xProfileLockKey(accountId)

  return withProfileLock(lockKey, async () => {
    let session: Awaited<ReturnType<typeof launchSilentXCaptureSession>> | null = null
    let page: Page | null = null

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
      page.setDefaultTimeout(15_000)
      await page.setViewportSize({ width: 1440, height: 900 }).catch(() => undefined)

      let identity: XIdentitySnapshot = {}
      let inHomeWait = true
      let inProfileProbe = false
      let inSearchProbe = false
      let searchResolved = false
      let searchStatus: XAccountSearchStatus = 'unknown'
      let suspendedReason: string | null = null
      let saw401or403 = false
      let saw429 = false
      const pendingReads: Array<Promise<void>> = []
      const pendingSearchReads: Array<Promise<void>> = []

      const checkSuspended = (payload: unknown) => {
        const hit = detectSuspendedApiPayload(payload)
        if (hit && !suspendedReason) suspendedReason = hit
      }

      const onResponse = (res: Response) => {
        const url = res.url()
        if (!url.includes('/i/api/')) return
        const status = res.status()

        if (inHomeWait) {
          if ((status === 401 || status === 403) && /Viewer|DataSaverMode|verify_credentials/i.test(url)) {
            saw401or403 = true
            pendingReads.push(res.json().then(checkSuspended).catch(() => undefined))
          }
          if (status === 429) saw429 = true
        }

        if (inSearchProbe && url.includes('/SearchTimeline')) {
          if (status === 429) {
            searchResolved = true
            return
          }
          pendingSearchReads.push(
            res
              .json()
              .then((payload) => {
                checkSuspended(payload)
                if (hasSearchRestrictionError(payload)) searchStatus = 'restricted'
                else if (status === 200 && isRecord(payload) && isRecord(payload.data) && isRecord(payload.data.search_by_raw_query)) {
                  searchStatus = 'ok'
                }
              })
              .catch(() => undefined)
              .finally(() => {
                searchResolved = true
              })
          )
          return
        }

        if (status < 200 || status >= 300) {
          if (status === 403 || status === 400) pendingReads.push(res.json().then(checkSuspended).catch(() => undefined))
          return
        }

        if (/Viewer|verify_credentials/i.test(url)) {
          pendingReads.push(
            res
              .json()
              .then((payload) => {
                checkSuspended(payload)
                const extracted = extractXIdentityFromGraphql(payload)
                if (extracted) identity = mergeXIdentity(identity, extracted)
              })
              .catch(() => undefined)
          )
        } else if (inProfileProbe && /UserByScreenName/i.test(url)) {
          pendingReads.push(
            res
              .json()
              .then((payload) => {
                checkSuspended(payload)
                const extracted = extractProfileIdentityFromGraphql(payload)
                if (extracted) identity = mergeXIdentity(identity, extracted)
              })
              .catch(() => undefined)
          )
        }
      }

      page.on('response', onResponse)
      try {
        await page.goto('https://x.com/home', { waitUntil: 'domcontentloaded', timeout: 22_000 })
        const homeDeadline = Date.now() + 8_000
        while (Date.now() < homeDeadline) {
          if (signal?.aborted || isLoginRedirect(page.url()) || isSuspendedUrl(page.url()) || suspendedReason || saw401or403 || saw429) break
          if (identity.handle) break
          const hasDom = await page
            .locator('a[data-testid="AppTabBar_Profile_Link"], [data-testid="SideNav_AccountSwitcher_Button"]')
            .first()
            .count()
            .then((c) => c > 0)
            .catch(() => false)
          if (hasDom) break
          await delay(400)
        }
        await Promise.allSettled(pendingReads)
        inHomeWait = false

        const refreshed = await extractXCookieHeader(session.context).catch(() => null)
        const activeCookie = refreshed?.cookieHeader || cookieHeader
        const domIdentity = await probeXIdentityFromPage(page, activeCookie, { includeEmail: true })
        identity = mergeXIdentity(identity, domIdentity)

        const homeSuspendHit =
          suspendedReason ??
          (await probeSuspendedBannerFromPage(page)) ??
          (identity.handle
            ? await probeFxEmbedHandleSuspended(identity.handle, signal ? { signal } : undefined)
            : null)
        if (homeSuspendHit) {
          return { ok: false, expired: false, suspended: true, rateLimited: false, searchStatus: 'restricted', identity, refreshedCookie: null, error: homeSuspendHit }
        }
        if (isLoginRedirect(page.url()) || saw401or403) {
          return { ok: false, expired: true, suspended: false, rateLimited: false, searchStatus: 'unknown', identity, refreshedCookie: null, error: '登录态已失效，跳转登录页或接口返回 401/403' }
        }
        if (saw429) {
          return { ok: false, expired: false, suspended: false, rateLimited: true, searchStatus: 'unknown', identity, refreshedCookie: refreshed && hasValidXCookieSnapshot(refreshed) ? refreshed.cookieHeader : null, error: 'X 接口返回 429 限流，建议冷却后重试' }
        }

        const cookieOk = refreshed ? hasValidXCookieSnapshot(refreshed) : false
        if (!cookieOk && !identity.handle) {
          return { ok: false, expired: true, suspended: false, rateLimited: false, searchStatus: 'unknown', identity, refreshedCookie: null, error: '未能校验到有效的 X 登录会话' }
        }

        if (identity.handle && !identity.displayName && !signal?.aborted) {
          inProfileProbe = true
          try {
            await page
              .goto(`https://x.com/${encodeURIComponent(identity.handle)}`, {
                waitUntil: 'domcontentloaded',
                timeout: 15_000
              })
              .catch(() => undefined)
            const profileDeadline = Date.now() + 3_500
            while (Date.now() < profileDeadline) {
              if (signal?.aborted || identity.displayName) break
              const hasUserNameDom = await page
                .locator('[data-testid="UserName"]')
                .first()
                .count()
                .then((c) => c > 0)
                .catch(() => false)
              if (hasUserNameDom) break
              await delay(300)
            }
            await Promise.allSettled(pendingReads)
            if (!identity.displayName) {
              const profileDom = await probeProfileHeaderFromPage(page)
              identity = mergeXIdentity(identity, profileDom)
            }
          } finally {
            inProfileProbe = false
          }
        }

        if (!signal?.aborted) {
          inSearchProbe = true
          try {
            await page
              .goto('https://x.com/search?q=OpenAI&src=typed_query&f=live', {
                waitUntil: 'domcontentloaded',
                timeout: 15_000
              })
              .catch(() => undefined)
            const searchDeadline = Date.now() + 5_500
            while (Date.now() < searchDeadline) {
              if (signal?.aborted || searchResolved) break
              await delay(250)
            }
            await Promise.allSettled(pendingSearchReads)
            if (!suspendedReason) suspendedReason = await probeSuspendedBannerFromPage(page)
          } catch {
            // 搜索探针失败不中断整体会话校验
          } finally {
            inSearchProbe = false
          }
        }

        if (suspendedReason) {
          return { ok: false, expired: false, suspended: true, rateLimited: false, searchStatus: 'restricted', identity, refreshedCookie: null, error: suspendedReason }
        }

        const latestRefreshed = await extractXCookieHeader(session.context).catch(() => null)
        const finalCookie =
          latestRefreshed && hasValidXCookieSnapshot(latestRefreshed) ? latestRefreshed : refreshed

        return {
          ok: true,
          expired: false,
          suspended: false,
          rateLimited: false,
          searchStatus,
          identity:
            searchStatus !== 'unknown' ? mergeXIdentity(identity, { searchStatus }) : identity,
          refreshedCookie:
            finalCookie && hasValidXCookieSnapshot(finalCookie) ? finalCookie.cookieHeader : null,
          error: null
        }
      } finally {
        page.off('response', onResponse)
      }
    } catch (error) {
      return {
        ok: false,
        expired: false,
        suspended: false,
        rateLimited: false,
        searchStatus: 'unknown',
        identity: {},
        refreshedCookie: null,
        error: error instanceof Error ? error.message : '账号会话校验失败'
      }
    } finally {
      await page?.close().catch(() => undefined)
      await session?.close().catch(() => undefined)
    }
  })
}
