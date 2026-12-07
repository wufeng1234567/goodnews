import type { WebpageContent } from '../../agent/local-web-tools.js'
import { asArray, asRecord, asString } from '../../collectors/base.js'
import { proxyFetch } from '../../infra/net/proxy.js'
import { normalizeGlobalUrl } from '../hot/triage/layer1-clean.js'
import type { ParsedXBloggerTweet } from '../hot/x-parser.js'
import { cleanText } from '../ingest/clean.js'
import {
  asFiniteNumber,
  extractFullTweetText,
  extractQuotedTweetSummary,
  extractTweetImages,
  extractTweetOutboundLinks,
  makeTweetTitle,
  parseFxEmbedTweetDetail,
  parseTweetTimestamp,
  parseXTweetUrl,
  type PublicXTweetDetail
} from './fxembed-detail.js'

export {
  extractTweetImages,
  parseFxEmbedTweetDetail,
  parseXTweetUrl,
  type PublicXTweetDetail
} from './fxembed-detail.js'

const FX_UA = 'curl/8.0'
const FX_V1 = 'https://api.fxtwitter.com'
const FX_V2 = 'https://api.fxtwitter.com/2'
const VX_V1 = 'https://api.vxtwitter.com'
const SYND_URL = 'https://cdn.syndication.twimg.com/tweet-result'

const PROFILE_TIMEOUT_MS = 12_000
const DETAIL_TIMEOUT_MS = 12_000
const REPLIES_TIMEOUT_MS = 8_000
const HYDRATE_TIMEOUT_MS = 6_000
const MAX_CONTENT_CHARS = 4_000
const MAX_TWEET_IMAGES = 12

function buildSignal(ms: number, parent?: AbortSignal): AbortSignal {
  const timer = AbortSignal.timeout(ms)
  return parent ? AbortSignal.any([parent, timer]) : timer
}

async function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        resolve()
      },
      { once: true }
    )
  })
}

async function fetchJson(
  url: string,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<{ ok: boolean; status: number; data: unknown }> {
  const res = await proxyFetch(
    url,
    {
      headers: {
        'user-agent': FX_UA,
        accept: 'application/json, */*'
      },
      signal: buildSignal(timeoutMs, signal)
    },
    { mode: 'auto' }
  )
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined)
    return { ok: false, status: res.status, data: null }
  }
  try {
    const data = (await res.json()) as unknown
    return { ok: true, status: res.status, data }
  } catch {
    return { ok: false, status: res.status, data: null }
  }
}

/** 解析 FxEmbed v2 `/2/profile/:handle/statuses` 载荷为统一博主推文数组。 */
export function parseFxEmbedProfilePayload(
  payload: unknown,
  requestedHandle: string,
  options: { includeRetweets?: boolean; includeReplies?: boolean } = {}
): ParsedXBloggerTweet[] {
  const cleanRequested = requestedHandle.trim().replace(/^@+/, '')
  const requestedLower = cleanRequested.toLowerCase()
  const results = asArray(asRecord(payload).results)
  const out: ParsedXBloggerTweet[] = []
  const seenIds = new Set<string>()

  for (const entry of results) {
    const item = asRecord(entry)
    const id = asString(item.id)
    if (!id || seenIds.has(id)) continue

    const lang = asString(item.lang) || null
    if (lang === 'zxx') continue

    const fullText = extractFullTweetText(item)
    if (!fullText) continue

    const author = asRecord(item.author)
    const authorHandle = asString(author.screen_name).replace(/^@+/, '') || cleanRequested
    const authorName = asString(author.name) || null
    const replyingTo = asString(item.replying_to).replace(/^@+/, '') || null
    const repostedBy = asRecord(item.reposted_by)

    const isRetweet =
      Boolean(asString(repostedBy.screen_name)) ||
      (authorHandle.toLowerCase() !== requestedLower && !replyingTo) ||
      fullText.startsWith('RT @')
    if (isRetweet && !options.includeRetweets) continue

    const isReply = Boolean(replyingTo && replyingTo.toLowerCase() !== requestedLower)
    if (isReply && !options.includeReplies) continue

    const quotedText = extractQuotedTweetSummary(item)
    const postType = isRetweet
      ? 'retweet'
      : isReply
        ? 'reply'
        : quotedText
          ? 'quote'
          : 'original'

    const rawUrl = asString(item.url) || `https://x.com/${authorHandle}/status/${id}`
    const url = normalizeGlobalUrl(rawUrl)
    const oneLine = cleanText(fullText)

    seenIds.add(id)
    out.push({
      tweetId: id,
      bloggerHandle: isRetweet ? cleanRequested : authorHandle,
      bloggerName: isRetweet ? cleanRequested : authorName,
      postType,
      title: makeTweetTitle(fullText),
      summary: oneLine.slice(0, 1600),
      url,
      publishedAt: parseTweetTimestamp(item.created_timestamp, item.created_at),
      metrics: {
        likes: asFiniteNumber(item.likes),
        retweets: asFiniteNumber(item.reposts),
        replies: asFiniteNumber(item.replies),
        bookmarks: asFiniteNumber(item.bookmarks),
        views: asFiniteNumber(item.views)
      },
      quotedText,
      lang
    })
  }

  return out
}

/** 免登录拉取指定 X 博主的近期推文列表（基于 FxEmbed v2，瞬态失败自动退避重试最多 2 次）。 */
export async function fetchFxEmbedProfileTweets(
  handle: string,
  options: {
    count?: number
    includeRetweets?: boolean
    includeReplies?: boolean
    signal?: AbortSignal
  } = {}
): Promise<ParsedXBloggerTweet[]> {
  const cleanHandle = handle.trim().replace(/^@+/, '')
  if (!cleanHandle) return []
  const count = Math.min(40, Math.max(1, options.count ?? 20))
  const withReplies = options.includeReplies ? 1 : 0
  const url = `${FX_V2}/profile/${encodeURIComponent(cleanHandle)}/statuses?count=${count}&with_replies=${withReplies}`

  const backoffs = [700, 1_400]
  let lastStatus = 0
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (options.signal?.aborted) break
    const res = await fetchJson(url, PROFILE_TIMEOUT_MS, options.signal)
    lastStatus = res.status
    if (res.ok && res.data) {
      const parsed = parseFxEmbedProfilePayload(res.data, cleanHandle, options)
      if (parsed.length > 0 || attempt === 2) return parsed
    }
    if (attempt < 2 && (res.status === 404 || res.status >= 500 || res.ok)) {
      await sleepAbortable(backoffs[attempt] ?? 1_000, options.signal)
      continue
    }
    break
  }

  if (lastStatus >= 400) {
    throw new Error(`FxEmbed 接口返回 HTTP ${lastStatus}`)
  }
  return []
}

/** 免登录结构化深读单条 X 推文（展开外链 + 媒体原图 + 最多 30 条结构化评论 + 互动统计）。 */
export async function fetchPublicXTweetDetail(
  rawUrl: string,
  signal?: AbortSignal
): Promise<PublicXTweetDetail | null> {
  const parsed = parseXTweetUrl(rawUrl)
  if (!parsed) return null

  const pathPrefix = parsed.handle ?? 'i'
  const canonicalUrl = `https://x.com/${pathPrefix}/status/${parsed.tweetId}`

  // 1. 首选 FxEmbed v1 + v2 conversation 并发拉取，省去额外串行往返
  try {
    const [v1Res, convRes] = await Promise.all([
      fetchJson(`${FX_V1}/${pathPrefix}/status/${parsed.tweetId}`, DETAIL_TIMEOUT_MS, signal).catch(
        () => ({ ok: false, status: 0, data: null })
      ),
      fetchJson(`${FX_V2}/conversation/${parsed.tweetId}`, REPLIES_TIMEOUT_MS, signal).catch(() => ({
        ok: false,
        status: 0,
        data: null
      }))
    ])
    const detail = parseFxEmbedTweetDetail(
      v1Res.ok ? v1Res.data : null,
      convRes.ok ? convRes.data : null,
      canonicalUrl
    )
    if (detail) return detail
  } catch {
    if (signal?.aborted) throw new Error('请求已取消')
  }

  // 2. 次选 VxTwitter
  try {
    const res = await fetchJson(`${VX_V1}/${pathPrefix}/status/${parsed.tweetId}`, DETAIL_TIMEOUT_MS, signal)
    const d = asRecord(res.data)
    const text = asString(d.text)
    const images = extractTweetImages(d, MAX_TWEET_IMAGES)
    if (res.ok && (text || images.length > 0)) {
      const handle = asString(d.user_screen_name).replace(/^@+/, '') || parsed.handle || null
      const authorName = asString(d.user_name) || handle
      const content = `作者：${authorName || 'x'}${handle ? ` (@${handle})` : ''}\n\n${text}`.trim().slice(
        0,
        MAX_CONTENT_CHARS
      )
      const likes = asFiniteNumber(d.likes)
      const retweets = asFiniteNumber(d.retweets)
      const comments = asFiniteNumber(d.replies)
      return {
        url: normalizeGlobalUrl(asString(d.tweetURL) || canonicalUrl),
        author: handle,
        authorName,
        title: handle ? `@${handle}: ${makeTweetTitle(text || '[附图推文]')}` : makeTweetTitle(text || '[附图推文]'),
        publishedAt: parseTweetTimestamp(d.date_epoch, d.date),
        metrics: {
          ...(likes !== undefined ? { likes } : {}),
          ...(retweets !== undefined ? { retweets } : {}),
          ...(comments !== undefined ? { comments } : {})
        },
        content,
        images,
        comments: [],
        links: extractTweetOutboundLinks(text, { rawNodes: [d], selfTweetId: parsed.tweetId })
      }
    }
  } catch {
    if (signal?.aborted) throw new Error('请求已取消')
  }

  // 3. 保底 Twitter 官方 Syndication
  try {
    const res = await fetchJson(
      `${SYND_URL}?id=${parsed.tweetId}&lang=en&token=a`,
      DETAIL_TIMEOUT_MS,
      signal
    )
    const d = asRecord(res.data)
    const text = asString(d.text) || asString(d.full_text)
    const images = extractTweetImages(d, MAX_TWEET_IMAGES)
    if (res.ok && asString(d.__typename) === 'Tweet' && (text || images.length > 0)) {
      const user = asRecord(d.user)
      const handle = asString(user.screen_name).replace(/^@+/, '') || parsed.handle || null
      const authorName = asString(user.name) || handle
      const content = `作者：${authorName || 'x'}${handle ? ` (@${handle})` : ''}\n\n${text}`.trim().slice(
        0,
        MAX_CONTENT_CHARS
      )
      const likes = asFiniteNumber(d.favorite_count)
      const comments = asFiniteNumber(d.conversation_count)
      return {
        url: `https://x.com/${handle || pathPrefix}/status/${parsed.tweetId}`,
        author: handle,
        authorName,
        title: handle ? `@${handle}: ${makeTweetTitle(text || '[附图推文]')}` : makeTweetTitle(text || '[附图推文]'),
        publishedAt: parseTweetTimestamp(undefined, d.created_at),
        metrics: {
          ...(likes !== undefined ? { likes } : {}),
          ...(comments !== undefined ? { comments } : {})
        },
        content,
        images,
        comments: [],
        links: extractTweetOutboundLinks(text, { rawNodes: [d], selfTweetId: parsed.tweetId })
      }
    }
  } catch {
    // 全部镜像失败时交给外层回退普通抓页
  }

  return null
}

/** 免登录读取单条 X 推文为通用 WebpageContent（供 local-web-tools 兼容调用）。 */
export async function fetchPublicXTweetAsWebpage(
  rawUrl: string,
  signal?: AbortSignal
): Promise<WebpageContent | null> {
  const detail = await fetchPublicXTweetDetail(rawUrl, signal)
  if (!detail) return null

  const sections = [detail.content]
  if (detail.comments.length > 0) {
    sections.push('', '--- 热门评论 ---')
    for (const c of detail.comments.slice(0, 8)) {
      const handle = c.author ? `@${c.author}` : 'user'
      sections.push(`${handle}${c.score ? ` (${c.score}赞)` : ''}: ${c.text.slice(0, 220)}`)
    }
  }

  return {
    title: detail.title,
    url: detail.url,
    publishedAt: detail.publishedAt,
    content: sections.join('\n').slice(0, MAX_CONTENT_CHARS),
    links: detail.links
  }
}

export type FxEmbedTweetSummary = {
  url: string
  author: string | null
  title: string
  summary: string
  publishedAt: string | null
  metrics: {
    likes?: number
    retweets?: number
    comments?: number
  }
}

function buildTweetSummary(
  url: string,
  author: string | null,
  text: string,
  summaryText: string,
  publishedAt: string | null,
  counts: { likes?: number; retweets?: number; comments?: number }
): FxEmbedTweetSummary {
  return {
    url: normalizeGlobalUrl(url),
    author,
    title: makeTweetTitle(text),
    summary: cleanText(summaryText).slice(0, 360),
    publishedAt,
    metrics: {
      ...(counts.likes !== undefined ? { likes: counts.likes } : {}),
      ...(counts.retweets !== undefined ? { retweets: counts.retweets } : {}),
      ...(counts.comments !== undefined ? { comments: counts.comments } : {})
    }
  }
}

/** 轻量级单条推文详情回水（FxEmbed -> VxTwitter -> Syndication），补齐正文、发布时间与互动数。 */
export async function fetchFxEmbedTweetSummary(
  rawUrl: string,
  signal?: AbortSignal
): Promise<FxEmbedTweetSummary | null> {
  const parsed = parseXTweetUrl(rawUrl)
  if (!parsed) return null
  const pathPrefix = parsed.handle ?? 'i'
  const canonicalUrl = `https://x.com/${pathPrefix}/status/${parsed.tweetId}`

  try {
    const res = await fetchJson(
      `${FX_V1}/${pathPrefix}/status/${parsed.tweetId}`,
      HYDRATE_TIMEOUT_MS,
      signal
    )
    const tweet = asRecord(asRecord(res.data).tweet)
    const text = extractFullTweetText(tweet)
    if (res.ok && text) {
      const author =
        asString(asRecord(tweet.author).screen_name).replace(/^@+/, '') || parsed.handle || null
      const quoted = extractQuotedTweetSummary(tweet)
      return buildTweetSummary(
        asString(tweet.url) || canonicalUrl,
        author,
        text,
        quoted ? `${text}\n引用 ${quoted}` : text,
        parseTweetTimestamp(tweet.created_timestamp, tweet.created_at),
        {
          ...(asFiniteNumber(tweet.likes) !== undefined ? { likes: asFiniteNumber(tweet.likes) } : {}),
          ...(asFiniteNumber(tweet.reposts) !== undefined ? { retweets: asFiniteNumber(tweet.reposts) } : {}),
          ...(asFiniteNumber(tweet.replies) !== undefined ? { comments: asFiniteNumber(tweet.replies) } : {})
        }
      )
    }
  } catch {
    if (signal?.aborted) return null
  }

  try {
    const res = await fetchJson(
      `${VX_V1}/${pathPrefix}/status/${parsed.tweetId}`,
      HYDRATE_TIMEOUT_MS,
      signal
    )
    const d = asRecord(res.data)
    const text = asString(d.text)
    if (res.ok && text) {
      const author = asString(d.user_screen_name).replace(/^@+/, '') || parsed.handle || null
      return buildTweetSummary(
        asString(d.tweetURL) || canonicalUrl,
        author,
        text,
        text,
        parseTweetTimestamp(d.date_epoch, d.date),
        {
          ...(asFiniteNumber(d.likes) !== undefined ? { likes: asFiniteNumber(d.likes) } : {}),
          ...(asFiniteNumber(d.retweets) !== undefined ? { retweets: asFiniteNumber(d.retweets) } : {}),
          ...(asFiniteNumber(d.replies) !== undefined ? { comments: asFiniteNumber(d.replies) } : {})
        }
      )
    }
  } catch {
    if (signal?.aborted) return null
  }

  try {
    const res = await fetchJson(
      `${SYND_URL}?id=${parsed.tweetId}&lang=en&token=a`,
      HYDRATE_TIMEOUT_MS,
      signal
    )
    const d = asRecord(res.data)
    const text = asString(d.text) || asString(d.full_text)
    if (res.ok && asString(d.__typename) === 'Tweet' && text) {
      const author =
        asString(asRecord(d.user).screen_name).replace(/^@+/, '') || parsed.handle || null
      return buildTweetSummary(
        author ? `https://x.com/${author}/status/${parsed.tweetId}` : canonicalUrl,
        author,
        text,
        text,
        parseTweetTimestamp(undefined, d.created_at),
        {
          ...(asFiniteNumber(d.favorite_count) !== undefined
            ? { likes: asFiniteNumber(d.favorite_count) }
            : {}),
          ...(asFiniteNumber(d.conversation_count) !== undefined
            ? { comments: asFiniteNumber(d.conversation_count) }
            : {})
        }
      )
    }
  } catch {
    // 全部镜像失败保留原网页摘要
  }

  return null
}
