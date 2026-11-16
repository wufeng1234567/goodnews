import type { Platform } from './types.js'
import { collectorError } from './base.js'
import { isXiaohongshuUrl, fetchXiaohongshuContent } from './xiaohongshu.js'
import { parseDouyinUrl, fetchDouyinContent } from './douyin.js'
import { parseBilibiliUrl, fetchBilibiliVideo } from './bilibili.js'

export function detectPlatform(url: string): Platform {
  if (parseBilibiliUrl(url)) return 'bilibili'
  if (parseDouyinUrl(url)) return 'douyin'
  if (isXiaohongshuUrl(url)) return 'xiaohongshu'
  throw collectorError('INVALID_ARGUMENT', '无法识别的平台链接，目前支持 Bilibili / 抖音 / 小红书')
}

export async function fetchContent(url: string, signal: AbortSignal, cookie?: string) {
  const platform = detectPlatform(url)
  if (platform === 'bilibili') {
    const target = parseBilibiliUrl(url)
    if (!target) throw collectorError('INVALID_ARGUMENT', '无法解析 Bilibili 链接')
    return fetchBilibiliVideo(target, signal, cookie)
  }
  if (platform === 'douyin') return fetchDouyinContent()
  return fetchXiaohongshuContent()
}

export type { Platform, CollectedContent, CollectedComment } from './types.js'
export { fetchBilibiliComments } from './bilibili.js'
