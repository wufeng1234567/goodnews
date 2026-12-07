import type { Page } from 'playwright-core'
import { proxyFetch } from '../../infra/net/proxy.js'

type JsonRecord = Record<string, unknown>

const SUSPENDED_URL_RE = /\/account\/(?:suspended|access)\b|\/i\/flow\/account_access/i
const SUSPENDED_API_TEXT_RE =
  /DenySuspendedUsers|AccountSuspended|UserSuspended|account\s+(?:is|has\s+been)\s+suspended/i
const SUSPENDED_DOM_RE =
  /your\s+account\s+is\s+suspended|account\s+is\s+permanently\s+suspended|account\s+suspended|permanently\s+in\s+read-?only\s+mode|你?您的?[账帐]号已被(?:永久)?冻结|[账帐]号已冻结|因违反.*规则.*[账帐]号.*冻结/i

function isRecord(val: unknown): val is JsonRecord {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val)
}

function asStr(val: unknown): string {
  return typeof val === 'string' ? val.trim() : ''
}

function checkUserResultSuspended(node: unknown): string | null {
  if (!isRecord(node)) return null
  if (node.__typename === 'UserUnavailable') {
    const reason = `${asStr(node.reason)} ${asStr(node.message)}`
    if (/suspend/i.test(reason)) {
      return '账号已被 X 冻结（UserUnavailable: Suspended），不可继续用于采集'
    }
  }
  const legacy = isRecord(node.legacy) ? node.legacy : null
  if (node.suspended === true || node.is_suspended === true || legacy?.suspended === true) {
    return '账号已被 X 冻结（用户档案标记为 Suspended），不可继续用于采集'
  }
  return null
}

/** 识别 X 重定向后的账号冻结/锁定页面地址。 */
export function isSuspendedUrl(url: string): boolean {
  return SUSPENDED_URL_RE.test(url)
}

/** 从 X REST / GraphQL 响应载荷识别明确账号冻结特征（区分普通 ProductDisabled 搜索限流）。 */
export function detectSuspendedApiPayload(payload: unknown): string | null {
  if (!isRecord(payload)) return null

  if (payload.suspended === true || payload.is_suspended === true) {
    return '账号已被 X 冻结（账户状态标记为 Suspended），不可继续用于采集'
  }

  if (Array.isArray(payload.errors)) {
    for (const err of payload.errors) {
      if (!isRecord(err)) continue
      if (err.code === 64) {
        return '账号已被 X 冻结（API 错误码 64），不可继续用于采集'
      }
      const combined = `${asStr(err.name)} ${asStr(err.message)}`.trim()
      if (SUSPENDED_API_TEXT_RE.test(combined)) {
        return `账号已被 X 冻结（${combined.slice(0, 80)}），建议删除`
      }
    }
  }

  const data = isRecord(payload.data) ? payload.data : null
  if (!data) return null

  const viewer = isRecord(data.viewer) ? data.viewer : null
  const viewerUser = viewer && isRecord(viewer.user_results) ? viewer.user_results : null
  const viewerMsg = checkUserResultSuspended(viewerUser?.result)
  if (viewerMsg) return viewerMsg

  const user = isRecord(data.user) ? data.user : null
  return checkUserResultSuspended(user?.result)
}

/** 识别 FxEmbed 公开用户档案返回的用户冻结标记（避免把正常不存在账号误判为冻结）。 */
export function detectFxEmbedUserSuspended(payload: unknown): string | null {
  if (!isRecord(payload)) return null
  const message = asStr(payload.message)
  if (message && /user\s+is\s+suspended|account\s+(?:is\s+)?suspended/i.test(message)) {
    return '账号已被 X 官方冻结（公开档案状态：User is suspended），不可继续用于采集'
  }
  return null
}

export type FxEmbedProbeFetch = (
  url: string,
  init?: { headers?: Record<string, string>; signal?: AbortSignal }
) => Promise<{ json(): Promise<unknown> }>

/** 通过免登录 FxEmbed 用户信息接口探测指定 handle 是否已被官方冻结（网络异常静默跳过）。 */
export async function probeFxEmbedHandleSuspended(
  handle: string,
  options?: { signal?: AbortSignal; fetchFn?: FxEmbedProbeFetch }
): Promise<string | null> {
  const clean = handle.trim().replace(/^@+/, '')
  if (!clean || !/^[A-Za-z0-9_]{1,30}$/.test(clean)) return null
  if (!options?.fetchFn && process.env.NODE_ENV === 'test') return null

  const timeout = AbortSignal.timeout(8_000)
  const combinedSignal = options?.signal ? AbortSignal.any([options.signal, timeout]) : timeout
  const targetUrl = `https://api.fxtwitter.com/${encodeURIComponent(clean)}`
  const requestInit = {
    headers: {
      accept: 'application/json',
      'user-agent': 'GoodNews/1.0'
    },
    signal: combinedSignal
  }

  try {
    const res = options?.fetchFn
      ? await options.fetchFn(targetUrl, requestInit)
      : await proxyFetch(targetUrl, requestInit, { mode: 'auto' })
    const payload = (await res.json().catch(() => null)) as unknown
    return detectFxEmbedUserSuspended(payload)
  } catch {
    return null
  }
}

/** 检测已登录 X 页面中的官方冻结/永久只读横幅与申诉入口（仅查警告框与申诉区，避免推文正文误判）。 */
export async function probeSuspendedBannerFromPage(page: Page): Promise<string | null> {
  if (isSuspendedUrl(page.url())) {
    return 'X 账号已被跳转至冻结/限制页面（Suspended），不可用于采集'
  }
  try {
    const hit = await page.evaluate((patternSource) => {
      const scope = globalThis as unknown as {
        document?: {
          querySelectorAll?: (sel: string) => Iterable<{ textContent?: string | null; href?: string | null }>
        }
      }
      const doc = scope.document
      if (!doc?.querySelectorAll) return null
      const re = new RegExp(patternSource, 'i')
      const selectors = [
        '[role="alert"]',
        '[data-testid="emptyState"]',
        '[data-testid="sheetDialog"]',
        '[data-testid="toast"]',
        '[data-testid="TopBanner"]',
        '[data-testid="primaryColumn"] h1',
        '[data-testid="primaryColumn"] h2',
        'a[href*="appeals"]',
        'a[href*="suspended"]'
      ]
      for (const sel of selectors) {
        for (const el of doc.querySelectorAll(sel)) {
          const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim()
          if (text && re.test(text)) return text.slice(0, 120)
          const href = typeof el.href === 'string' ? el.href : ''
          if (href && /(?:appeals|account\/suspended)/i.test(href) && re.test(text || href)) {
            return text ? text.slice(0, 120) : href
          }
        }
      }
      return null
    }, SUSPENDED_DOM_RE.source)
    return hit ? `账号已被 X 官方冻结（页面提示：${hit}）` : null
  } catch {
    return null
  }
}
