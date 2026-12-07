import { fetch } from 'undici'
import type {
  CollectCandidateAdvisory,
  CollectContentKind,
  CollectWorthinessTier,
  DiscoverSocialVideosInput,
  DiscoverSocialVideosOrder,
  DiscoverSocialVideosResult,
  SocialVideoCandidate
} from '@goodnews/contracts'
import { asArray, asNumber, asRecord, asString, unixToIso } from '../../collectors/base.js'
import {
  encodeWbiParams,
  ensureBilibiliGuestBuvid,
  getBilibiliWbiKeys
} from '../../collectors/bilibili-wbi.js'
import { cleanText, decodeEntities } from '../ingest/clean.js'

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const BILIBILI_WBI_SEARCH_URL = 'https://api.bilibili.com/x/web-interface/wbi/search/type'
const BILIBILI_SPI_URL = 'https://api.bilibili.com/x/frontend/finger/spi'
const DISCOVER_TIMEOUT_MS = 15_000
const SPI_CACHE_TTL_MS = 12 * 60 * 60 * 1000
const EIGHTEEN_MONTHS_MS = 548 * 86_400_000

let cachedSpiCookie: { value: string; expiresAt: number } | null = null

async function resolveSearchCookie(
  signal: AbortSignal,
  existingCookie?: string,
  forceRefreshSpi = false
): Promise<string> {
  if (existingCookie?.trim()) return existingCookie.trim()
  const now = Date.now()
  if (!forceRefreshSpi && cachedSpiCookie && cachedSpiCookie.expiresAt > now) {
    return cachedSpiCookie.value
  }
  const baseCookie = await ensureBilibiliGuestBuvid(signal, existingCookie)
  try {
    const spiRes = await fetch(BILIBILI_SPI_URL, {
      headers: {
        'user-agent': UA,
        referer: 'https://www.bilibili.com/',
        accept: 'application/json',
        ...(baseCookie ? { cookie: baseCookie } : {})
      },
      signal
    })
    if (spiRes.ok) {
      const spiJson = asRecord(await spiRes.json())
      const spiData = asRecord(spiJson.data)
      const b3 = asString(spiData.b_3).trim()
      const b4 = asString(spiData.b_4).trim()
      if (b3 && b4) {
        const merged = `buvid3=${b3}; buvid4=${encodeURIComponent(b4)}`
        cachedSpiCookie = { value: merged, expiresAt: now + SPI_CACHE_TTL_MS }
        return merged
      }
    }
  } catch {
    // 忽略 spi 指纹端点不可达，优雅降级使用 buvid3
  }
  return baseCookie
}

const MULTI_REVIEW_RE =
  /横评|测评|实测|盲测|对比|\d+\s*款|红黑榜|从夯到拉|深扒|拆解|实验室|评测/i
const PITFALL_DEBUNK_RE =
  /避雷|避坑|拔草|踩雷|翻车|智商税|吐槽|差评|别买|慎买|黑榜/i
const OFFICIAL_AUTHOR_RE = /官方|旗舰店|自营/i
const OFFICIAL_PROMO_TEXT_RE =
  /直播切片|领券|专属链接|拍1发|下单立减|官方旗舰|活动通知/i
const SINGLE_SEED_RE = /种草|好物|分享|回购|自用|爱用|开箱|推荐/i
const SINGLE_SEED_COMMERCIAL_RE = /旗舰|链接|券|下单|橱窗|种草|好物推荐|必买/i

const CONTENT_KIND_LABELS: Record<CollectContentKind, string> = {
  multi_review: '多品横评/实测',
  pitfall_debunk: '避坑/拔草',
  official_or_promo: '官方/带货宣发',
  single_seed: '单品种草/开箱',
  general: '常规讨论'
}

export type EvaluateCollectCandidateInput = {
  platform: 'bilibili' | 'douyin' | 'xiaohongshu'
  title: string
  description?: string
  author?: string | null
  playCount?: number
  commentCount?: number
  danmakuCount?: number
  favoriteCount?: number
  publishedAt?: string | null
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function computeDiscussionRatePct(playCount?: number, commentCount?: number): number {
  if (
    typeof playCount === 'number' &&
    Number.isFinite(playCount) &&
    playCount > 0 &&
    typeof commentCount === 'number' &&
    Number.isFinite(commentCount) &&
    commentCount >= 0
  ) {
    return Math.round((commentCount / playCount) * 10000) / 100
  }
  return 0
}

function classifyContentKind(
  text: string,
  author: string
): { contentKind: CollectContentKind; contentKindLabel: string } {
  if (author && OFFICIAL_AUTHOR_RE.test(author)) {
    return { contentKind: 'official_or_promo', contentKindLabel: CONTENT_KIND_LABELS.official_or_promo }
  }
  if (MULTI_REVIEW_RE.test(text)) {
    return { contentKind: 'multi_review', contentKindLabel: CONTENT_KIND_LABELS.multi_review }
  }
  if (PITFALL_DEBUNK_RE.test(text)) {
    return { contentKind: 'pitfall_debunk', contentKindLabel: CONTENT_KIND_LABELS.pitfall_debunk }
  }
  if (OFFICIAL_PROMO_TEXT_RE.test(text)) {
    return { contentKind: 'official_or_promo', contentKindLabel: CONTENT_KIND_LABELS.official_or_promo }
  }
  if (SINGLE_SEED_RE.test(text)) {
    return { contentKind: 'single_seed', contentKindLabel: CONTENT_KIND_LABELS.single_seed }
  }
  return { contentKind: 'general', contentKindLabel: CONTENT_KIND_LABELS.general }
}

function resolvePoolLabel(commentCount: number | undefined): string {
  if (commentCount === undefined) return '待探明评论池'
  if (commentCount < 5) return '评论过少'
  if (commentCount < 30) return '轻量评论池'
  if (commentCount < 300) return '高价值评论池'
  return '千评深水池'
}

function resolveSuggestedBudget(
  platform: EvaluateCollectCandidateInput['platform'],
  commentCount: number | undefined,
  commercialSuspect: boolean
): CollectCandidateAdvisory['suggestedBudget'] {
  if (platform === 'xiaohongshu') {
    return {
      sortMode: 'hot',
      maxParentPages: 1,
      includeReplies: false,
      maxReplyRoots: 0,
      maxReplyPagesPerRoot: 1,
      estimatedRequests: 1
    }
  }
  if (commentCount !== undefined && commentCount < 25) {
    return {
      sortMode: 'hot',
      maxParentPages: 1,
      includeReplies: true,
      maxReplyRoots: 3,
      maxReplyPagesPerRoot: 1,
      estimatedRequests: 4
    }
  }
  if ((commentCount !== undefined && commentCount > 200) || commercialSuspect) {
    return {
      sortMode: 'hot',
      maxParentPages: 4,
      includeReplies: true,
      maxReplyRoots: 8,
      maxReplyPagesPerRoot: 1,
      estimatedRequests: 12
    }
  }
  return {
    sortMode: 'hot',
    maxParentPages: 3,
    includeReplies: true,
    maxReplyRoots: 5,
    maxReplyPagesPerRoot: 1,
    estimatedRequests: 8
  }
}

/**
 * 评估社媒视频/笔记的评论采集价值与建议抓取预算。
 */
export function evaluateCollectCandidate(
  input: EvaluateCollectCandidateInput
): CollectCandidateAdvisory {
  const combinedText = `${input.title ?? ''} ${input.description ?? ''}`.trim()
  const author = (input.author ?? '').trim()
  const commentCount =
    typeof input.commentCount === 'number' && Number.isFinite(input.commentCount)
      ? Math.max(0, Math.floor(input.commentCount))
      : undefined
  const playCount =
    typeof input.playCount === 'number' && Number.isFinite(input.playCount)
      ? Math.max(0, input.playCount)
      : undefined
  const favoriteCount =
    typeof input.favoriteCount === 'number' && Number.isFinite(input.favoriteCount)
      ? Math.max(0, input.favoriteCount)
      : 0

  const { contentKind, contentKindLabel } = classifyContentKind(combinedText, author)
  const commercialSuspect =
    contentKind === 'official_or_promo' ||
    (contentKind === 'single_seed' && SINGLE_SEED_COMMERCIAL_RE.test(combinedText))
  const discussionRatePct = computeDiscussionRatePct(playCount, commentCount)
  const poolLabel = resolvePoolLabel(commentCount)
  const suggestedBudget = resolveSuggestedBudget(input.platform, commentCount, commercialSuspect)

  if (commentCount !== undefined && commentCount < 5) {
    const score = Math.min(22, 8 + commentCount * 3)
    const baseReason = `仅 ${commentCount} 条评论，样本不足无需抓取`
    return {
      score,
      tier: 'low_value',
      contentKind,
      contentKindLabel,
      poolLabel,
      commercialSuspect,
      reason:
        input.platform === 'xiaohongshu' ? `${baseReason}（小红书默认免登录正文）` : baseReason,
      suggestedBudget
    }
  }

  let score = 0
  switch (contentKind) {
    case 'multi_review':
      score += 24
      break
    case 'pitfall_debunk':
      score += 20
      break
    case 'general':
      score += 8
      break
    case 'single_seed':
      score += 4
      break
    case 'official_or_promo':
      score -= 18
      break
  }

  if (commentCount !== undefined) {
    if (commentCount >= 300) score += 42
    else if (commentCount >= 80) score += 36
    else if (commentCount >= 30) score += 30
    else if (commentCount >= 10) score += 20
    else score += 12
  } else if (input.platform === 'bilibili') {
    score += 18
  } else if (input.platform === 'douyin') {
    score += 14
  } else {
    score += 10
  }

  if (discussionRatePct >= 0.5) score += 14
  else if (discussionRatePct >= 0.2) score += 10

  if (favoriteCount >= 200) score += 6

  if (input.publishedAt) {
    const ts = Date.parse(input.publishedAt)
    if (Number.isFinite(ts) && Date.now() - ts <= EIGHTEEN_MONTHS_MS) {
      score += 8
    }
  }

  score = clamp(Math.round(score), 0, 100)
  if (input.platform === 'xiaohongshu') {
    score = Math.min(75, score)
  }

  const tier: CollectWorthinessTier =
    score >= 65 ? 'recommended' : score >= 38 ? 'worth_trying' : 'low_value'

  const reasonParts: string[] = [
    contentKindLabel,
    commentCount !== undefined ? `${poolLabel}（${commentCount}评）` : poolLabel
  ]
  if (discussionRatePct >= 0.2) {
    reasonParts.push(`议论比 ${discussionRatePct}%`)
  }
  if (commercialSuspect) {
    reasonParts.push('疑似官方/带货宣发，建议深挖楼中楼验证')
  }
  if (input.platform === 'xiaohongshu') {
    reasonParts.push('默认免登录正文')
  }

  return {
    score,
    tier,
    contentKind,
    contentKindLabel,
    poolLabel,
    commercialSuspect,
    reason: reasonParts.join(' · '),
    suggestedBudget
  }
}

function cleanBilibiliHtml(raw: string): string {
  const withoutEm = raw.replace(/<\/?em\b[^>]*>/gi, '').replace(/<[^>]+>/g, '')
  return cleanText(decodeEntities(withoutEm))
}

function normalizeBilibiliPic(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (trimmed.startsWith('//')) return `https:${trimmed}`
  return trimmed
}

function toSafeCount(value: unknown): number {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    const wanMatch = trimmed.match(/^([0-9]+(?:\.[0-9]+)?)\s*万$/)
    if (wanMatch?.[1]) return Math.floor(Number(wanMatch[1]) * 10_000)
  }
  const num = Number(value)
  return Number.isFinite(num) && num >= 0 ? Math.floor(num) : 0
}

function sortCandidates(
  candidates: SocialVideoCandidate[],
  order: DiscoverSocialVideosOrder
): SocialVideoCandidate[] {
  if (order === 'totalrank') return candidates
  const copy = [...candidates]
  if (order === 'comments') {
    copy.sort((a, b) => b.commentCount - a.commentCount || b.advisory.score - a.advisory.score)
    return copy
  }
  if (order === 'click') {
    copy.sort((a, b) => b.playCount - a.playCount || b.commentCount - a.commentCount)
    return copy
  }
  if (order === 'pubdate') {
    copy.sort((a, b) => {
      const ta = a.publishedAt ? Date.parse(a.publishedAt) : 0
      const tb = b.publishedAt ? Date.parse(b.publishedAt) : 0
      return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0)
    })
    return copy
  }
  // 'smart'（默认）：按采集价值评分降序，同分按评论数降序
  copy.sort((a, b) => b.advisory.score - a.advisory.score || b.commentCount - a.commentCount)
  return copy
}

/**
 * 免登录 WBI 发现值得采集热评的 B 站视频候选列表。
 */
export async function discoverSocialVideos(
  input: DiscoverSocialVideosInput,
  options: { cookie?: string; signal?: AbortSignal } = {}
): Promise<DiscoverSocialVideosResult> {
  const query = input.query.trim()
  const order: DiscoverSocialVideosOrder = input.order ?? 'smart'
  const limit = Math.min(25, Math.max(1, input.limit ?? 15))
  const fetchStrategy: 'wbi_guest' | 'wbi_cookie' = options.cookie?.trim()
    ? 'wbi_cookie'
    : 'wbi_guest'

  if (!query) {
    return {
      ok: false,
      query: '',
      order,
      totalMatched: 0,
      recommendedCount: 0,
      items: [],
      fetchStrategy,
      warnings: [],
      error: '搜索关键词不能为空'
    }
  }

  const warnings: string[] = []
  const timeout = AbortSignal.timeout(DISCOVER_TIMEOUT_MS)
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout

  try {
    let effectiveCookie = await resolveSearchCookie(signal, options.cookie)
    const wbiKeys = await getBilibiliWbiKeys(signal, effectiveCookie)

    const searchParams: Record<string, string | number> = {
      search_type: 'video',
      keyword: query,
      page: 1,
      page_size: Math.min(25, Math.max(12, limit)),
      order: order === 'pubdate' || order === 'click' ? order : 'totalrank'
    }

    let qs: string
    if (wbiKeys) {
      qs = encodeWbiParams(searchParams, wbiKeys.imgKey, wbiKeys.subKey)
    } else {
      warnings.push('bilibili_wbi_keys_unavailable')
      qs = new URLSearchParams(
        Object.entries(searchParams).map(([k, v]): [string, string] => [k, String(v)])
      ).toString()
    }

    const requestSearch = async (cookieValue: string) => {
      const headers: Record<string, string> = {
        'user-agent': UA,
        referer: 'https://search.bilibili.com/',
        accept: 'application/json',
        'accept-language': 'zh-CN,zh;q=0.9'
      }
      if (cookieValue) headers.cookie = cookieValue
      return fetch(`${BILIBILI_WBI_SEARCH_URL}?${qs}`, { headers, signal })
    }

    let response = await requestSearch(effectiveCookie)

    if (response.status === 412) {
      return {
        ok: false,
        query,
        order,
        totalMatched: 0,
        recommendedCount: 0,
        items: [],
        fetchStrategy,
        warnings: [...warnings, 'bilibili_rate_limited'],
        error: 'B 站检索触发风控（HTTP 412），已保护性停止请求'
      }
    }

    if (!response.ok) {
      return {
        ok: false,
        query,
        order,
        totalMatched: 0,
        recommendedCount: 0,
        items: [],
        fetchStrategy,
        warnings: [...warnings, `bilibili_http_${response.status}`],
        error: `B 站检索返回 HTTP ${response.status}`
      }
    }

    let payload = asRecord(await response.json())
    let code = asNumber(payload.code, -1)
    let data = asRecord(payload.data)
    if (
      code === 0 &&
      asString(data.v_voucher) &&
      asArray(data.result).length === 0 &&
      !options.cookie?.trim()
    ) {
      cachedSpiCookie = null
      effectiveCookie = await resolveSearchCookie(signal, undefined, true)
      response = await requestSearch(effectiveCookie)
      if (response.ok) {
        payload = asRecord(await response.json())
        code = asNumber(payload.code, -1)
        data = asRecord(payload.data)
      }
    }

    if (code === -412 || code === -352) {
      return {
        ok: false,
        query,
        order,
        totalMatched: 0,
        recommendedCount: 0,
        items: [],
        fetchStrategy,
        warnings: [...warnings, 'bilibili_rate_limited'],
        error: `B 站检索触发风控（${code}），已保护性停止请求`
      }
    }

    if (code !== 0) {
      return {
        ok: false,
        query,
        order,
        totalMatched: 0,
        recommendedCount: 0,
        items: [],
        fetchStrategy,
        warnings: [...warnings, `bilibili_code_${code}`],
        error: `B 站检索返回错误（${code}）：${asString(payload.message, '未知错误')}`
      }
    }

    const rawResult = asArray(data.result)
    if (asString(data.v_voucher) && rawResult.length === 0) {
      return {
        ok: false,
        query,
        order,
        totalMatched: 0,
        recommendedCount: 0,
        items: [],
        fetchStrategy,
        warnings: [...warnings, 'bilibili_rate_limited'],
        error: 'B 站检索触发人机凭证（v_voucher），已保护性停止请求'
      }
    }
    const seen = new Set<string>()
    const candidates: SocialVideoCandidate[] = []

    for (const entry of rawResult) {
      const v = asRecord(entry)
      const bvid = asString(v.bvid).trim()
      const aid = asNumber(v.aid, 0) || asNumber(v.id, 0)
      if (!bvid && aid <= 0) continue

      const contentId = bvid || `av${aid}`
      if (seen.has(contentId)) continue
      seen.add(contentId)

      const title = cleanBilibiliHtml(asString(v.title))
      if (!title) continue

      const description = cleanBilibiliHtml(asString(v.description))
      const author = cleanText(decodeEntities(asString(v.author))) || null
      const authorMid = String(v.mid || '')
      const pic = normalizeBilibiliPic(asString(v.pic))
      const duration = asString(v.duration).trim() || null
      const publishedAt = unixToIso(v.pubdate)
      const playCount = toSafeCount(v.play)
      const commentCount = toSafeCount(v.review)
      const danmakuCount = toSafeCount(v.video_review)
      const favoriteCount = toSafeCount(v.favorites)
      const discussionRatePct = computeDiscussionRatePct(playCount, commentCount)

      const advisory = evaluateCollectCandidate({
        platform: 'bilibili',
        title,
        description,
        author,
        playCount,
        commentCount,
        danmakuCount,
        favoriteCount,
        publishedAt
      })

      candidates.push({
        platform: 'bilibili',
        contentId,
        ...(bvid ? { bvid } : {}),
        ...(aid > 0 ? { aid } : {}),
        url: bvid
          ? `https://www.bilibili.com/video/${bvid}`
          : `https://www.bilibili.com/video/av${aid}`,
        title,
        description,
        author,
        authorMid,
        pic,
        duration,
        publishedAt,
        playCount,
        commentCount,
        danmakuCount,
        favoriteCount,
        discussionRatePct,
        advisory
      })
    }

    const sorted = sortCandidates(candidates, order).slice(0, limit)
    const recommendedCount = sorted.filter((item) => item.advisory.tier === 'recommended').length
    const totalMatched = asNumber(data.numResults, 0) || sorted.length

    return {
      ok: true,
      query,
      order,
      totalMatched,
      recommendedCount,
      items: sorted,
      fetchStrategy,
      warnings
    }
  } catch (error) {
    return {
      ok: false,
      query,
      order,
      totalMatched: 0,
      recommendedCount: 0,
      items: [],
      fetchStrategy,
      warnings: [...warnings, 'bilibili_discover_failed'],
      error: error instanceof Error ? error.message : 'B 站视频发现异常'
    }
  }
}
