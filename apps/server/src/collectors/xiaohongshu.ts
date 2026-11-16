import type { CollectedContent } from './types.js'
import { collectorError } from './base.js'

export function isXiaohongshuUrl(input: string): boolean {
  return /https?:\/\/(?:www\.)?xiaohongshu\.com\//i.test(input)
}

export async function fetchXiaohongshuContent(): Promise<CollectedContent> {
  throw collectorError(
    'CAPABILITY_UNAVAILABLE',
    '小红书采集需要登录态与页面上下文（或纯算签名），当前未启用；请查看 README「可选依赖」'
  )
}
