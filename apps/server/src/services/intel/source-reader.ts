import type {
  ReadSourceComment,
  ReadSourceKind,
  ReadSourceResult
} from '@goodnews/contracts'
import { isSafePublicHttpUrl, readWebpageContent } from '../../agent/local-web-tools.js'
import { inferExactDateFromTextOrUrl } from '../search/channels.js'
import { fetchTelegramChannelEntries } from '../search/community-sources.js'
import { fetchPublicXTweetDetail, parseXTweetUrl } from '../x-public/fxembed.js'
import {
  isGoogleNewsArticleUrl,
  resolveGoogleNewsArticleUrl
} from './google-news-url.js'
import {
  fetchJsonOrNull,
  readGitHubIssue,
  readGitHubPullRequest,
  readGitHubRepo,
  readGitHubTrendingPage,
  type GitHubTrendingSince
} from './source-reader-github.js'
import { attachLinkedSources } from './source-reader-links.js'
import {
  parseArcticShiftThreadPayload,
  parseHnAlgoliaItemPayload,
  parseV2exTopicDetailPayload
} from './source-reader-parsers.js'

export { attachLinkedSources, selectFollowableLinks } from './source-reader-links.js'
export {
  parseArcticShiftThreadPayload,
  parseHnAlgoliaItemPayload,
  parseV2exTopicDetailPayload
} from './source-reader-parsers.js'

const BATCH_READ_CONCURRENCY = 4
const UA = 'GoodNews-Intel/1.0 (+https://github.com)'
const GITHUB_RESERVED_OWNERS = new Set(
  'about account collections contact customer-stories enterprise events explore features issues login marketplace new notifications orgs pricing pulls search security settings signup site sponsors topics trending users'.split(
    ' '
  )
)
const TELEGRAM_RESERVED_PATHS = new Set(
  'addemoji addlist addstickers addtheme bg c iv joinchat login proxy s setlanguage share socks'.split(
    ' '
  )
)

export type SourceRoute =
  | { kind: 'x'; handle: string | null; tweetId: string }
  | { kind: 'hackernews'; itemId: string }
  | { kind: 'github_trending'; language?: string; since: GitHubTrendingSince }
  | { kind: 'github_repo'; owner: string; repo: string }
  | { kind: 'github_issue'; owner: string; repo: string; issueNumber: string }
  | { kind: 'github_pr'; owner: string; repo: string; prNumber: string }
  | { kind: 'v2ex'; topicId: string }
  | { kind: 'telegram'; channel: string; postId?: string }
  | { kind: 'reddit'; subreddit: string | null; postId: string }
  | { kind: 'webpage'; host: string }

function makeFailedSourceResult(params: {
  kind: ReadSourceKind
  platform: string
  source: string
  url: string
  author?: string | null
  error: string
}): ReadSourceResult {
  return {
    ok: false,
    kind: params.kind,
    platform: params.platform,
    source: params.source,
    url: params.url,
    author: params.author ?? null,
    title: null,
    publishedAt: null,
    metrics: {},
    content: null,
    comments: [],
    links: [],
    error: params.error
  }
}

/** 根据公开 HTTP(S) URL 自动识别深读通道（X / HN / GitHub / V2EX / Telegram / Reddit / 通用网页）。 */
export function detectSourceRoute(rawUrl: string): SourceRoute {
  const trimmed = rawUrl.trim()
  const parsedTweet = parseXTweetUrl(trimmed)
  if (parsedTweet) {
    return { kind: 'x', handle: parsedTweet.handle, tweetId: parsedTweet.tweetId }
  }

  const parsed = new URL(trimmed)
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
  const pathname = parsed.pathname.replace(/\/+$/, '')

  if (host === 'news.ycombinator.com' && pathname === '/item') {
    const id = parsed.searchParams.get('id')?.trim() ?? ''
    if (/^\d+$/.test(id)) return { kind: 'hackernews', itemId: id }
  }

  if (host === 'github.com') {
    const trendingMatch = pathname.match(/^\/trending(?:\/([^/]+))?$/i)
    if (trendingMatch) {
      const rawSince = (parsed.searchParams.get('since') ?? '').trim().toLowerCase()
      const since: GitHubTrendingSince =
        rawSince === 'weekly' || rawSince === 'monthly' ? rawSince : 'daily'
      const rawLang = trendingMatch[1] ? decodeURIComponent(trendingMatch[1]).trim() : ''
      if (rawLang.toLowerCase() !== 'developers') {
        return {
          kind: 'github_trending',
          ...(rawLang ? { language: rawLang } : {}),
          since
        }
      }
    }
    const subMatch = pathname.match(/^\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/(issues|pull)\/(\d+)$/)
    if (subMatch?.[1] && subMatch[2] && subMatch[3] && subMatch[4] && !GITHUB_RESERVED_OWNERS.has(subMatch[1].toLowerCase())) {
      const owner = subMatch[1]
      const repo = subMatch[2].replace(/\.git$/i, '')
      return subMatch[3] === 'pull'
        ? { kind: 'github_pr', owner, repo, prNumber: subMatch[4] }
        : { kind: 'github_issue', owner, repo, issueNumber: subMatch[4] }
    }
    const repoMatch = pathname.match(/^\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/)
    if (repoMatch?.[1] && repoMatch[2] && !GITHUB_RESERVED_OWNERS.has(repoMatch[1].toLowerCase())) {
      return { kind: 'github_repo', owner: repoMatch[1], repo: repoMatch[2] }
    }
  }

  if (host === 'v2ex.com' || host === 'global.v2ex.com') {
    const v2Match = pathname.match(/^\/t\/(\d+)$/)
    if (v2Match?.[1]) return { kind: 'v2ex', topicId: v2Match[1] }
  }

  if (host === 't.me' || host === 'telegram.me') {
    const previewMatch = pathname.match(/^\/s\/([A-Za-z0-9_]{4,})(?:\/(\d+))?$/)
    if (previewMatch?.[1]) {
      return { kind: 'telegram', channel: previewMatch[1], ...(previewMatch[2] ? { postId: previewMatch[2] } : {}) }
    }
    const postMatch = pathname.match(/^\/([A-Za-z0-9_]{4,})\/(\d+)$/)
    if (postMatch?.[1] && postMatch[2] && !TELEGRAM_RESERVED_PATHS.has(postMatch[1].toLowerCase())) {
      return { kind: 'telegram', channel: postMatch[1], postId: postMatch[2] }
    }
    const channelMatch = pathname.match(/^\/([A-Za-z0-9_]{4,})$/)
    if (channelMatch?.[1] && !TELEGRAM_RESERVED_PATHS.has(channelMatch[1].toLowerCase())) {
      return { kind: 'telegram', channel: channelMatch[1] }
    }
  }

  if (
    host === 'reddit.com' ||
    host === 'old.reddit.com' ||
    host === 'np.reddit.com' ||
    host === 'm.reddit.com' ||
    host === 'sh.reddit.com' ||
    host === 'new.reddit.com'
  ) {
    const rMatch = pathname.match(/^\/r\/([A-Za-z0-9_]+)\/comments\/([a-z0-9]+)(?:\/|$)/i)
    if (rMatch?.[1] && rMatch[2]) {
      return { kind: 'reddit', subreddit: rMatch[1], postId: rMatch[2].toLowerCase() }
    }
    const cMatch = pathname.match(/^\/comments\/([a-z0-9]+)(?:\/|$)/i)
    if (cMatch?.[1]) {
      return { kind: 'reddit', subreddit: null, postId: cMatch[1].toLowerCase() }
    }
  }

  if (host === 'redd.it') {
    const shortMatch = pathname.match(/^\/([a-z0-9]{5,10})$/i)
    if (shortMatch?.[1]) {
      return { kind: 'reddit', subreddit: null, postId: shortMatch[1].toLowerCase() }
    }
  }

  return { kind: 'webpage', host }
}

async function readGenericWebpage(
  url: string,
  host: string,
  signal?: AbortSignal,
  fallbackMeta?: { fetchStrategy?: string; fallbackReason?: string }
): Promise<ReadSourceResult> {
  const webpage = await readWebpageContent(url, signal)
  const inferredDate =
    webpage.publishedAt ??
    inferExactDateFromTextOrUrl(`${webpage.title ?? ''}\n${webpage.content}`, webpage.url)

  return {
    ok: true,
    kind: 'webpage',
    platform: 'Web',
    source: host || 'Web',
    url: webpage.url,
    author: null,
    title: webpage.title,
    publishedAt: inferredDate,
    metrics: {},
    content: webpage.content || null,
    comments: [],
    links: webpage.links,
    ...(fallbackMeta?.fetchStrategy ? { fetchStrategy: fallbackMeta.fetchStrategy } : {}),
    ...(fallbackMeta?.fallbackReason ? { fallbackReason: fallbackMeta.fallbackReason } : {})
  }
}

export type ReadSourceOptions = {
  signal?: AbortSignal
  followLinks?: boolean
  maxFollowLinks?: number
  onSyncTweetMetrics?: (
    tweetId: string,
    metrics: { likes?: number; retweets?: number; comments?: number }
  ) => void
}

async function readPrimarySourceUrl(
  url: string,
  route: SourceRoute,
  options: ReadSourceOptions
): Promise<ReadSourceResult> {
  const { signal } = options

  try {
    if (route.kind === 'x') {
      const detail = await fetchPublicXTweetDetail(url, signal).catch(() => null)
      if (!detail) {
        return makeFailedSourceResult({
          kind: 'x',
          platform: 'X',
          source: route.handle ? `X · @${route.handle}` : 'X',
          url,
          author: route.handle,
          error: '未能从免登录公共镜像拉取该推文内容（可能已被删除或作者受限）'
        })
      }
      if (options.onSyncTweetMetrics) {
        options.onSyncTweetMetrics(route.tweetId, detail.metrics)
      }
      const author = detail.author ?? route.handle
      return {
        ok: true,
        kind: 'x',
        platform: 'X',
        source: author ? `X · @${author.replace(/^@+/, '')}` : 'X',
        url: detail.url,
        author,
        title: detail.title,
        publishedAt: detail.publishedAt,
        metrics: detail.metrics,
        content: detail.content || null,
        ...(detail.images.length > 0 ? { images: detail.images } : {}),
        ...(detail.parentUrl ? { parentUrl: detail.parentUrl } : {}),
        ...(detail.quotedUrl ? { quotedUrl: detail.quotedUrl } : {}),
        ...(detail.collapsedLowSignalCount !== undefined && detail.collapsedLowSignalCount > 0
          ? { collapsedLowSignalCount: detail.collapsedLowSignalCount }
          : {}),
        comments: detail.comments,
        links: detail.links
      }
    }

    if (route.kind === 'hackernews') {
      const payload = await fetchJsonOrNull(
        `https://hn.algolia.com/api/v1/items/${route.itemId}`,
        { 'user-agent': UA, accept: 'application/json' },
        signal
      ).catch(() => null)
      const parsed = payload ? parseHnAlgoliaItemPayload(payload, route.itemId) : null
      return parsed?.ok ? parsed : await readGenericWebpage(url, 'news.ycombinator.com', signal)
    }

    if (route.kind === 'github_trending') {
      const parsedTrending = await readGitHubTrendingPage(url, {
        language: route.language,
        since: route.since,
        signal
      })
      return (
        parsedTrending ??
        (await readGenericWebpage(url, 'github.com', signal, {
          fetchStrategy: 'web_fallback',
          fallbackReason: 'github_trending_parse_empty'
        }))
      )
    }

    if (route.kind === 'github_repo') {
      const { result, fallbackReason } = await readGitHubRepo(route.owner, route.repo, url, signal)
      return (
        result ??
        (await readGenericWebpage(url, 'github.com', signal, {
          fetchStrategy: 'web_fallback',
          ...(fallbackReason ? { fallbackReason } : {})
        }))
      )
    }

    if (route.kind === 'github_issue') {
      const { result, fallbackReason } = await readGitHubIssue(
        route.owner,
        route.repo,
        route.issueNumber,
        url,
        signal
      )
      return (
        result ??
        (await readGenericWebpage(url, 'github.com', signal, {
          fetchStrategy: 'web_fallback',
          ...(fallbackReason ? { fallbackReason } : {})
        }))
      )
    }

    if (route.kind === 'github_pr') {
      const { result, fallbackReason } = await readGitHubPullRequest(
        route.owner,
        route.repo,
        route.prNumber,
        url,
        signal
      )
      return (
        result ??
        (await readGenericWebpage(url, 'github.com', signal, {
          fetchStrategy: 'web_fallback',
          ...(fallbackReason ? { fallbackReason } : {})
        }))
      )
    }

    if (route.kind === 'v2ex') {
      const headers = { 'user-agent': UA, accept: 'application/json' }
      const [topicData, repliesData] = await Promise.all([
        fetchJsonOrNull(`https://www.v2ex.com/api/topics/show.json?id=${route.topicId}`, headers, signal).catch(() => null),
        fetchJsonOrNull(`https://www.v2ex.com/api/replies/show.json?topic_id=${route.topicId}`, headers, signal).catch(() => null)
      ])
      const parsed = topicData ? parseV2exTopicDetailPayload(topicData, repliesData, route.topicId) : null
      return parsed?.ok ? parsed : await readGenericWebpage(url, 'v2ex.com', signal)
    }

    if (route.kind === 'telegram') {
      const entries = await fetchTelegramChannelEntries(route.channel, signal, route.postId)
      if (entries.length === 0) {
        return makeFailedSourceResult({
          kind: 'telegram',
          platform: 'Telegram',
          source: `Telegram · @${route.channel}`,
          url,
          author: route.channel,
          error: '未能从 Telegram 公开预览页读取消息（该频道可能为私有频道或已禁用网页预览）'
        })
      }
      const primary = route.postId
        ? entries.find(
            (item) =>
              item.id.endsWith(`/${route.postId}`) || item.url.endsWith(`/${route.postId}`)
          )
        : entries[0]
      if (!primary) {
        return makeFailedSourceResult({
          kind: 'telegram',
          platform: 'Telegram',
          source: `Telegram · @${route.channel}`,
          url,
          author: route.channel,
          error: `未在 Telegram 频道 @${route.channel} 公开预览页找到第 #${route.postId} 条消息（可能已删除或为纯短表情消息）`
        })
      }
      const related: ReadSourceComment[] = entries
        .filter((item) => item.url !== primary.url)
        .slice(0, 6)
        .map((item) => ({
          author: item.author,
          text: item.summary,
          publishedAt: item.publishedAt,
          url: item.url,
          ...(item.views !== undefined ? { score: item.views } : {}),
          ...(item.images && item.images.length > 0 ? { images: item.images.slice(0, 4) } : {})
        }))

      return {
        ok: true,
        kind: 'telegram',
        platform: 'Telegram',
        source: primary.sourceName,
        url: primary.url,
        author: primary.author,
        title: primary.title,
        publishedAt: primary.publishedAt,
        metrics: { ...(primary.views !== undefined ? { views: primary.views } : {}) },
        content: primary.content ?? primary.summary,
        ...(primary.images && primary.images.length > 0 ? { images: primary.images } : {}),
        comments: related,
        links: primary.links ?? []
      }
    }

    if (route.kind === 'reddit') {
      const headers = { 'user-agent': UA, accept: 'application/json' }
      const [postData, commentsData] = await Promise.all([
        fetchJsonOrNull(
          `https://arctic-shift.photon-reddit.com/api/posts/ids?ids=${encodeURIComponent(route.postId)}`,
          headers,
          signal
        ).catch(() => null),
        fetchJsonOrNull(
          `https://arctic-shift.photon-reddit.com/api/comments/search?link_id=${encodeURIComponent(route.postId)}&limit=30`,
          headers,
          signal
        ).catch(() => null)
      ])
      const parsed = parseArcticShiftThreadPayload(
        postData,
        commentsData,
        route.postId,
        route.subreddit
      )
      if (parsed && parsed.ok) return parsed
      return makeFailedSourceResult({
        kind: 'reddit',
        platform: 'Reddit',
        source: route.subreddit ? `Reddit · r/${route.subreddit}` : 'Reddit',
        url,
        error: '未能从公开镜像读取该 Reddit 帖子（帖子可能刚发布尚未归档或已被删除）'
      })
    }

    return await readGenericWebpage(url, route.host, signal)
  } catch (error) {
    const statusCode = (error as { statusCode?: number; code?: string })?.statusCode
    const code = (error as { code?: string })?.code
    if (statusCode === 400 || code === 'INVALID_ARGUMENT') {
      throw Object.assign(new Error(error instanceof Error ? error.message : '无效 URL'), {
        code: 'INVALID_ARGUMENT',
        statusCode: 400
      })
    }
    const kind: ReadSourceKind =
      route.kind === 'github_repo' ||
      route.kind === 'github_issue' ||
      route.kind === 'github_pr' ||
      route.kind === 'github_trending'
        ? 'github'
        : route.kind
    return makeFailedSourceResult({
      kind,
      platform: kind === 'webpage' ? 'Web' : kind,
      source: route.kind === 'webpage' ? route.host : kind,
      url,
      error: error instanceof Error ? error.message : '深读目标页面失败'
    })
  }
}

/** 通用一手源免登录深读：按 URL 自动分流 X / HN / GitHub / V2EX / Telegram / Reddit / 任意网页，并可选执行严格 1 跳外链递归核验。 */
export async function readSourceUrl(
  rawUrl: string,
  options: ReadSourceOptions = {}
): Promise<ReadSourceResult> {
  const url = rawUrl.trim()
  if (!isSafePublicHttpUrl(url)) {
    throw Object.assign(new Error('仅支持深读公开可访问的 HTTP/HTTPS 链接'), {
      code: 'INVALID_ARGUMENT',
      statusCode: 400
    })
  }

  let effectiveUrl = url
  if (isGoogleNewsArticleUrl(url)) {
    const resolved = await resolveGoogleNewsArticleUrl(url, options.signal)
    if (!resolved || !isSafePublicHttpUrl(resolved)) {
      return makeFailedSourceResult({
        kind: 'webpage',
        platform: 'Web',
        source: 'news.google.com',
        url,
        error: 'Google News 加密跳转链接未能还原出原始文章地址，请直接访问原文或使用检索定位原文'
      })
    }
    effectiveUrl = resolved
  }

  const route = detectSourceRoute(effectiveUrl)
  const primary = await readPrimarySourceUrl(effectiveUrl, route, options)
  const hasFollowCandidates =
    primary.links.length > 0 ||
    Boolean(primary.quotedUrl) ||
    Boolean(primary.parentUrl) ||
    primary.comments.some((c) => Boolean(c.links && c.links.length > 0))
  if (!options.followLinks || !primary.ok || !hasFollowCandidates) {
    return primary
  }

  return attachLinkedSources(primary, {
    ...(options.maxFollowLinks !== undefined ? { maxFollowLinks: options.maxFollowLinks } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
    reader: readSourceUrl
  })
}

/** 并发上限 4 的批量一手源深读：预先校验全部 URL 阻断内网 SSRF，保持输入顺序返回结果。 */
export async function readSourcesBatch(
  urls: string[],
  options: ReadSourceOptions = {}
): Promise<ReadSourceResult[]> {
  const trimmedUrls = urls.map((raw) => raw.trim())
  for (const u of trimmedUrls) {
    if (!isSafePublicHttpUrl(u)) {
      throw Object.assign(new Error('仅支持深读公开可访问的 HTTP/HTTPS 链接'), {
        code: 'INVALID_ARGUMENT',
        statusCode: 400
      })
    }
  }
  if (trimmedUrls.length === 0) return []

  const effectiveOptions: ReadSourceOptions = options.followLinks
    ? { ...options, maxFollowLinks: Math.min(3, options.maxFollowLinks ?? 2) }
    : options

  const results = new Array<ReadSourceResult>(trimmedUrls.length)
  let nextIndex = 0
  const runWorker = async (): Promise<void> => {
    while (nextIndex < trimmedUrls.length) {
      const current = nextIndex++
      const targetUrl = trimmedUrls[current]!
      try {
        results[current] = await readSourceUrl(targetUrl, effectiveOptions)
      } catch (err) {
        results[current] = makeFailedSourceResult({
          kind: 'webpage',
          platform: 'Web',
          source: 'Web',
          url: targetUrl,
          error: err instanceof Error ? err.message : '深读目标链接失败'
        })
      }
    }
  }

  const workerCount = Math.min(BATCH_READ_CONCURRENCY, trimmedUrls.length)
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()))
  return results
}
