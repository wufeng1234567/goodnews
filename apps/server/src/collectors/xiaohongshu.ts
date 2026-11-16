import type { CollectedContent } from './types.js'
import { collectorError } from './base.js'

const NOTE_PATTERNS = [/\/explore\/([0-9a-zA-Z]+)/, /\/discovery\/item\/([0-9a-zA-Z]+)/]

export function isXiaohongshuUrl(input: string): boolean {
  return /https?:\/\/(?:www\.)?xiaohongshu\.com\//i.test(input) || /xhslink\.com/i.test(input)
}

export function parseXiaohongshuNoteId(input: string): string | null {
  for (const pattern of NOTE_PATTERNS) {
    const match = input.match(pattern)
    if (match?.[1]) return match[1]
  }
  return null
}

export function parseXiaohongshuXsecToken(input: string): string | null {
  try {
    const url = new URL(input)
    return url.searchParams.get('xsec_token')
  } catch {
    return null
  }
}

export async function fetchXiaohongshuContent(): Promise<CollectedContent> {
  throw collectorError(
    'CAPABILITY_UNAVAILABLE',
    '小红书 Web API 需要 x-s/x-t 请求签名（由页面 JS 生成），纯 Cookie 无法稳定通过；当前版本未启用小红书采集，未做任何伪造'
  )
}
