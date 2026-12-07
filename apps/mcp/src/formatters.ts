import type {
  IntelMemoryItem,
  KeywordSearchReport,
  ReadSourceComment,
  ReadSourceResult,
  XBloggerPostView
} from '@goodnews/contracts'

export type CompactableGlobalHotItem = {
  platform: string
  sourceName: string
  category: string
  score: number
  publishedAt?: string | null
  fetchedAt?: string
  title: string
  summary?: string
  zhBrief?: string | null
  matchedTags?: string[]
  url: string
}

export type CompactableHotItem = {
  source: string
  publishedAt?: string | null
  title: string
  summary?: string | null
  url: string
}

const DISPLAY_TZ = 'Asia/Shanghai'

const CHANNEL_PLATFORM_LABELS: Record<string, string> = {
  x: 'X (Twitter)',
  reddit: 'Reddit',
  github: 'GitHub',
  hn: 'Hacker News',
  web: '全网网页',
  bilibili: 'B站视频',
  domestic_news: '国内新闻',
  zh_guides: '中文社区/攻略'
}

const GLOBAL_PLATFORM_LABELS: Record<string, string> = {
  x: 'X (Twitter)',
  hackernews: 'Hacker News',
  reddit: 'Reddit',
  github: 'GitHub',
  huggingface: 'HuggingFace',
  v2ex: 'V2EX',
  nodeseek: 'NodeSeek',
  telegram: 'Telegram',
  rss: '海外媒体 RSS'
}

function isDateOnlyString(raw: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(raw.trim())
}

/** 将 ISO/日期字符串格式化为清晰的北京时间（YYYY-MM-DD HH:mm；纯日期串保留 YYYY-MM-DD，绝不臆造时刻）。 */
export function formatLocalTime(raw: string | null | undefined): string | null {
  if (!raw || !raw.trim()) return null
  const trimmed = raw.trim()
  if (isDateOnlyString(trimmed)) return trimmed
  const ms = Date.parse(trimmed)
  if (!Number.isFinite(ms)) return trimmed.slice(0, 19)
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: DISPLAY_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(new Date(ms))
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  const hh = get('hour') === '24' ? '00' : get('hour')
  return `${get('year')}-${get('month')}-${get('day')} ${hh}:${get('minute')}`
}

export function formatRelativeAge(raw: string | null | undefined, nowMs = Date.now()): string {
  if (!raw || !raw.trim()) return '日期未标明'
  const trimmed = raw.trim()
  const ms = Date.parse(isDateOnlyString(trimmed) ? `${trimmed}T00:00:00+08:00` : trimmed)
  if (!Number.isFinite(ms)) return '日期未标明'
  const diffMin = Math.max(0, Math.round((nowMs - ms) / 60_000))
  if (isDateOnlyString(trimmed)) {
    const diffDays = Math.floor((nowMs - ms) / 86_400_000)
    if (diffDays <= 0) return '今天'
    if (diffDays < 30) return `${diffDays}天前`
    return `${Math.round(diffDays / 30)}个月前`
  }
  if (diffMin < 60) return `${Math.max(1, diffMin)}分钟前`
  const diffHours = Math.round(diffMin / 60)
  if (diffHours < 24) return `${diffHours}小时前`
  const diffDays = Math.round(diffHours / 24)
  if (diffDays < 30) return `${diffDays}天前`
  return `${Math.round(diffDays / 30)}个月前`
}

export function formatPublishedTimeFields(raw: string | null | undefined, nowMs = Date.now()) {
  const formatted = formatLocalTime(raw)
  const publishedDate = formatted ? formatted.slice(0, 10) : null
  const publishedTime = formatted ?? '发布日期未标明'
  const age = formatRelativeAge(raw, nowMs)
  return {
    publishedAt: raw ?? null,
    publishedDate,
    publishedTime,
    age
  }
}

export function buildSourceCitation(params: {
  platform: string
  source: string
  author?: string | null
  publishedTime: string
  nowMs?: number
}): string {
  const today = (formatLocalTime(new Date(params.nowMs ?? Date.now()).toISOString()) ?? '').slice(0, 10)
  const parts = [`GoodNews · ${params.source || params.platform}`]
  if (params.author) parts.push(params.author)
  const timeLabel =
    params.publishedTime && params.publishedTime !== '发布日期未标明'
      ? params.publishedTime
      : `发布日期未标明，核验于 ${today}`
  parts.push(timeLabel)
  return `[${parts.join(' | ')}]`
}

export function currentServerTime(nowMs = Date.now()): string {
  return `${formatLocalTime(new Date(nowMs).toISOString()) ?? new Date(nowMs).toISOString()} (UTC+8)`
}

function clip(text: string | null | undefined, max = 180): string {
  const clean = (text ?? '').replace(/\s+/g, ' ').trim()
  if (clean.length <= max) return clean
  const sliced = clean.slice(0, max - 1)
  // 若截断点恰好落在 https://... URL 中间，则回退到该 URL 之前，避免产生残缺 t.co 链接
  const lastHttp = sliced.lastIndexOf('http')
  if (lastHttp > 16 && !/\s/.test(sliced.slice(lastHttp))) {
    return `${sliced.slice(0, lastHttp).trimEnd()}…`
  }
  return `${sliced}…`
}

function interleaveByAuthor(posts: XBloggerPostView[], limit: number): XBloggerPostView[] {
  const buckets = new Map<string, XBloggerPostView[]>()
  for (const post of posts) {
    const key = post.bloggerHandle.toLowerCase()
    const list = buckets.get(key)
    if (list) list.push(post)
    else buckets.set(key, [post])
  }
  if (buckets.size <= 1) return posts.slice(0, limit)

  const out: XBloggerPostView[] = []
  const queues = Array.from(buckets.values())
  while (out.length < limit) {
    let pushed = false
    for (const q of queues) {
      const next = q.shift()
      if (next) {
        out.push(next)
        pushed = true
        if (out.length >= limit) break
      }
    }
    if (!pushed) break
  }
  return out
}

export function compactSearchReport(
  report: KeywordSearchReport,
  options?: { includeAds?: boolean; limit?: number }
) {
  const includeAds = options?.includeAds === true
  const limit = Math.min(40, Math.max(1, options?.limit ?? 15))
  const allItems = report.items ?? []
  const filtered = includeAds ? allItems : allItems.filter((i) => !i.isAdOrReseller)
  const hiddenAdsCount = allItems.length - allItems.filter((i) => !i.isAdOrReseller).length

  const nowMs = Date.now()
  const xPoolRefreshedAt = report.xPoolLastRefreshedAt
  const xPoolRefreshedTime =
    xPoolRefreshedAt !== undefined ? formatLocalTime(xPoolRefreshedAt) ?? '尚未刷新' : undefined
  const xPoolStaleHours =
    xPoolRefreshedAt && Number.isFinite(Date.parse(xPoolRefreshedAt))
      ? Math.max(0, Math.round(((nowMs - Date.parse(xPoolRefreshedAt)) / 3_600_000) * 10) / 10)
      : null
  const xPoolStaleHint =
    xPoolRefreshedAt === null || (xPoolStaleHours !== null && xPoolStaleHours >= 2)
      ? `X 博主库距上次抓取已 ${xPoolStaleHours === null ? '尚未刷新' : `${xPoolStaleHours} 小时`}，如需捕捉突发新动态可先调 goodnews_x_refresh`
      : undefined
  return {
    serverTime: currentServerTime(nowMs),
    searchId: report.id,
    query: report.query,
    scope: report.scope,
    timeRange: report.timeRange,
    ...(report.focusPreset ? { focusPreset: report.focusPreset } : {}),
    intent: report.intent,
    totalReturned: filtered.length,
    hiddenAdsCount,
    ...(xPoolRefreshedTime !== undefined ? { xPoolRefreshedTime } : {}),
    ...(xPoolStaleHint ? { xPoolStaleHint } : {}),
    channelStats: report.channelStats.map((s) => ({
      channel: s.channel,
      status: s.status,
      count: s.count,
      ...(s.message ? { message: s.message } : {})
    })),
    warnings: report.warnings,
    items: filtered.slice(0, limit).map((item) => {
      const platform = CHANNEL_PLATFORM_LABELS[item.channel] ?? item.channel
      const author = item.author ? `@${item.author.replace(/^@+/, '')}` : null
      const timeFields = formatPublishedTimeFields(item.publishedAt, nowMs)
      return {
        channel: item.channel,
        platform,
        source: item.sourceName,
        author,
        ...timeFields,
        sourceCitation: buildSourceCitation({
          platform,
          source: item.sourceName,
          author,
          publishedTime: timeFields.publishedTime,
          nowMs
        }),
        title: clip(item.title, 120),
        summary: clip(item.summary, 180),
        ...(item.zhBrief ? { zhBrief: clip(item.zhBrief, 90) } : {}),
        metrics: item.metrics,
        tags: item.tags,
        ...(item.reputation ? { reputation: item.reputation } : {}),
        ...(item.qualityHints && item.qualityHints.length > 0
          ? { qualityHints: item.qualityHints }
          : {}),
        ...(item.collectAdvisory
          ? {
              collectAdvisory: {
                score: item.collectAdvisory.score,
                tier: item.collectAdvisory.tier,
                contentKindLabel: item.collectAdvisory.contentKindLabel,
                commercialSuspect: item.collectAdvisory.commercialSuspect,
                reason: item.collectAdvisory.reason,
                suggestedBudget: item.collectAdvisory.suggestedBudget
              }
            }
          : {}),
        url: item.url,
        ...(includeAds ? { isAdOrReseller: item.isAdOrReseller } : {})
      }
    })
  }
}

export function compactBloggerPosts(posts: XBloggerPostView[], limit = 20) {
  const safeLimit = Math.min(50, Math.max(1, limit))
  const nowMs = Date.now()
  return interleaveByAuthor(posts, safeLimit).map((p) => {
    const pubRaw = p.publishedAt ?? p.fetchedAt
    const updRaw = p.fetchedAt ?? p.publishedAt
    const handle = `@${p.bloggerHandle}`
    const timeFields = formatPublishedTimeFields(pubRaw, nowMs)
    return {
      platform: 'X (Twitter)',
      source: 'X · 关注博主库',
      handle,
      postType: p.postType,
      ...timeFields,
      sourceCitation: buildSourceCitation({
        platform: 'X (Twitter)',
        source: 'X · 关注博主库',
        author: handle,
        publishedTime: timeFields.publishedTime,
        nowMs
      }),
      metricsUpdatedAt: updRaw,
      metricsUpdatedTime: formatLocalTime(updRaw) ?? '发布日期未标明',
      likes: p.metrics?.likes ?? 0,
      retweets: p.metrics?.retweets ?? 0,
      replies: p.metrics?.replies ?? 0,
      title: clip(p.title, 110),
      summary: clip(p.summary, 200),
      ...(p.quotedText ? { quotedText: clip(p.quotedText, 120) } : {}),
      url: p.url
    }
  })
}

export function compactGlobalHotItems(items: CompactableGlobalHotItem[], limit = 20) {
  const safeLimit = Math.min(50, Math.max(1, limit))
  const nowMs = Date.now()
  return items.slice(0, safeLimit).map((item) => {
    const platformLabel = GLOBAL_PLATFORM_LABELS[item.platform] ?? item.platform
    const timeFields = formatPublishedTimeFields(item.publishedAt ?? item.fetchedAt ?? null, nowMs)
    return {
      platform: platformLabel,
      sourceName: item.sourceName,
      category: item.category,
      score: item.score,
      ...timeFields,
      sourceCitation: buildSourceCitation({
        platform: platformLabel,
        source: item.sourceName,
        publishedTime: timeFields.publishedTime,
        nowMs
      }),
      title: clip(item.title, 120),
      summary: clip(item.zhBrief ?? item.summary, 180),
      tags: item.matchedTags ?? [],
      url: item.url
    }
  })
}

export function compactDomesticHotItems(items: CompactableHotItem[], limit = 20) {
  const safeLimit = Math.min(50, Math.max(1, limit))
  const nowMs = Date.now()
  return items.slice(0, safeLimit).map((item) => {
    const timeFields = formatPublishedTimeFields(item.publishedAt ?? null, nowMs)
    return {
      platform: '国内热榜',
      source: item.source,
      ...timeFields,
      sourceCitation: buildSourceCitation({
        platform: '国内热榜',
        source: item.source,
        publishedTime: timeFields.publishedTime,
        nowMs
      }),
      title: clip(item.title, 120),
      summary: clip(item.summary, 180),
      url: item.url
    }
  })
}

export function formatReadSourceComment(c: ReadSourceComment, nowMs = Date.now()) {
  return {
    author: c.author,
    text: c.text,
    ...(c.score !== undefined ? { score: c.score } : {}),
    ...(c.url ? { url: c.url } : {}),
    ...(c.tag ? { tag: c.tag } : {}),
    ...(c.images && c.images.length > 0 ? { images: c.images } : {}),
    ...(c.links && c.links.length > 0 ? { links: c.links } : {}),
    ...(c.replyCount !== undefined ? { replyCount: c.replyCount } : {}),
    ...(c.stance ? { stance: c.stance } : {}),
    ...formatPublishedTimeFields(c.publishedAt, nowMs)
  }
}

export function formatReadSourceItem(res: ReadSourceResult, nowMs = Date.now()) {
  const timeFields = formatPublishedTimeFields(res.publishedAt, nowMs)
  const formattedComments = (res.comments ?? []).slice(0, 30).map((c) => formatReadSourceComment(c, nowMs))
  const formattedLinkedSources = res.linkedSources?.map((linked) => {
    const linkedTime = formatPublishedTimeFields(linked.publishedAt, nowMs)
    return {
      ...linked,
      ...linkedTime,
      sourceCitation: buildSourceCitation({
        platform: linked.platform,
        source: linked.source,
        author: linked.author,
        publishedTime: linkedTime.publishedTime,
        nowMs
      })
    }
  })
  return {
    ...res,
    ...(res.parentUrl ? { parentUrl: res.parentUrl } : {}),
    ...(res.quotedUrl ? { quotedUrl: res.quotedUrl } : {}),
    ...(res.collapsedLowSignalCount !== undefined
      ? { collapsedLowSignalCount: res.collapsedLowSignalCount }
      : {}),
    ...timeFields,
    sourceCitation: buildSourceCitation({
      platform: res.platform,
      source: res.source,
      author: res.author,
      publishedTime: timeFields.publishedTime,
      nowMs
    }),
    comments: formattedComments,
    ...(formattedLinkedSources && formattedLinkedSources.length > 0
      ? { linkedSources: formattedLinkedSources }
      : {})
  }
}

export function compactIntelMemoryItems(
  items: IntelMemoryItem[],
  limit = 15,
  nowMs = Date.now()
) {
  const safeLimit = Math.min(40, Math.max(1, limit))
  return items.slice(0, safeLimit).map((item) => {
    const timeFields = formatPublishedTimeFields(item.publishedAt, nowMs)
    return {
      id: item.id,
      platform: item.platform,
      source: item.source,
      author: item.author,
      ...timeFields,
      sourceCitation: buildSourceCitation({
        platform: item.platform,
        source: item.source,
        author: item.author,
        publishedTime: timeFields.publishedTime,
        nowMs
      }),
      title: clip(item.title, 140),
      summary: clip(item.summary, 240),
      contentSnippet: clip(item.contentSnippet, 360),
      hitCount: item.hitCount,
      updatedAt: item.updatedAt,
      updatedTime: formatLocalTime(item.updatedAt) ?? item.updatedAt,
      url: item.url
    }
  })
}
