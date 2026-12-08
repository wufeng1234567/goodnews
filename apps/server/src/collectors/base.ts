import type { ErrorCode } from '@goodnews/contracts'

export type CollectorError = Error & { code: ErrorCode }

export function collectorError(code: ErrorCode, message: string): CollectorError {
  return Object.assign(new Error(message), { code })
}

export function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
}

export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

export function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

export function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

export function unixToIso(value: unknown): string | null {
  const seconds = asNumber(value, 0)
  if (seconds <= 0) return null
  return new Date(seconds * 1000).toISOString()
}

/** 清理各平台返回的地址文本（去除 `IP属地：` / `属地：` 前缀与多余空白） */
export function normalizeIpLocation(value: unknown): string | null {
  const raw = asString(value).replace(/\u200b/g, '').trim()
  if (!raw) return null
  const clean = raw.replace(/^(?:IP\s*属地|ip\s*属地|属地|来自)\s*[:：]?\s*/i, '').trim()
  return clean || null
}

export function uniqueDomains(urls: string[]): string[] {
  const domains = new Set<string>()
  for (const url of urls) {
    try {
      domains.add(new URL(url).hostname.toLowerCase())
    } catch {
      // 忽略非法 URL
    }
  }
  return Array.from(domains)
}
