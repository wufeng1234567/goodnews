import type {
  CollectCandidateAdvisory,
  KeywordSearchChannelStat,
  KeywordSearchItem,
  KeywordSearchTimeRange
} from '@goodnews/contracts'
import {
  discoverSocialVideos,
  evaluateCollectCandidate
} from '../comments/discover.js'
import { normalizeGlobalUrl } from '../hot/triage/layer1-clean.js'
import { cleanText } from '../ingest/clean.js'
import {
  CHANNEL_LABELS,
  extractTagsFromText,
  isResellerOrAd,
  makeItemId
} from './channels.js'

const HALF_YEAR_MS = 180 * 86_400_000
const ONE_YEAR_MS = 365 * 86_400_000

/**
 * 免登录运行 B 站视频发现通道，并附带评论采集价值评估（collectAdvisory）。
 */
export async function runBilibiliSearchChannel(
  query: string | null,
  timeRange: KeywordSearchTimeRange = '30d',
  signal?: AbortSignal
): Promise<{ stat: KeywordSearchChannelStat; items: KeywordSearchItem[] }> {
  const cleanedQuery = query?.trim() ?? ''
  if (!cleanedQuery) {
    return {
      stat: {
        channel: 'bilibili',
        label: CHANNEL_LABELS.bilibili,
        status: 'skipped',
        count: 0,
        message: '当前范围未启用 B 站视频'
      },
      items: []
    }
  }

  const res = await discoverSocialVideos(
    { query: cleanedQuery, order: timeRange === '24h' ? 'pubdate' : 'smart', limit: 14 },
    { ...(signal ? { signal } : {}) }
  )

  if (!res.ok) {
    return {
      stat: {
        channel: 'bilibili',
        label: CHANNEL_LABELS.bilibili,
        status: 'failed',
        count: 0,
        message: res.error ?? 'B 站视频检索失败'
      },
      items: []
    }
  }

  const items: KeywordSearchItem[] = res.items.map((video) => {
    const url = normalizeGlobalUrl(video.url)
    const combined = cleanText(`${video.title} ${video.description}`)
    const qualityHints = [
      video.advisory.contentKindLabel,
      video.advisory.tier === 'recommended'
        ? '推荐采热评'
        : video.advisory.tier === 'low_value'
          ? '评论过少'
          : ''
    ].filter(Boolean)

    return {
      id: makeItemId('bilibili', url),
      channel: 'bilibili',
      sourceName: 'B站视频',
      region: 'domestic',
      title: video.title,
      zhBrief: null,
      summary: video.description.slice(0, 280),
      url,
      author: video.author,
      publishedAt: video.publishedAt,
      metrics: {
        views: video.playCount,
        comments: video.commentCount,
        favorites: video.favoriteCount,
        danmaku: video.danmakuCount
      },
      isAdOrReseller: isResellerOrAd(combined),
      tags: extractTagsFromText(combined),
      ...(qualityHints.length > 0 ? { qualityHints } : {}),
      collectAdvisory: video.advisory
    }
  })

  return {
    stat: {
      channel: 'bilibili',
      label: CHANNEL_LABELS.bilibili,
      status: items.length > 0 ? 'ok' : 'empty',
      count: items.length,
      message: items.length > 0 ? null : '未检索到相关 B 站视频'
    },
    items
  }
}

export function detectSocialPlatformFromUrl(
  url: string
): 'bilibili' | 'douyin' | 'xiaohongshu' | 'taobao' | 'jd' | null {
  if (/bilibili\.com\/video\//i.test(url)) return 'bilibili'
  if (/douyin\.com\//i.test(url)) return 'douyin'
  if (/xiaohongshu\.com\//i.test(url)) return 'xiaohongshu'
  if (/(?:^|\/\/|\.)(?:taobao\.com|tmall\.com|tmall\.hk|tb\.cn)(?:\/|\?|$)/i.test(url)) return 'taobao'
  if (/(?:^|\/\/|\.)(?:jd\.com|jd\.hk|3\.cn|jingxi\.com)(?:\/|\?|$)/i.test(url)) return 'jd'
  return null
}

function buildEcommerceAdvisory(
  platform: 'taobao' | 'jd',
  item: KeywordSearchItem
): CollectCandidateAdvisory {
  const count = item.metrics.comments
  const rich = typeof count === 'number' && count >= 30
  const label = platform === 'taobao' ? '淘宝/天猫商品评价' : '京东商品评价'
  return {
    score: rich ? 68 : 52,
    tier: rich ? 'recommended' : 'worth_trying',
    contentKind: 'general',
    contentKindLabel: label,
    poolLabel: count === undefined ? '电商评价池' : count >= 300 ? '千评深水池' : rich ? '高价值评价池' : '轻量评价池',
    commercialSuspect: false,
    reason: `${label}（默认安全探测，支持小号低频取评或粘贴/抓包 JSON 分析）`,
    suggestedBudget: {
      sortMode: 'hot',
      maxParentPages: 2,
      includeReplies: true,
      maxReplyRoots: 0,
      maxReplyPagesPerRoot: 1,
      estimatedRequests: 2
    }
  }
}

/**
 * 为 web / zh_guides 中命中社媒视频/笔记或电商商品的条目补全轻量采集价值评估（collectAdvisory）。
 */
export function attachCollectAdvisoryToSearchItems(
  items: KeywordSearchItem[]
): KeywordSearchItem[] {
  return items.map((item) => {
    if (item.collectAdvisory) return item
    if (item.channel !== 'web' && item.channel !== 'zh_guides') return item
    const platform = detectSocialPlatformFromUrl(item.url)
    if (!platform) return item
    if (platform === 'taobao' || platform === 'jd') {
      return { ...item, collectAdvisory: buildEcommerceAdvisory(platform, item) }
    }

    const advisory = evaluateCollectCandidate({
      platform,
      title: item.title,
      description: item.summary,
      author: item.author,
      ...(item.metrics.views !== undefined ? { playCount: item.metrics.views } : {}),
      ...(item.metrics.comments !== undefined ? { commentCount: item.metrics.comments } : {}),
      ...(item.metrics.danmaku !== undefined ? { danmakuCount: item.metrics.danmaku } : {}),
      ...(item.metrics.favorites !== undefined ? { favoriteCount: item.metrics.favorites } : {}),
      publishedAt: item.publishedAt
    })

    return { ...item, collectAdvisory: advisory }
  })
}

/**
 * 避免半年内高评经典 B 站横评视频被默认 30d 时间窗口全部滤光。
 */
export function relaxBilibiliEvergreen(
  allItems: KeywordSearchItem[],
  strictKept: KeywordSearchItem[],
  timeRange: KeywordSearchTimeRange,
  alreadyRelaxed: boolean,
  nowMs = Date.now()
): { kept: KeywordSearchItem[]; relaxed: boolean } {
  if (timeRange === 'all' || allItems.length === 0 || strictKept.length >= 3) {
    return { kept: strictKept, relaxed: alreadyRelaxed }
  }

  const keptUrls = new Set(strictKept.map((i) => i.url))
  const pickWithin = (windowMs: number) =>
    allItems.filter((item) => {
      if (keptUrls.has(item.url)) return false
      const highValue =
        item.collectAdvisory?.tier === 'recommended' ||
        item.collectAdvisory?.contentKind === 'multi_review' ||
        item.collectAdvisory?.contentKind === 'pitfall_debunk' ||
        (item.metrics.comments ?? 0) >= 30
      if (!highValue) return false
      if (!item.publishedAt) return true
      const ts = Date.parse(item.publishedAt)
      return Number.isFinite(ts) && nowMs - ts <= windowMs
    })

  const halfYearExtras = pickWithin(HALF_YEAR_MS)
  const extras = halfYearExtras.length > 0 ? halfYearExtras : pickWithin(ONE_YEAR_MS)
  if (extras.length === 0) {
    return { kept: strictKept, relaxed: alreadyRelaxed }
  }
  return {
    kept: [...strictKept, ...extras].slice(0, 14),
    relaxed: true
  }
}

/**
 * 在全网排序中适度提升高质量 B 站横评/避坑视频的权重，同时降权低评视频。
 */
export function bilibiliRankBonus(item: KeywordSearchItem): number {
  if (item.channel !== 'bilibili' || !item.collectAdvisory) return 0
  const { tier, contentKind } = item.collectAdvisory
  if (tier === 'recommended') {
    const kindExtra = contentKind === 'multi_review' || contentKind === 'pitfall_debunk' ? 5 : 0
    return 12 + kindExtra
  }
  if (tier === 'worth_trying') return 4
  return -10
}
