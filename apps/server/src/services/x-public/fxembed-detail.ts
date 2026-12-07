import type { IntelLink, ReadSourceComment } from '@goodnews/contracts'
import { asArray, asRecord, asString } from '../../collectors/base.js'
import type { WebpageLink } from '../../agent/local-web-tools.js'
import { normalizeGlobalUrl } from '../hot/triage/layer1-clean.js'
import { cleanText } from '../ingest/clean.js'
import {
  cleanExtractedUrl,
  extractBareHttpUrls,
  pushEvidenceImage
} from '../intel/media-extract.js'

const MAX_CONTENT_CHARS = 4_000
const MAX_TWEET_COMMENTS = 30
const MAX_TWEET_IMAGES = 12
const MAX_REPLY_IMAGES = 4
const MAX_OUTBOUND_LINKS = 10
const MAX_COMBINED_LINKS = 12
const MAX_COMMENT_LINKS = 4
const MAX_LOW_SIGNAL_FALLBACK_COMMENTS = 3

const LOW_SIGNAL_REPLY_RE =
  /^(?:666+|牛逼|顶|mark|收藏|插眼|好耶|感谢|谢谢|thanks|thx|ok+|lol|lmao|nice|cool|where(?:\s+is|\s*'s)?\s+(?:the\s+)?link|script\s*link|link\s*(?:pls|please)?|how\??|关闭翻译(?:啊|吧)?|嗯+|哦+|好(?:的|吧)?|哈哈+|笑死|收到|已发|私信(?:我)?|看私信)$/i

const TWEET_URL_RE =
  /^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter|fxtwitter|vxtwitter)\.com\/(?:(i(?:\/web)?)|([A-Za-z0-9_]{1,30}))\/status\/(\d{10,25})/i

export type PublicXTweetDetail = {
  url: string
  author: string | null
  authorName: string | null
  title: string
  publishedAt: string | null
  metrics: {
    likes?: number
    retweets?: number
    comments?: number
    views?: number
  }
  content: string
  images: string[]
  parentUrl?: string | null
  quotedUrl?: string | null
  collapsedLowSignalCount?: number
  comments: ReadSourceComment[]
  links: IntelLink[]
}

export function asFiniteNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const num = Number(value.trim())
    if (Number.isFinite(num)) return num
  }
  return undefined
}

export function parseTweetTimestamp(createdTimestamp: unknown, createdAt: unknown): string | null {
  const ts = asFiniteNumber(createdTimestamp)
  if (ts !== undefined && ts > 0) {
    const d = new Date(ts > 1e12 ? ts : ts * 1000)
    if (!Number.isNaN(d.getTime())) return d.toISOString()
  }
  const raw = asString(createdAt)
  if (raw) {
    const d = new Date(raw)
    if (!Number.isNaN(d.getTime())) return d.toISOString()
  }
  return null
}

export function makeTweetTitle(text: string): string {
  const oneLine = cleanText(text)
  if (oneLine.length <= 120) return oneLine
  return `${oneLine.slice(0, 117)}...`
}

/** 解析公开 X/Twitter 单条推文链接，提取 handle（若为 `/i/` 则为 null）与推文 ID。 */
export function parseXTweetUrl(rawUrl: string): { handle: string | null; tweetId: string } | null {
  const m = rawUrl.trim().match(TWEET_URL_RE)
  if (!m?.[3]) return null
  const handle = m[1] ? null : m[2] ?? null
  return { handle, tweetId: m[3] }
}

function extractArticleText(raw: Record<string, unknown>): string {
  const article = asRecord(raw.article)
  const title = asString(article.title)
  const blocks = asArray(asRecord(article.content).blocks)
  const paragraphs = blocks.map((b) => asString(asRecord(b).text)).filter(Boolean)
  if (!title && paragraphs.length === 0) return ''
  return [title ? `《${title}》` : '', ...paragraphs].filter(Boolean).join('\n\n')
}

/** 利用 FxEmbed raw_text.facets 将短链还原为真实外链并剥离尾部媒体占位短链。 */
function resolveFacetExpandedText(raw: Record<string, unknown>): string {
  const rawTextObj = asRecord(raw.raw_text)
  const rawText = asString(rawTextObj.text)
  const facets = asArray(rawTextObj.facets)
  if (!rawText) return ''
  if (facets.length === 0) return rawText

  let expanded = rawText
  for (const entry of facets) {
    const f = asRecord(entry)
    const type = asString(f.type)
    const original = asString(f.original)
    if (!original) continue
    if (type === 'url') {
      const replacement = asString(f.replacement)
      if (replacement) {
        expanded = expanded.split(original).join(replacement)
      }
    } else if (type === 'media') {
      expanded = expanded.split(original).join('')
    }
  }
  return expanded.replace(/[ \t]+\n/g, '\n').trim()
}

export function extractFullTweetText(raw: Record<string, unknown>): string {
  const facetExpanded = resolveFacetExpandedText(raw)
  const plainText = asString(raw.text) || asString(raw.full_text)
  const base =
    facetExpanded && !/\bhttps?:\/\/t\.co\//i.test(facetExpanded)
      ? facetExpanded
      : plainText || facetExpanded
  const articleText = extractArticleText(raw)
  return [base, articleText].filter(Boolean).join('\n\n').trim()
}

export function extractQuotedTweetSummary(raw: Record<string, unknown>): string | null {
  const quote = asRecord(raw.quote)
  const qText = extractFullTweetText(quote)
  if (!qText) return null
  const qAuthor = asString(asRecord(quote.author).screen_name)
  const prefix = qAuthor ? `@${qAuthor}: ` : ''
  return `${prefix}${cleanText(qText)}`.slice(0, 400)
}

/** 从推文回复字段还原父推文链接，便于证据溯源向上追查前文语境。 */
export function extractParentTweetUrl(raw: Record<string, unknown>): string | null {
  const rawStatusVal = raw.replying_to_status ?? raw.in_reply_to_status_id_str
  const statusId = (
    typeof rawStatusVal === 'number' && Number.isFinite(rawStatusVal)
      ? String(Math.trunc(rawStatusVal))
      : asString(rawStatusVal)
  ).trim()
  if (!/^\d+$/.test(statusId)) return null
  const replyingTo = (asString(raw.replying_to) || asString(raw.in_reply_to_screen_name))
    .replace(/^@+/, '')
    .trim()
  return normalizeGlobalUrl(`https://x.com/${replyingTo || 'i'}/status/${statusId}`)
}

/** 从引用推文节点提取标准 X 原帖链接，供 1 跳核验与溯源建边使用。 */
export function extractQuotedTweetUrl(raw: Record<string, unknown>): string | null {
  const quote = asRecord(raw.quote)
  const rawQuoteUrl = asString(quote.url).trim()
  if (rawQuoteUrl && /^https?:\/\//i.test(rawQuoteUrl)) {
    return normalizeGlobalUrl(rawQuoteUrl)
  }
  const rawIdVal = quote.id
  const qId = (
    typeof rawIdVal === 'number' && Number.isFinite(rawIdVal)
      ? String(Math.trunc(rawIdVal))
      : asString(rawIdVal)
  ).trim()
  if (!/^\d+$/.test(qId)) return null
  const qAuthor = asString(asRecord(quote.author).screen_name).replace(/^@+/, '').trim()
  return normalizeGlobalUrl(`https://x.com/${qAuthor || 'i'}/status/${qId}`)
}

function isMediaOrSelfUrl(urlObj: URL, selfTweetId?: string): boolean {
  const host = urlObj.hostname.toLowerCase().replace(/^www\./, '')
  if (host === 't.co' || host === 'pic.x.com' || host === 'pic.twitter.com') return true
  if ((host === 'x.com' || host === 'twitter.com') && /\/(?:photo|video)\/\d+/i.test(urlObj.pathname)) {
    return true
  }
  if (selfTweetId && (host === 'x.com' || host === 'twitter.com')) {
    const m = urlObj.pathname.match(/\/status\/(\d+)/i)
    if (m?.[1] === selfTweetId) return true
  }
  return false
}

function pushUniqueImage(target: string[], seen: Set<string>, rawUrl: unknown, limit: number): void {
  pushEvidenceImage(target, seen, asString(rawUrl), limit)
}

/** 提取推文中的公开图片直链（含原图 photos、视频封面 thumbnail_url 与引用推文附图）。 */
export function extractTweetImages(raw: Record<string, unknown>, limit = MAX_TWEET_IMAGES): string[] {
  const images: string[] = []
  const seen = new Set<string>()

  const collectFromTweet = (node: Record<string, unknown>): void => {
    const media = asRecord(node.media)
    for (const p of asArray(media.photos)) {
      pushUniqueImage(images, seen, asRecord(p).url, limit)
    }
    for (const v of asArray(media.videos)) {
      pushUniqueImage(images, seen, asRecord(v).thumbnail_url, limit)
    }
    for (const m of asArray(media.all)) {
      const rec = asRecord(m)
      const type = asString(rec.type).toLowerCase()
      pushUniqueImage(images, seen, type === 'photo' || type === 'image' ? rec.url : rec.thumbnail_url, limit)
    }
    for (const m of asArray(node.media_extended)) {
      const rec = asRecord(m)
      const type = asString(rec.type).toLowerCase()
      pushUniqueImage(images, seen, type === 'image' ? rec.url : rec.thumbnail_url, limit)
    }
    for (const u of asArray(node.mediaURLs)) {
      if (typeof u === 'string' && !/\.mp4(?:$|\?)/i.test(u)) {
        pushUniqueImage(images, seen, u, limit)
      }
    }
    for (const p of asArray(node.photos)) {
      pushUniqueImage(images, seen, asRecord(p).url, limit)
    }
    for (const md of asArray(node.mediaDetails)) {
      pushUniqueImage(images, seen, asRecord(md).media_url_https, limit)
    }
  }

  collectFromTweet(raw)
  const quote = asRecord(raw.quote)
  if (Object.keys(quote).length > 0) {
    collectFromTweet(quote)
  }
  return images
}

function pushUniqueLink(
  links: IntelLink[],
  seen: Set<string>,
  rawUrl: string,
  label: string | undefined,
  maxLinks: number,
  selfTweetId?: string
): void {
  if (links.length >= maxLinks) return
  const cleaned = cleanExtractedUrl(rawUrl)
  if (!cleaned) return
  try {
    const u = new URL(cleaned)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return
    if (isMediaOrSelfUrl(u, selfTweetId)) return
    const normalized = u.toString()
    if (seen.has(normalized)) return
    seen.add(normalized)
    links.push({ text: cleanText(label || '') || u.hostname, url: normalized })
  } catch {
    // 忽略非法链接
  }
}

function collectLinksFromRawNode(
  node: Record<string, unknown>,
  links: IntelLink[],
  seen: Set<string>,
  maxLinks: number,
  selfTweetId?: string
): void {
  for (const entry of asArray(asRecord(node.raw_text).facets)) {
    const f = asRecord(entry)
    if (asString(f.type) !== 'url') continue
    const target = asString(f.replacement) || asString(f.original)
    if (target) {
      pushUniqueLink(links, seen, target, asString(f.display) || undefined, maxLinks, selfTweetId)
    }
  }
  for (const entry of asArray(asRecord(node.entities).urls)) {
    const u = asRecord(entry)
    const target = asString(u.expanded_url) || asString(u.url)
    if (target) {
      pushUniqueLink(links, seen, target, asString(u.display_url) || undefined, maxLinks, selfTweetId)
    }
  }
}

export function extractTweetOutboundLinks(
  text: string,
  options?: {
    rawNodes?: Array<Record<string, unknown>>
    selfTweetId?: string
    limit?: number
  }
): WebpageLink[] {
  const maxLinks = Math.max(1, Math.floor(options?.limit ?? MAX_OUTBOUND_LINKS))
  const links: WebpageLink[] = []
  const seen = new Set<string>()
  const selfTweetId = options?.selfTweetId

  for (const node of options?.rawNodes ?? []) {
    collectLinksFromRawNode(node, links, seen, maxLinks, selfTweetId)
  }

  for (const bareUrl of extractBareHttpUrls(text)) {
    pushUniqueLink(links, seen, bareUrl, undefined, maxLinks, selfTweetId)
    if (links.length >= maxLinks) break
  }
  return links
}

function stripLeadingMentions(text: string): string {
  return text.replace(/^(?:@[A-Za-z0-9_]+\s+)+/, '').trim()
}

function scoreReplySignal(params: {
  text: string
  likes?: number
  hasImages: boolean
  hasLinks: boolean
}): number {
  const core = stripLeadingMentions(cleanText(params.text))
  let score = 0
  if (params.hasImages) score += 8
  if (params.hasLinks) score += 6
  if (params.likes && params.likes > 0) score += Math.min(20, params.likes * 2)
  if (core.length >= 24) score += 4
  else if (core.length >= 12) score += 2
  else if (core.length < 8) score -= 2
  if (LOW_SIGNAL_REPLY_RE.test(core)) score -= 6
  return score
}

function collectConversationEntries(
  conversationPayload: unknown,
  primaryTweetId: string,
  primaryAuthorLower: string
): {
  comments: ReadSourceComment[]
  collapsedLowSignalCount: number
  communityCommentLinks: IntelLink[]
  authorFollowupNodes: Array<Record<string, unknown>>
  authorFollowupTexts: string[]
} {
  const conv = asRecord(conversationPayload)
  const seenIds = new Set<string>(primaryTweetId ? [primaryTweetId] : [])
  const threadComments: ReadSourceComment[] = []
  const authorReplyRanked: Array<{ comment: ReadSourceComment; signal: number; order: number }> = []
  const communityRanked: Array<{ comment: ReadSourceComment; signal: number; order: number }> = []
  const lowSignalFallbacks: ReadSourceComment[] = []
  const authorFollowupNodes: Array<Record<string, unknown>> = []
  const authorFollowupTexts: string[] = []
  let seq = 0

  const ingestItem = (node: Record<string, unknown>, forceTag?: 'thread'): void => {
    const id = asString(node.id)
    if (id && seenIds.has(id)) return
    const text = extractFullTweetText(node)
    const images = extractTweetImages(node, MAX_REPLY_IMAGES)
    if (!text && images.length === 0) return
    if (id) seenIds.add(id)

    const authorObj = asRecord(node.author)
    const handle = asString(authorObj.screen_name).replace(/^@+/, '') || null
    const isAuthor = Boolean(handle && primaryAuthorLower && handle.toLowerCase() === primaryAuthorLower)
    const publishedAt = parseTweetTimestamp(node.created_timestamp, node.created_at)
    const likes = asFiniteNumber(node.likes)
    const replyCount = asFiniteNumber(node.replies)
    const replyUrl = id ? `https://x.com/${handle || 'i'}/status/${id}` : undefined
    const tag = forceTag ?? (isAuthor ? 'author_reply' : undefined)
    const rawCommentLinks = extractTweetOutboundLinks(text, {
      rawNodes: [node],
      selfTweetId: primaryTweetId || undefined,
      limit: MAX_COMMENT_LINKS
    })
    const commentLinks = id
      ? rawCommentLinks.filter((l) => !new RegExp(`/status/${id}(?:$|[/?#])`).test(l.url))
      : rawCommentLinks

    const comment: ReadSourceComment = {
      author: handle,
      text: (text || '[附图]').slice(0, 480),
      publishedAt,
      ...(likes !== undefined ? { score: likes } : {}),
      ...(replyUrl ? { url: replyUrl } : {}),
      ...(tag ? { tag } : {}),
      ...(images.length > 0 ? { images } : {}),
      ...(commentLinks.length > 0 ? { links: commentLinks } : {}),
      ...(replyCount !== undefined ? { replyCount } : {})
    }

    const core = stripLeadingMentions(cleanText(text))
    // 纯水回复（无图无外链、低赞且命中水词）直接折叠，避免占满高信号评论配额并浪费上下文
    const isPureLowSignal =
      !forceTag &&
      images.length === 0 &&
      commentLinks.length === 0 &&
      (likes ?? 0) <= 1 &&
      (core.length === 0 || LOW_SIGNAL_REPLY_RE.test(core))

    if (isPureLowSignal) {
      lowSignalFallbacks.push(comment)
      return
    }

    const signal = scoreReplySignal({
      text,
      likes,
      hasImages: images.length > 0,
      hasLinks: commentLinks.length > 0 || /https?:\/\/[^\s]+/i.test(text)
    })

    if (forceTag === 'thread') {
      authorFollowupNodes.push(node)
      if (text) authorFollowupTexts.push(text)
      threadComments.push(comment)
      return
    }

    if (isAuthor) {
      authorFollowupNodes.push(node)
      if (text) authorFollowupTexts.push(text)
      authorReplyRanked.push({ comment, signal, order: seq++ })
      return
    }

    communityRanked.push({
      comment,
      signal,
      order: seq++
    })
  }

  for (const th of asArray(conv.thread)) {
    ingestItem(asRecord(th), 'thread')
  }

  for (const r of asArray(conv.replies)) {
    const rec = asRecord(r)
    ingestItem(rec)
    for (const nested of asArray(rec.replies)) {
      ingestItem(asRecord(nested))
    }
  }

  // 作者追评按含金量排序：仅将含外链/附图/实质说明的高信号追评置顶，其余沉回普通队列
  authorReplyRanked.sort((a, b) => b.signal - a.signal || a.order - b.order)
  const pinnedAuthorReplies: ReadSourceComment[] = []
  for (const entry of authorReplyRanked) {
    if (entry.signal > 0 && pinnedAuthorReplies.length < 8) {
      pinnedAuthorReplies.push(entry.comment)
    } else {
      communityRanked.push(entry)
    }
  }

  const pinnedAll = [...threadComments, ...pinnedAuthorReplies].slice(0, MAX_TWEET_COMMENTS)
  communityRanked.sort((a, b) => b.signal - a.signal || a.order - b.order)
  const remainingSlots = Math.max(0, MAX_TWEET_COMMENTS - pinnedAll.length)
  const keptCommunityEntries = communityRanked.slice(0, remainingSlots)

  // 提取高信号社区评论附带的举证外链，便于后续 followLinks 跟踪求证
  const communityCommentLinks: IntelLink[] = []
  const seenCommunityLinkUrls = new Set<string>()
  for (const entry of keptCommunityEntries) {
    if (entry.signal < 6 || !entry.comment.links?.length) continue
    for (const link of entry.comment.links) {
      const key = normalizeGlobalUrl(link.url).toLowerCase()
      if (seenCommunityLinkUrls.has(key)) continue
      seenCommunityLinkUrls.add(key)
      communityCommentLinks.push(link)
      if (communityCommentLinks.length >= MAX_COMBINED_LINKS) break
    }
    if (communityCommentLinks.length >= MAX_COMBINED_LINKS) break
  }

  const comments: ReadSourceComment[] = [
    ...pinnedAll,
    ...keptCommunityEntries.map((entry) => entry.comment)
  ]

  let collapsedLowSignalCount = lowSignalFallbacks.length
  if (comments.length === 0 && lowSignalFallbacks.length > 0) {
    // 若全部回复均为水回复，保底保留最多 3 条以免评论区看起来完全空白
    const fallbackKept = lowSignalFallbacks.slice(0, MAX_LOW_SIGNAL_FALLBACK_COMMENTS)
    comments.push(...fallbackKept)
    collapsedLowSignalCount = Math.max(0, lowSignalFallbacks.length - fallbackKept.length)
  }

  return {
    comments,
    collapsedLowSignalCount,
    communityCommentLinks,
    authorFollowupNodes,
    authorFollowupTexts
  }
}

/** 解析 FxEmbed v1 单帖与 v2 `/2/conversation` 载荷，输出展开外链、原图直链与最多 30 条结构化回复。 */
export function parseFxEmbedTweetDetail(
  tweetPayload: unknown,
  conversationPayload: unknown,
  fallbackUrl: string
): PublicXTweetDetail | null {
  let tweet = asRecord(asRecord(tweetPayload).tweet)
  if (!extractFullTweetText(tweet) && extractTweetImages(tweet, 1).length === 0) {
    const parsedFallback = parseXTweetUrl(fallbackUrl)
    const threadList = asArray(asRecord(conversationPayload).thread).map((item) => asRecord(item))
    const matched = parsedFallback
      ? threadList.find((item) => asString(item.id) === parsedFallback.tweetId)
      : threadList[0]
    if (matched) tweet = matched
  }

  const text = extractFullTweetText(tweet)
  const images = extractTweetImages(tweet, MAX_TWEET_IMAGES)
  if (!text && images.length === 0) return null

  const tweetId = asString(tweet.id) || parseXTweetUrl(fallbackUrl)?.tweetId || ''
  const authorObj = asRecord(tweet.author)
  const handle = asString(authorObj.screen_name).replace(/^@+/, '') || parseXTweetUrl(fallbackUrl)?.handle || null
  const authorName = asString(authorObj.name) || (handle ? `@${handle}` : null)
  const url = normalizeGlobalUrl(asString(tweet.url) || fallbackUrl)
  const publishedAt = parseTweetTimestamp(tweet.created_timestamp, tweet.created_at)

  const likes = asFiniteNumber(tweet.likes)
  const retweets = asFiniteNumber(tweet.reposts)
  const replyCnt = asFiniteNumber(tweet.replies)
  const views = asFiniteNumber(tweet.views)

  const stats: string[] = []
  if (likes !== undefined) stats.push(`${likes} 赞`)
  if (retweets !== undefined) stats.push(`${retweets} 转`)
  if (replyCnt !== undefined) stats.push(`${replyCnt} 回复`)
  if (views !== undefined) stats.push(`${views} 浏览`)

  const sections: string[] = []
  if (handle || authorName) {
    sections.push(`作者：${authorName ?? handle}${handle ? ` (@${handle})` : ''}`)
  }
  if (stats.length > 0) sections.push(`互动：${stats.join(' · ')}`)
  if (text) sections.push('', text)

  const parentUrl = extractParentTweetUrl(tweet)
  const quotedUrl = extractQuotedTweetUrl(tweet)
  const quoted = extractQuotedTweetSummary(tweet)
  if (quoted) sections.push('', `引用推文：${quoted}`)

  const {
    comments,
    collapsedLowSignalCount,
    communityCommentLinks,
    authorFollowupNodes,
    authorFollowupTexts
  } = collectConversationEntries(
    conversationPayload,
    tweetId,
    (handle ?? '').toLowerCase()
  )

  const quoteNode = asRecord(tweet.quote)
  const linkScanText = [text, quoted ?? '', ...authorFollowupTexts].filter(Boolean).join('\n')
  const primaryLinks = extractTweetOutboundLinks(linkScanText, {
    rawNodes: [
      tweet,
      ...(Object.keys(quoteNode).length > 0 ? [quoteNode] : []),
      ...authorFollowupNodes
    ],
    selfTweetId: tweetId || undefined
  })

  // 将高信号评论举证外链合入 links（位于主帖/引用/作者追评外链之后），支持 followLinks 一跳追踪
  const links: IntelLink[] = [...primaryLinks]
  const seenLinkUrls = new Set(links.map((item) => normalizeGlobalUrl(item.url).toLowerCase()))
  for (const commentLink of communityCommentLinks) {
    if (links.length >= MAX_COMBINED_LINKS) break
    const key = normalizeGlobalUrl(commentLink.url).toLowerCase()
    if (seenLinkUrls.has(key)) continue
    seenLinkUrls.add(key)
    links.push(commentLink)
  }

  const content = sections.join('\n').trim().slice(0, MAX_CONTENT_CHARS)
  const titleSeed = text || `[附图推文 ${images.length} 张]`
  return {
    url,
    author: handle,
    authorName,
    title: handle ? `@${handle}: ${makeTweetTitle(titleSeed)}` : makeTweetTitle(titleSeed),
    publishedAt,
    metrics: {
      ...(likes !== undefined ? { likes } : {}),
      ...(retweets !== undefined ? { retweets } : {}),
      ...(replyCnt !== undefined ? { comments: replyCnt } : {}),
      ...(views !== undefined ? { views } : {})
    },
    content,
    images,
    ...(parentUrl ? { parentUrl } : {}),
    ...(quotedUrl ? { quotedUrl } : {}),
    ...(collapsedLowSignalCount > 0 ? { collapsedLowSignalCount } : {}),
    comments,
    links
  }
}
