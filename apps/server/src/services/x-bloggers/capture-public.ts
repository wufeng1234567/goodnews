import type {
  XBloggerStreamEvent,
  XBloggerTimeRange,
  XBloggerView
} from '@goodnews/contracts'
import { asArray, asRecord, asString } from '../../collectors/base.js'
import { proxyFetch } from '../../infra/net/proxy.js'
import { normalizeGlobalUrl } from '../hot/triage/layer1-clean.js'
import type { ParsedXBloggerTweet } from '../hot/x-parser.js'
import { cleanText } from '../ingest/clean.js'
import { inferExactDateFromTextOrUrl } from '../search/channels.js'
import {
  fetchFxEmbedProfileTweets,
  fetchFxEmbedTweetSummary
} from '../x-public/fxembed.js'
import { bloggerTimeCutoffMs, filterTweetsByTime } from './capture-shared.js'

const CONCURRENCY = 2
const WORKER_PACING_MS = 350
const FALLBACK_HTTP_TIMEOUT_MS = 8_500
const TRANSIENT_ERROR_RE =
  /HTTP\s*(?:408|425|429|50\d)\b|timeout|timed?\s*out|aborted|fetch\s+failed|ECONNRESET|ETIMEDOUT|socket/i
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

async function pauseAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) return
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

function buildTimeoutSignal(ms: number, parent?: AbortSignal): AbortSignal {
  const timer = AbortSignal.timeout(ms)
  return parent ? AbortSignal.any([parent, timer]) : timer
}

function makeShortTitle(text: string): string {
  const oneLine = cleanText(text)
  return oneLine.length <= 120 ? oneLine : `${oneLine.slice(0, 117)}...`
}

function asFiniteNumber(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isFinite(val)) return val
  if (typeof val === 'string' && val.trim()) {
    const parsed = Number(val.trim())
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}

/** 解析 Twitter 官方 Syndication 时间线 HTML（`__NEXT_DATA__`）为标准博主推文列表。 */
export function parseSyndicationTimelineHtml(
  html: string,
  requestedHandle: string,
  options: { includeRetweets?: boolean; includeReplies?: boolean } = {}
): { tweets: ParsedXBloggerTweet[]; validEmptyTimeline: boolean } {
  const cleanRequested = requestedHandle.trim().replace(/^@+/, '')
  const requestedLower = cleanRequested.toLowerCase()
  const scriptMatch = html.match(
    /<script\b[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i
  )
  if (!scriptMatch?.[1]) {
    return { tweets: [], validEmptyTimeline: false }
  }

  let parsedJson: unknown
  try {
    parsedJson = JSON.parse(scriptMatch[1])
  } catch {
    return { tweets: [], validEmptyTimeline: false }
  }

  const pageProps = asRecord(asRecord(parsedJson).props).pageProps
  const pageRec = asRecord(pageProps)
  const timelineRec = asRecord(pageRec.timeline)
  const hasTimelineEntries = Array.isArray(timelineRec.entries)
  const entries = asArray(timelineRec.entries)
  const out: ParsedXBloggerTweet[] = []
  const seenIds = new Set<string>()

  for (const rawEntry of entries) {
    const entry = asRecord(rawEntry)
    const content = asRecord(entry.content)
    const tweet = asRecord(content.tweet ?? entry.tweet ?? entry)
    const id = asString(tweet.id_str) || asString(tweet.id)
    if (!id || seenIds.has(id)) continue

    const rawText = asString(tweet.full_text) || asString(tweet.text)
    if (!rawText) continue

    const user = asRecord(tweet.user)
    const authorHandle = asString(user.screen_name).replace(/^@+/, '') || cleanRequested
    const authorName = asString(user.name) || null
    const inReplyTo = asString(tweet.in_reply_to_screen_name).replace(/^@+/, '') || null

    const isRetweet =
      Boolean(tweet.retweeted_status) ||
      (authorHandle.toLowerCase() !== requestedLower && !inReplyTo) ||
      rawText.startsWith('RT @')
    if (isRetweet && !options.includeRetweets) continue

    const isReply = Boolean(inReplyTo && inReplyTo.toLowerCase() !== requestedLower)
    if (isReply && !options.includeReplies) continue

    const quotedObj = asRecord(tweet.quoted_status)
    const quotedRaw = asString(quotedObj.full_text) || asString(quotedObj.text)
    const quotedAuthor = asString(asRecord(quotedObj.user).screen_name).replace(/^@+/, '')
    const quotedText = quotedRaw
      ? `${quotedAuthor ? `@${quotedAuthor}: ` : ''}${cleanText(quotedRaw)}`.slice(0, 400)
      : null

    const postType = isRetweet
      ? 'retweet'
      : isReply
        ? 'reply'
        : quotedText
          ? 'quote'
          : 'original'

    const createdRaw = asString(tweet.created_at)
    const createdDate = createdRaw ? new Date(createdRaw) : null
    const publishedAt =
      createdDate && !Number.isNaN(createdDate.getTime()) ? createdDate.toISOString() : null
    const url = normalizeGlobalUrl(
      asString(tweet.permalink)
        ? `https://x.com${asString(tweet.permalink)}`
        : `https://x.com/${authorHandle}/status/${id}`
    )
    const cleanBody = cleanText(rawText)
    if (!cleanBody) continue

    seenIds.add(id)
    out.push({
      tweetId: id,
      bloggerHandle: isRetweet ? cleanRequested : authorHandle,
      bloggerName: isRetweet ? cleanRequested : authorName,
      postType,
      title: makeShortTitle(rawText),
      summary: cleanBody.slice(0, 1600),
      url,
      publishedAt,
      metrics: {
        likes: asFiniteNumber(tweet.favorite_count),
        retweets: asFiniteNumber(tweet.retweet_count),
        replies: asFiniteNumber(tweet.reply_count)
      },
      quotedText,
      lang: asString(tweet.lang) || null
    })
  }

  return {
    tweets: out,
    validEmptyTimeline: hasTimelineEntries && out.length === 0
  }
}

/** 解析 `r.jina.ai/http://x.com/<handle>` Markdown 快照，提取近期推文链接与摘要。 */
export function parseJinaProfileMarkdown(
  markdown: string,
  requestedHandle: string,
  options: { includeRetweets?: boolean } = {}
): ParsedXBloggerTweet[] {
  const cleanRequested = requestedHandle.trim().replace(/^@+/, '')
  const requestedLower = cleanRequested.toLowerCase()
  if (!markdown || !cleanRequested) return []

  const lines = markdown.split(/\r?\n/)
  const out: ParsedXBloggerTweet[] = []
  const seenIds = new Set<string>()
  const statusUrlRe =
    /https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]{1,30})\/status\/(\d{10,25})/gi

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? ''
    statusUrlRe.lastIndex = 0
    for (const match of line.matchAll(statusUrlRe)) {
      const urlHandle = match[1] ?? cleanRequested
      const tweetId = match[2]
      if (!tweetId || seenIds.has(tweetId)) continue
      const isRetweet = urlHandle.toLowerCase() !== requestedLower
      if (isRetweet && !options.includeRetweets) continue

      const contextLines: string[] = []
      for (let offset = Math.max(0, i - 3); offset <= Math.min(lines.length - 1, i + 2); offset += 1) {
        const cleanedLine = cleanText(
          (lines[offset] ?? '')
            .replace(/!\[[^\]]*\]\([^)]+\)/g, ' ')
            .replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/g, '$1')
            .replace(/https?:\/\/\S+/g, ' ')
        )
        if (
          !cleanedLine ||
          /^(?:Title:|URL Source:|Markdown Content:|Pinned|Log in|Sign up)/i.test(cleanedLine)
        ) {
          continue
        }
        contextLines.push(cleanedLine)
      }

      const body = cleanText(contextLines.join(' ')) || `@${urlHandle} status ${tweetId}`
      const canonicalUrl = normalizeGlobalUrl(`https://x.com/${urlHandle}/status/${tweetId}`)
      const inferredDate = inferExactDateFromTextOrUrl(body, canonicalUrl)

      seenIds.add(tweetId)
      out.push({
        tweetId,
        bloggerHandle: isRetweet ? cleanRequested : urlHandle,
        bloggerName: isRetweet ? cleanRequested : null,
        postType: isRetweet ? 'retweet' : 'original',
        title: makeShortTitle(body),
        summary: body.slice(0, 1600),
        url: canonicalUrl,
        publishedAt: inferredDate ? `${inferredDate}T00:00:00.000Z` : null,
        metrics: {},
        quotedText: null,
        lang: null
      })
      if (out.length >= 12) return out
    }
  }

  return out
}

async function fetchPublicProfileFallbackChain(
  handle: string,
  options: {
    includeRetweets?: boolean
    includeReplies?: boolean
    signal?: AbortSignal
  }
): Promise<{ tweets: ParsedXBloggerTweet[]; validEmpty: boolean }> {
  const cleanHandle = handle.trim().replace(/^@+/, '')
  if (!cleanHandle || options.signal?.aborted) {
    return { tweets: [], validEmpty: false }
  }

  let sawValidEmpty = false
  const syndicationUrls = [
    `https://syndication.twitter.com/srv/timeline-profile/screen-name/${encodeURIComponent(cleanHandle)}?dnt=true&embedId=twitter-widget-0&lang=en`,
    `https://syndication.twitter.com/srv/timeline-profile/screen-name/${encodeURIComponent(cleanHandle)}?showReplies=${options.includeReplies ? 'true' : 'false'}`
  ]

  for (let i = 0; i < syndicationUrls.length; i += 1) {
    if (options.signal?.aborted) break
    try {
      const res = await proxyFetch(
        syndicationUrls[i]!,
        {
          headers: {
            'user-agent': BROWSER_UA,
            accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
            'accept-language': 'en-US,en;q=0.9'
          },
          signal: buildTimeoutSignal(FALLBACK_HTTP_TIMEOUT_MS, options.signal)
        },
        { mode: 'auto' }
      )
      if (res.ok) {
        const html = await res.text()
        const parsed = parseSyndicationTimelineHtml(html, cleanHandle, options)
        if (parsed.tweets.length > 0) {
          return { tweets: parsed.tweets, validEmpty: false }
        }
        if (parsed.validEmptyTimeline) {
          sawValidEmpty = true
        }
      } else {
        await res.body?.cancel().catch(() => undefined)
        if (res.status === 429 && i === 0) {
          await pauseAbortable(650, options.signal)
        }
      }
    } catch {
      // 继续尝试下一公开镜像
    }
  }

  if (!options.signal?.aborted) {
    try {
      const jinaRes = await proxyFetch(
        `https://r.jina.ai/http://x.com/${encodeURIComponent(cleanHandle)}`,
        {
          headers: {
            'user-agent': BROWSER_UA,
            accept: 'text/plain, text/markdown;q=0.9, */*;q=0.5'
          },
          signal: buildTimeoutSignal(FALLBACK_HTTP_TIMEOUT_MS, options.signal)
        },
        { mode: 'auto' }
      )
      if (jinaRes.ok) {
        const markdown = await jinaRes.text()
        const jinaTweets = parseJinaProfileMarkdown(markdown, cleanHandle, options)
        if (jinaTweets.length > 0) {
          const hydrateTargets = jinaTweets.slice(0, 5)
          await Promise.allSettled(
            hydrateTargets.map(async (item) => {
              const summary = await fetchFxEmbedTweetSummary(item.url, options.signal).catch(
                () => null
              )
              if (!summary) return
              item.title = summary.title || item.title
              item.summary = summary.summary || item.summary
              item.publishedAt = summary.publishedAt ?? item.publishedAt
              item.metrics = {
                ...item.metrics,
                ...(summary.metrics.likes !== undefined ? { likes: summary.metrics.likes } : {}),
                ...(summary.metrics.retweets !== undefined
                  ? { retweets: summary.metrics.retweets }
                  : {}),
                ...(summary.metrics.comments !== undefined
                  ? { replies: summary.metrics.comments }
                  : {})
              }
            })
          )
          return { tweets: jinaTweets, validEmpty: false }
        }
      } else {
        await jinaRes.body?.cancel().catch(() => undefined)
      }
    } catch {
      // Jina 兜底失败时保留上游诊断状态
    }
  }

  return { tweets: [], validEmpty: sawValidEmpty }
}

/** 免登录批量抓取重点关注博主：通过 FxEmbed v2（并发 2 + 退避重试 + Syndication/Jina 多级兜底）抓取，零账号风险。 */
export async function captureTrackedBloggersPublic(params: {
  bloggers: XBloggerView[]
  timeRange: XBloggerTimeRange
  includeRetweets?: boolean
  includeReplies?: boolean
  signal?: AbortSignal
  onBatch?: (ev: Extract<XBloggerStreamEvent, { type: 'batch_start' | 'batch_done' }>) => void
  fetchProfileTweets?: typeof fetchFxEmbedProfileTweets
  fallbackProfileTweets?: (
    handle: string,
    options: { includeRetweets?: boolean; includeReplies?: boolean; signal?: AbortSignal }
  ) => Promise<{ tweets: ParsedXBloggerTweet[]; validEmpty: boolean }>
}): Promise<{
  tweets: ParsedXBloggerTweet[]
  usedAccounts: string[]
  warnings: string[]
  countsByHandle: Map<string, number>
  errorsByHandle: Map<string, string>
}> {
  const {
    bloggers,
    timeRange,
    includeRetweets = false,
    includeReplies = false,
    signal,
    onBatch,
    fetchProfileTweets = fetchFxEmbedProfileTweets,
    fallbackProfileTweets
  } = params

  const allowSecondaryFallback =
    Boolean(fallbackProfileTweets) ||
    (!params.fetchProfileTweets && process.env.NODE_ENV !== 'test')
  const runFallback = fallbackProfileTweets ?? fetchPublicProfileFallbackChain

  const enabled = bloggers.filter((b) => b.enabled)
  const cutoffMs = bloggerTimeCutoffMs(timeRange)
  const countsByHandle = new Map<string, number>()
  const errorsByHandle = new Map<string, string>()
  const allTweets: ParsedXBloggerTweet[] = []
  const seenUrls = new Set<string>()
  const warnings: string[] = []
  const usedSources = new Set<string>()

  let cursor = 0
  const workerCount = Math.min(CONCURRENCY, Math.max(1, enabled.length))

  const runWorker = async () => {
    let handledInWorker = 0
    while (!signal?.aborted) {
      const idx = cursor
      cursor += 1
      if (idx >= enabled.length) return

      if (handledInWorker > 0) {
        await pauseAbortable(WORKER_PACING_MS, signal)
        if (signal?.aborted) return
      }
      handledInWorker += 1

      const blogger = enabled[idx]!
      const batchId = `public-${idx + 1}`
      const handleLower = blogger.handle.toLowerCase()
      const label = `@${blogger.handle}`
      const sourceLabel = '免登录·FxEmbed'

      onBatch?.({
        type: 'batch_start',
        batchId,
        label,
        accountHandle: sourceLabel,
        handles: [blogger.handle]
      })

      let rawTweets: ParsedXBloggerTweet[] = []
      let lastError: string | null = null

      try {
        rawTweets = await fetchProfileTweets(blogger.handle, {
          count: 20,
          includeRetweets,
          includeReplies,
          ...(signal ? { signal } : {})
        })
        usedSources.add('FxEmbed(免登录)')
      } catch (err) {
        if (signal?.aborted) return
        const firstMsg = err instanceof Error ? err.message : 'FxEmbed 抓取失败'
        // 对 429 / 5xx / 网络超时做一次带退避的轻量重试，避免 @deepseek_ai / @karpathy 偶发抖动失败
        if (TRANSIENT_ERROR_RE.test(firstMsg) && !signal?.aborted) {
          await pauseAbortable(750, signal)
          if (signal?.aborted) return
          try {
            rawTweets = await fetchProfileTweets(blogger.handle, {
              count: 15,
              includeRetweets,
              includeReplies,
              ...(signal ? { signal } : {})
            })
            usedSources.add('FxEmbed(免登录)')
            lastError = null
          } catch (retryErr) {
            if (signal?.aborted) return
            lastError = retryErr instanceof Error ? retryErr.message : firstMsg
          }
        } else {
          lastError = firstMsg
        }
      }

      if (allowSecondaryFallback && rawTweets.length === 0 && !signal?.aborted) {
        const fb = await runFallback(blogger.handle, {
          includeRetweets,
          includeReplies,
          ...(signal ? { signal } : {})
        }).catch(() => ({ tweets: [] as ParsedXBloggerTweet[], validEmpty: false }))
        if (fb.tweets.length > 0) {
          rawTweets = fb.tweets
          lastError = null
          usedSources.add('公开镜像兜底(免登录)')
        } else if (fb.validEmpty) {
          lastError = null
        }
      }

      const filtered = filterTweetsByTime(rawTweets, cutoffMs)
      countsByHandle.set(handleLower, filtered.length)

      if (lastError && filtered.length === 0) {
        errorsByHandle.set(handleLower, lastError)
        onBatch?.({
          type: 'batch_done',
          batchId,
          label,
          accountHandle: sourceLabel,
          status: 'failed',
          count: 0,
          error: lastError
        })
        continue
      }

      for (const t of filtered) {
        if (seenUrls.has(t.url)) continue
        seenUrls.add(t.url)
        allTweets.push(t)
      }

      onBatch?.({
        type: 'batch_done',
        batchId,
        label,
        accountHandle: sourceLabel,
        status: 'ok',
        count: filtered.length
      })
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()))

  if (errorsByHandle.size > 0 && allTweets.length === 0) {
    warnings.push('部分博主暂未能通过 FxEmbed 获取推文，可稍后重试')
  }

  return {
    tweets: allTweets,
    usedAccounts: [...usedSources],
    warnings,
    countsByHandle,
    errorsByHandle
  }
}
