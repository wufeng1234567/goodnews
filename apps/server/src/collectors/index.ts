import type { Platform } from './types.js'
import { collectorError } from './base.js'
import { detectPlatformByUrl } from './url.js'
import { parseBilibiliUrl, fetchBilibiliVideo } from './bilibili.js'

export function detectPlatform(url: string): Platform {
  const platform = detectPlatformByUrl(url)
  if (platform) return platform
  throw collectorError(
    'INVALID_ARGUMENT',
    '无法识别的平台链接，目前支持 Bilibili / 抖音 / 小红书 / 淘宝天猫 / 京东'
  )
}

export async function fetchContent(url: string, signal: AbortSignal, cookie?: string) {
  const platform = detectPlatform(url)
  if (platform === 'bilibili') {
    const target = parseBilibiliUrl(url)
    if (!target) throw collectorError('INVALID_ARGUMENT', '无法解析 Bilibili 链接')
    return fetchBilibiliVideo(target, signal, cookie)
  }
  throw collectorError('CAPABILITY_UNAVAILABLE', `${platform} 内容详情由对应平台评论采集器直接返回`)
}

export type { Platform, CollectedContent, CollectedComment } from './types.js'
export { fetchBilibiliComments } from './bilibili.js'
export { fetchTaobaoProductReviews } from './taobao.js'
export { fetchJdProductReviews } from './jd.js'
export { detectPlatformByUrl, extractFirstUrl, isDeadEcommerceUrl, normalizeSourceUrl } from './url.js'
