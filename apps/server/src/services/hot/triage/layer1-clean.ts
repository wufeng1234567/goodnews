import { createHash } from 'node:crypto'
import { cleanText, normalizeUrl } from '../../ingest/clean.js'
import type { HotMetrics, RawGlobalCandidate, TriagedHotItem } from './types.js'

const EXTRA_TRACKING_PARAMS = new Set([
  'at_medium',
  'at_campaign',
  'traffic_source',
  'oc',
  's',
  't',
  'ref_src',
  'ref_url',
  'feature',
  'taid',
  'guccounter',
  'guce_referrer',
  'guce_referrer_sig'
])

const MEDIA_SUFFIX_RE =
  /\s+[-–—|]\s+(?:Reuters|BBC(?:\s+News)?|The\s+Guardian|TechCrunch|The\s+Verge|Al\s+Jazeera|AP\s+News|CNBC|Bloomberg(?:\.com)?|WSJ|The\s+New\s+York\s+Times|NPR|Euronews\.com|Fox\s+News|Politico|POLITICO\.eu)\s*$/i

const NON_TARGET_PATH_RE = /(?:^|\/)(?:sports|football|nba|cricket|tennis|video|gallery)\//i

const CRYPTO_SPAM_RE =
  /(?:\bairdrop\b|\bpresale\b|pump\.fun|\$[A-Z]{2,6}\s+(?:gem|100x|moon)|\bCA:\s*0x[a-f0-9]{6,}|contract\s+address|whitelist\s+spot)/i

const ENGAGEMENT_BAIT_RE =
  /(?:\bcomment\s+["'“”]?[A-Za-z0-9_]{1,20}["'“”]?\s+(?:and\s+i['’]?ll|to\s+get|for\s+access)|\bfree\s+[\w\s]{2,35}\s+for\s+1\s+year\b|follow\s*\+\s*(?:rt|repost|like)|like\s*\+\s*retweet|\bgiveaway\b)/i

const NSFW_SPAM_RE =
  /(?:\bonlyfans\b|\bnsfw\b|\bporn(?:hub)?\b|\bhentai\b|\bsex\s*(?:bot|chat|doll|roleplay)\b|\buncensored\s+gf\b|小穴|肉棒|鸡巴|屄|操逼|淫水|自慰|约炮|色情|成人福利|福利姬)/i

export type CleanedCandidate = RawGlobalCandidate & {
  url: string
  urlHash: string
  titleKey: string
  contentHash: string
  alsoReportedBy: string[]
  fetchedAt: string
}

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

/** 归一化外网热点 URL：移除外媒/X 追踪参数并将 twitter.com 统一为 x.com。 */
export function normalizeGlobalUrl(rawUrl: string): string {
  const base = normalizeUrl(rawUrl.trim())
  try {
    const parsed = new URL(base)
    const host = parsed.hostname.toLowerCase()
    if (host === 'twitter.com' || host === 'www.twitter.com' || host === 'mobile.twitter.com' || host === 'mobile.x.com') {
      parsed.hostname = 'x.com'
    } else if (host === 'www.x.com') {
      parsed.hostname = 'x.com'
    }

    for (const key of [...parsed.searchParams.keys()]) {
      if (EXTRA_TRACKING_PARAMS.has(key.toLowerCase())) {
        parsed.searchParams.delete(key)
      }
    }

    if (parsed.hostname === 'x.com') {
      parsed.pathname = parsed.pathname.replace(
        /^(\/[^/]+\/status\/\d+)\/(?:photo\/\d+|video\/\d+|analytics|likes|retweets)\/?$/i,
        '$1'
      )
    }

    return parsed.toString()
  } catch {
    return base
  }
}

/** 生成用于精确跨源去重的标准化标题键。 */
export function buildTitleKey(title: string): string {
  const withoutSuffix = title.replace(MEDIA_SUFFIX_RE, '')
  return withoutSuffix
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/@[A-Za-z0-9_]+/g, ' ')
    .replace(/#/g, '')
    .replace(/[^\u3400-\u9fffA-Za-z0-9]+/g, '')
    .toLowerCase()
    .trim()
}

function tokenizeForSimilarity(text: string): Set<string> {
  const cleaned = text
    .replace(MEDIA_SUFFIX_RE, '')
    .replace(/https?:\/\/\S+/gi, ' ')
    .toLowerCase()

  const tokens = new Set<string>()
  for (const word of cleaned.match(/[a-z0-9]{2,}/g) ?? []) {
    tokens.add(word)
  }
  const cjk = cleaned.replace(/[^\u3400-\u9fff]/g, '')
  for (let i = 0; i + 2 <= cjk.length; i += 1) {
    tokens.add(cjk.slice(i, i + 2))
  }
  return tokens
}

/** 词元 + 中文 2-gram Jaccard 相似度，用于识别不同外媒对同一事件的改写标题。 */
export function titleSimilarity(a: string, b: string): number {
  const left = tokenizeForSimilarity(a)
  const right = tokenizeForSimilarity(b)
  if (left.size === 0 || right.size === 0) return 0

  let intersection = 0
  for (const token of left) {
    if (right.has(token)) intersection += 1
  }
  return intersection / (left.size + right.size - intersection)
}

function stripMentionsAndUrls(text: string): string {
  return cleanText(
    text
      .replace(/https?:\/\/\S+/gi, ' ')
      .replace(/@[A-Za-z0-9_]+/g, ' ')
      .replace(/#\S+/g, ' ')
  )
}

function detectHardDropReason(candidate: RawGlobalCandidate, normalizedUrl: string): string | null {
  if (candidate.isPromoted) return '广告或推广内容'
  if (candidate.lang === 'zxx') return '无有效文本语言标记 (lang=zxx)'

  try {
    const pathname = new URL(normalizedUrl).pathname
    if (NON_TARGET_PATH_RE.test(pathname)) {
      return '非目标频道路径（体育/视频杂项）'
    }
  } catch {
    return '无效链接 URL'
  }

  const combined = `${candidate.title} ${candidate.summary}`
  if (CRYPTO_SPAM_RE.test(combined)) return '疑似币圈推广或空投引流'
  if (ENGAGEMENT_BAIT_RE.test(combined)) return '疑似评论引流或抽奖推广'
  if (NSFW_SPAM_RE.test(combined)) return '疑似低俗或色情引流内容'

  const effective = stripMentionsAndUrls(`${candidate.title} ${candidate.summary}`)
  if (effective.length < 6) return '正文有效信息过短'

  if (candidate.platform === 'x' && !candidate.metrics.postCount) {
    if (effective.length < 20) return '推文有效信息过短'
    if (typeof candidate.metrics.likes === 'number' && candidate.metrics.likes < 20) {
      return '推文互动量低于最低阈值'
    }
  }

  return null
}

function sourcePriority(candidate: RawGlobalCandidate): number {
  if (
    candidate.platform === 'huggingface' ||
    candidate.platform === 'hackernews' ||
    candidate.platform === 'github'
  ) {
    return 4
  }
  if (candidate.platform === 'rss' || candidate.platform === 'reddit') return 3
  return 2
}

function richnessScore(candidate: RawGlobalCandidate): number {
  const likes =
    candidate.metrics.likes ??
    candidate.metrics.points ??
    candidate.metrics.upvotes ??
    candidate.metrics.todayStars ??
    0
  return candidate.summary.length + Math.min(likes, 500)
}

function mergeMetrics(target: HotMetrics, incoming: HotMetrics): HotMetrics {
  const maxOpt = (a?: number, b?: number) =>
    a === undefined && b === undefined ? undefined : Math.max(a ?? 0, b ?? 0)
  return {
    ...(maxOpt(target.likes, incoming.likes) !== undefined ? { likes: maxOpt(target.likes, incoming.likes) } : {}),
    ...(maxOpt(target.retweets, incoming.retweets) !== undefined ? { retweets: maxOpt(target.retweets, incoming.retweets) } : {}),
    ...(maxOpt(target.replies, incoming.replies) !== undefined ? { replies: maxOpt(target.replies, incoming.replies) } : {}),
    ...(maxOpt(target.bookmarks, incoming.bookmarks) !== undefined ? { bookmarks: maxOpt(target.bookmarks, incoming.bookmarks) } : {}),
    ...(maxOpt(target.views, incoming.views) !== undefined ? { views: maxOpt(target.views, incoming.views) } : {}),
    ...(maxOpt(target.points, incoming.points) !== undefined ? { points: maxOpt(target.points, incoming.points) } : {}),
    ...(maxOpt(target.comments, incoming.comments) !== undefined ? { comments: maxOpt(target.comments, incoming.comments) } : {}),
    ...(maxOpt(target.upvotes, incoming.upvotes) !== undefined ? { upvotes: maxOpt(target.upvotes, incoming.upvotes) } : {}),
    ...(maxOpt(target.stars, incoming.stars) !== undefined ? { stars: maxOpt(target.stars, incoming.stars) } : {}),
    ...(maxOpt(target.todayStars, incoming.todayStars) !== undefined ? { todayStars: maxOpt(target.todayStars, incoming.todayStars) } : {}),
    ...(target.postCount || incoming.postCount ? { postCount: target.postCount ?? incoming.postCount } : {})
  }
}

function toCleaned(candidate: RawGlobalCandidate, fetchedAt: string): CleanedCandidate {
  const url = normalizeGlobalUrl(candidate.url)
  const title = cleanText(candidate.title)
  const summary = cleanText(candidate.summary)
  const urlHash = sha256Hex(url)
  const titleKey = buildTitleKey(title)
  const contentHash = sha256Hex(`${urlHash}\n${title}\n${summary.slice(0, 160)}`)
  return {
    ...candidate,
    title,
    summary,
    url,
    urlHash,
    titleKey,
    contentHash,
    alsoReportedBy: [],
    fetchedAt
  }
}

function toDroppedItem(cleaned: CleanedCandidate, dropReason: string): TriagedHotItem {
  return {
    ...cleaned,
    category: cleaned.categoryHint,
    score: 0,
    scoreBreakdown: {
      domainScore: 0,
      heatScore: 0,
      freshnessScore: 0,
      sourceBonus: 0,
      penalty: 0
    },
    matchedTags: [],
    triageStatus: 'dropped',
    triageMethod: 'rule_only',
    dropReason,
    zhBrief: null
  }
}

/**
 * 第一层清洗与跨源去重：
 * 1. URL 归一化并剔除追踪参数与推广/引流/低质噪声（记录 dropReason 不静默丢弃）；
 * 2. 通过 urlHash、titleKey 与词元 Jaccard (>=0.72) 合并同事件多源报道，累加 alsoReportedBy。
 */
export function cleanAndDedupeCandidates(
  candidates: RawGlobalCandidate[],
  fetchedAt = new Date().toISOString()
): { passed: CleanedCandidate[]; dropped: TriagedHotItem[] } {
  const passed: CleanedCandidate[] = []
  const dropped: TriagedHotItem[] = []
  const byUrlHash = new Map<string, number>()

  for (const raw of candidates) {
    const cleaned = toCleaned(raw, fetchedAt)
    const hardDrop = detectHardDropReason(cleaned, cleaned.url)
    if (hardDrop) {
      dropped.push(toDroppedItem(cleaned, hardDrop))
      continue
    }

    let matchIndex = byUrlHash.get(cleaned.urlHash)
    if (matchIndex === undefined) {
      matchIndex = passed.findIndex(
        (existing) =>
          (cleaned.titleKey.length >= 8 && existing.titleKey === cleaned.titleKey) ||
          titleSimilarity(existing.title, cleaned.title) >= 0.72
      )
    }

    if (matchIndex === -1 || matchIndex === undefined) {
      byUrlHash.set(cleaned.urlHash, passed.length)
      passed.push(cleaned)
      continue
    }

    const existing = passed[matchIndex]!
    const incomingBetter =
      sourcePriority(cleaned) > sourcePriority(existing) ||
      (sourcePriority(cleaned) === sourcePriority(existing) &&
        richnessScore(cleaned) > richnessScore(existing))

    if (incomingBetter) {
      const mergedReporters = new Set([...existing.alsoReportedBy, ...cleaned.alsoReportedBy])
      if (existing.sourceName !== cleaned.sourceName) {
        mergedReporters.add(existing.sourceName)
      }
      passed[matchIndex] = {
        ...cleaned,
        metrics: mergeMetrics(cleaned.metrics, existing.metrics),
        alsoReportedBy: [...mergedReporters]
      }
      byUrlHash.set(cleaned.urlHash, matchIndex)
    } else {
      const mergedReporters = new Set([...existing.alsoReportedBy, ...cleaned.alsoReportedBy])
      if (cleaned.sourceName !== existing.sourceName) {
        mergedReporters.add(cleaned.sourceName)
      }
      passed[matchIndex] = {
        ...existing,
        metrics: mergeMetrics(existing.metrics, cleaned.metrics),
        alsoReportedBy: [...mergedReporters]
      }
    }
  }

  return { passed, dropped }
}
