import type { CollectedContent } from './types.js'
import { collectorError } from './base.js'

const SHARE_URL = /https?:\/\/(?:v\.douyin\.com|www\.douyin\.com)\/[^\s]+/i

export function parseDouyinUrl(input: string): string | null {
  const match = input.match(SHARE_URL)
  return match?.[0] ?? null
}

export function extractAwemeId(url: string): string | null {
  const match = url.match(/\/(?:video|note)\/(\d{6,})/)
  return match?.[1] ?? null
}

export async function fetchDouyinContent(): Promise<CollectedContent> {
  throw collectorError(
    'CAPABILITY_UNAVAILABLE',
    '抖音详情与评论接口需要 websign 签名与登录态，当前版本尚未接入；可先使用 Bilibili，或等待 Phase 3 spike 结果'
  )
}
