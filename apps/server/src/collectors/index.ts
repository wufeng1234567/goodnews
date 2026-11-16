import type { Platform } from './types.js'
import { collectorError } from './base.js'
import { detectPlatformByUrl } from './url.js'
import { parseBilibiliUrl, fetchBilibiliVideo } from './bilibili.js'

export function detectPlatform(url: string): Platform {
  const platform = detectPlatformByUrl(url)
  if (platform) return platform
  throw collectorError(
    'INVALID_ARGUMENT',
    '无法识别的平台链接，目前支持 Bilibili / 抖音 / 小红书'
  )
}

export async function fetchContent(url: string, signal: AbortSignal, cookie?: string) {
  const platform = detectPlatform(url)
  if (platform === 'bilibili') {
    const target = parseBilibiliUrl(url)
    if (!target) throw collectorError('INVALID_ARGUMENT', '无法解析 Bilibili 链接')
    return fetchBilibiliVideo(target, signal, cookie)
  }
  if (platform === 'douyin') {
    throw collectorError('CAPABILITY_UNAVAILABLE', '抖音详情由评论采集链路处理')
  }
  throw collectorError('CAPABILITY_UNAVAILABLE', '小红书详情由小红书采集器返回')
}

export type { Platform, CollectedContent, CollectedComment } from './types.js'
export { fetchBilibiliComments } from './bilibili.js'
export { detectPlatformByUrl, extractFirstUrl, normalizeSourceUrl } from './url.js'
