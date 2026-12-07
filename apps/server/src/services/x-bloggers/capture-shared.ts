import type { XBloggerTimeRange } from '@goodnews/contracts'
import type { Page } from 'playwright-core'
import {
  extractXCookieHeader,
  hasValidXCookieSnapshot,
  launchSilentXCaptureSession,
  parseXCookieHeader,
  type SilentXCaptureSession
} from '../credentials/x-cdp.js'
import type { ParsedXBloggerTweet } from '../hot/x-parser.js'

const TIME_RANGE_HOURS: Record<XBloggerTimeRange, number> = {
  '24h': 24,
  '7d': 24 * 7,
  '30d': 24 * 30,
  '90d': 24 * 90
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function isLoginRedirect(url: string): boolean {
  return /\/i\/flow\/login|\/i\/jf\/onboarding|\/login/i.test(url)
}

export function extractGraphqlOperation(url: string): string | null {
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

export function bloggerTimeCutoffMs(timeRange: XBloggerTimeRange, nowMs = Date.now()): number {
  return nowMs - TIME_RANGE_HOURS[timeRange] * 3_600_000
}

export function formatYmd(ms: number): string {
  const d = new Date(ms)
  const y = d.getUTCFullYear()
  const m = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function filterTweetsByTime(
  tweets: ParsedXBloggerTweet[],
  cutoffMs: number
): ParsedXBloggerTweet[] {
  return tweets.filter((t) => {
    if (!t.publishedAt) return true
    const ts = Date.parse(t.publishedAt)
    return !Number.isFinite(ts) || ts >= cutoffMs
  })
}

export async function openXSessionPage(
  dataDir: string,
  accountId: string,
  cookieHeader: string
): Promise<{ session: SilentXCaptureSession; page: Page }> {
  const session = await launchSilentXCaptureSession(dataDir, { accountId })
  const currentCookies = await extractXCookieHeader(session.context)
  if (!hasValidXCookieSnapshot(currentCookies)) {
    const parsed = parseXCookieHeader(cookieHeader)
    if (parsed.length > 0) {
      await session.context.addCookies(parsed)
    }
  }
  const page = await session.context.newPage()
  page.setDefaultTimeout(20_000)
  return { session, page }
}
