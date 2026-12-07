import type { XBloggerPostMetrics, XBloggerPostType } from '@goodnews/contracts'
import type { HotCategory, RawGlobalCandidate } from './triage/types.js'

export type XParseContext = {
  sourceId: string
  sourceName: string
  categoryHint: HotCategory
}

type JsonRecord = Record<string, unknown>

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const num = Number(value.trim())
    if (Number.isFinite(num)) return num
  }
  return undefined
}

function parseIsoDate(raw: unknown): string | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const d = new Date(raw)
    return Number.isNaN(d.getTime()) ? null : d.toISOString()
  }
  if (typeof raw !== 'string' || !raw.trim()) return null
  const num = Number(raw)
  if (Number.isFinite(num) && /^\d{10,13}$/.test(raw.trim())) {
    const ms = raw.trim().length === 10 ? num * 1000 : num
    const d = new Date(ms)
    return Number.isNaN(d.getTime()) ? null : d.toISOString()
  }
  const parsed = new Date(raw)
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString()
}

/** 将 X 原生 `twitter://trending/...` 或 `twitter://search/?query=...` 转为标准可打开的 HTTPS 链接。 */
export function normalizeXTrendUrl(rawUrl: string | null, trendName: string): string {
  if (rawUrl) {
    if (rawUrl.startsWith('https://') || rawUrl.startsWith('http://')) {
      return rawUrl.replace(/^https?:\/\/(www\.)?twitter\.com\b/i, 'https://x.com')
    }
    if (rawUrl.startsWith('twitter://trending/')) {
      const eventId = rawUrl.slice('twitter://trending/'.length).split(/[/?#]/)[0]
      if (eventId) return `https://x.com/i/trending/${eventId}`
    }
    if (rawUrl.startsWith('twitter://search')) {
      try {
        const parsed = new URL(rawUrl.replace('twitter://', 'https://x.com/'))
        const query = parsed.searchParams.get('query')
        if (query) {
          return `https://x.com/search?q=${encodeURIComponent(query)}&src=trend_click`
        }
      } catch {
        // 回退按趋势名构造搜索链接
      }
    }
  }
  return `https://x.com/search?q=${encodeURIComponent(trendName)}&src=trend_click`
}

function extractPostCount(domainContext: string | null, metaDescription: string | null): string | undefined {
  for (const text of [metaDescription, domainContext]) {
    if (!text) continue
    const match = text.match(/([\d,.]+\s*[KMBkmb]?)\s*posts?/i)
    if (match?.[1]) return match[1].replace(/\s+/g, '')
  }
  return undefined
}

function isPromotedItem(node: JsonRecord, entryId?: string): boolean {
  if (entryId && /^promoted-/i.test(entryId)) return true
  if (node.promotedMetadata || node.promoted_metadata) return true

  const metaDesc =
    (isRecord(node.trend_metadata) ? asString(node.trend_metadata.meta_description) : null) ??
    asString(node.description)
  if (metaDesc && /^promoted by\b/i.test(metaDesc)) return true

  const trendUrl = isRecord(node.trend_url) ? asString(node.trend_url.url) : null
  if (trendUrl && /src=promoted_trend_click/i.test(trendUrl)) return true

  return false
}

function makeTitleFromText(text: string): string {
  const oneLine = text.replace(/\s+/g, ' ').trim()
  if (oneLine.length <= 120) return oneLine
  return `${oneLine.slice(0, 117)}...`
}

function extractTweetCandidate(node: JsonRecord, ctx: XParseContext): RawGlobalCandidate | null {
  let tweet: JsonRecord | null = null
  if (node.__typename === 'Tweet' && isRecord(node.legacy)) {
    tweet = node
  } else if (
    node.__typename === 'TweetWithVisibilityResults' &&
    isRecord(node.tweet) &&
    isRecord(node.tweet.legacy)
  ) {
    tweet = node.tweet
  }
  if (!tweet || !isRecord(tweet.legacy)) return null

  const legacy = tweet.legacy
  const lang = asString(legacy.lang)
  // X 纯外链无文字媒体/广告贴通常标为 zxx，过滤以降低噪声
  if (lang === 'zxx') return null

  const restId = asString(tweet.rest_id) ?? asString(legacy.id_str)
  if (!restId) return null

  const core = isRecord(tweet.core) ? tweet.core : null
  const userResults = core && isRecord(core.user_results) ? core.user_results : null
  const userResult =
    userResults && isRecord(userResults.result) && userResults.result.__typename !== 'UserUnavailable'
      ? userResults.result
      : null

  const userCore = userResult && isRecord(userResult.core) ? userResult.core : null
  const userLegacy = userResult && isRecord(userResult.legacy) ? userResult.legacy : null
  // 新版 X GraphQL 已把 screen_name/name 迁移至 userResult.core，须优先读取并回退 legacy
  const screenName = asString(userCore?.screen_name) ?? asString(userLegacy?.screen_name)
  const displayName = asString(userCore?.name) ?? asString(userLegacy?.name)

  const noteTweet = isRecord(tweet.note_tweet) ? tweet.note_tweet : null
  const noteResults = noteTweet && isRecord(noteTweet.note_tweet_results) ? noteTweet.note_tweet_results : null
  const noteResult = noteResults && isRecord(noteResults.result) ? noteResults.result : null
  const fullText = asString(noteResult?.text) ?? asString(legacy.full_text)
  if (!fullText) return null

  const viewsObj = isRecord(tweet.views) ? tweet.views : null
  const views = asNumber(viewsObj?.count)
  const author = screenName ? `@${screenName}` : displayName ?? null
  const urlHandle = screenName ?? 'i'

  return {
    sourceId: ctx.sourceId,
    platform: 'x',
    sourceName: ctx.sourceName,
    categoryHint: ctx.categoryHint,
    title: makeTitleFromText(fullText),
    summary: fullText.replace(/\s+/g, ' ').trim().slice(0, 600),
    url: `https://x.com/${urlHandle}/status/${restId}`,
    author,
    publishedAt: parseIsoDate(legacy.created_at),
    metrics: {
      likes: asNumber(legacy.favorite_count),
      retweets: asNumber(legacy.retweet_count),
      replies: asNumber(legacy.reply_count),
      bookmarks: asNumber(legacy.bookmark_count),
      ...(views !== undefined ? { views } : {})
    },
    isPromoted: false,
    lang
  }
}

function extractTrendCandidate(
  node: JsonRecord,
  ctx: XParseContext,
  entryId?: string
): RawGlobalCandidate | null {
  if (node.__typename !== 'TimelineTrend' && node.itemType !== 'TimelineTrend') return null
  if (isPromotedItem(node, entryId)) return null

  const name = asString(node.name)
  if (!name) return null

  const meta = isRecord(node.trend_metadata) ? node.trend_metadata : null
  const socialCtx = isRecord(node.social_context) ? node.social_context : null
  const domainContext = asString(meta?.domain_context) ?? asString(socialCtx?.text)
  const metaDescription = asString(meta?.meta_description) ?? asString(node.description)
  const rawUrl = isRecord(node.trend_url) ? asString(node.trend_url.url) : null
  const postCount = extractPostCount(domainContext, metaDescription)

  const summaryParts = [domainContext, metaDescription].filter(Boolean)
  return {
    sourceId: ctx.sourceId,
    platform: 'x',
    sourceName: ctx.sourceName,
    categoryHint: ctx.categoryHint,
    title: name,
    summary: summaryParts.join(' · ') || name,
    url: normalizeXTrendUrl(rawUrl, name),
    author: null,
    publishedAt: null,
    metrics: postCount ? { postCount } : {},
    isPromoted: false,
    lang: null
  }
}

function extractAiTrends(payload: unknown, ctx: XParseContext): RawGlobalCandidate[] {
  if (!isRecord(payload) || !isRecord(payload.data) || !isRecord(payload.data.story_topic)) {
    return []
  }
  const stories = payload.data.story_topic.stories
  if (!isRecord(stories) || !Array.isArray(stories.items)) return []

  const results: RawGlobalCandidate[] = []
  for (const item of stories.items) {
    if (!isRecord(item) || !isRecord(item.trend_results) || !isRecord(item.trend_results.result)) {
      continue
    }
    const res = item.trend_results.result
    if (res.__typename !== 'AiTrend' || !isRecord(res.core)) continue

    const name = asString(res.core.name)
    if (!name) continue
    const hook = asString(res.core.hook) ?? ''
    const category = asString(res.core.category)
    const restId = asString(res.rest_id)
    const postCountNum = asNumber(res.post_count)

    results.push({
      sourceId: ctx.sourceId,
      platform: 'x',
      sourceName: ctx.sourceName,
      categoryHint: ctx.categoryHint,
      title: name,
      summary: [category, hook].filter(Boolean).join(' · ') || name,
      url: restId ? `https://x.com/i/trending/${restId}` : normalizeXTrendUrl(null, name),
      author: null,
      publishedAt: parseIsoDate(res.core.created_at_ms),
      metrics: postCountNum !== undefined ? { postCount: String(postCountNum) } : {},
      isPromoted: false,
      lang: null
    })
  }
  return results
}

function collectFromNode(
  node: unknown,
  ctx: XParseContext,
  out: RawGlobalCandidate[],
  seenUrls: Set<string>,
  entryId?: string
): void {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const item of node) {
      collectFromNode(item, ctx, out, seenUrls, entryId)
    }
    return
  }

  const record = node as JsonRecord
  const nextEntryId = asString(record.entryId) ?? entryId

  if (isPromotedItem(record, nextEntryId)) {
    return
  }

  if (record.__typename === 'TimelineTrend' || record.itemType === 'TimelineTrend') {
    const trend = extractTrendCandidate(record, ctx, nextEntryId)
    if (trend && !seenUrls.has(trend.url)) {
      seenUrls.add(trend.url)
      out.push(trend)
    }
    return
  }

  if (record.__typename === 'Tweet' || record.__typename === 'TweetWithVisibilityResults') {
    const tweet = extractTweetCandidate(record, ctx)
    if (tweet && !seenUrls.has(tweet.url)) {
      seenUrls.add(tweet.url)
      out.push(tweet)
    }
    return
  }

  for (const val of Object.values(record)) {
    if (val && typeof val === 'object') {
      collectFromNode(val, ctx, out, seenUrls, nextEntryId)
    }
  }
}

/** 解析已捕获的 X GraphQL JSON 载荷为标准化 RawGlobalCandidate[]；自动过滤推广广告与 zxx 废帖。 */
export function parseXGraphqlResponse(
  operationName: string,
  payload: unknown,
  context: XParseContext
): RawGlobalCandidate[] {
  if (!isRecord(payload) || !isRecord(payload.data)) return []

  if (operationName === 'useStoryTopicQuery') {
    return extractAiTrends(payload, context)
  }

  let root: unknown = null
  if (operationName === 'SearchTimeline') {
    const search = isRecord(payload.data.search_by_raw_query)
      ? payload.data.search_by_raw_query
      : null
    const timeline = search && isRecord(search.search_timeline) ? search.search_timeline : null
    root = timeline?.timeline ?? null
  } else if (operationName === 'GenericTimelineById') {
    const timeline = isRecord(payload.data.timeline) ? payload.data.timeline : null
    root = timeline?.timeline ?? null
  } else if (operationName === 'ExplorePage') {
    const explorePage = isRecord(payload.data.explore_page) ? payload.data.explore_page : null
    const body = explorePage && isRecord(explorePage.body) ? explorePage.body : null
    const initial = body && isRecord(body.initialTimeline) ? body.initialTimeline : null
    const inner = initial && isRecord(initial.timeline) ? initial.timeline : null
    root = inner?.timeline ?? null
  } else {
    // 忽略 ExploreSidebar / ViewerBadgeCounts 等非主内容接口，防止搜索页混入无关侧边栏热词
    return []
  }

  if (!root) return []
  const out: RawGlobalCandidate[] = []
  const seenUrls = new Set<string>()
  collectFromNode(root, context, out, seenUrls)
  return out
}

export type ParsedXFollowingUser = {
  handle: string
  displayName: string | null
  xUserId: string | null
  bio: string | null
  followersCount: number | null
  avatarUrl: string | null
}

export type ParsedXBloggerTweet = {
  tweetId: string
  bloggerHandle: string
  bloggerName: string | null
  postType: XBloggerPostType
  title: string
  summary: string
  url: string
  publishedAt: string | null
  metrics: XBloggerPostMetrics
  quotedText: string | null
  lang: string | null
}

function normalizeUserHandle(raw: string | null): string | null {
  if (!raw) return null
  const clean = raw.trim().replace(/^@+/, '')
  return /^[A-Za-z0-9_]{1,30}$/.test(clean) ? clean : null
}

function collectFollowingUsersFromNode(
  node: unknown,
  out: ParsedXFollowingUser[],
  seenHandles: Set<string>
): void {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const item of node) collectFollowingUsersFromNode(item, out, seenHandles)
    return
  }

  const record = node as JsonRecord
  if (record.__typename === 'User') {
    const core = isRecord(record.core) ? record.core : null
    const legacy = isRecord(record.legacy) ? record.legacy : null
    const avatar = isRecord(record.avatar) ? record.avatar : null
    const handle = normalizeUserHandle(asString(core?.screen_name) ?? asString(legacy?.screen_name))
    if (handle) {
      const key = handle.toLowerCase()
      if (!seenHandles.has(key)) {
        seenHandles.add(key)
        const followers = asNumber(legacy?.followers_count)
        out.push({
          handle,
          displayName: asString(core?.name) ?? asString(legacy?.name),
          xUserId: asString(record.rest_id) ?? asString(legacy?.id_str),
          bio: asString(legacy?.description),
          followersCount: followers !== undefined ? Math.round(followers) : null,
          avatarUrl: asString(avatar?.image_url) ?? asString(legacy?.profile_image_url_https)
        })
      }
    }
    return
  }

  for (const val of Object.values(record)) {
    if (val && typeof val === 'object') {
      collectFollowingUsersFromNode(val, out, seenHandles)
    }
  }
}

/** 解析 X `Following` GraphQL 载荷中当前登录号关注的博主清单。 */
export function parseXFollowingUsers(payload: unknown): ParsedXFollowingUser[] {
  if (!isRecord(payload) || !isRecord(payload.data)) return []
  const user = isRecord(payload.data.user) ? payload.data.user : null
  const result = user && isRecord(user.result) ? user.result : null
  const timelineObj = result && isRecord(result.timeline) ? result.timeline : null
  const root = timelineObj?.timeline ?? payload.data
  if (!root) return []

  const out: ParsedXFollowingUser[] = []
  const seenHandles = new Set<string>()
  collectFollowingUsersFromNode(root, out, seenHandles)
  return out
}

function unwrapTweetRecord(node: JsonRecord): JsonRecord | null {
  if (node.__typename === 'Tweet' && isRecord(node.legacy)) return node
  if (
    node.__typename === 'TweetWithVisibilityResults' &&
    isRecord(node.tweet) &&
    isRecord(node.tweet.legacy)
  ) {
    return node.tweet
  }
  return null
}

function extractTweetAuthor(tweet: JsonRecord): {
  handle: string | null
  displayName: string | null
  userId: string | null
} {
  const core = isRecord(tweet.core) ? tweet.core : null
  const userResults = core && isRecord(core.user_results) ? core.user_results : null
  const userResult =
    userResults && isRecord(userResults.result) && userResults.result.__typename !== 'UserUnavailable'
      ? userResults.result
      : null
  const userCore = userResult && isRecord(userResult.core) ? userResult.core : null
  const userLegacy = userResult && isRecord(userResult.legacy) ? userResult.legacy : null
  return {
    handle: normalizeUserHandle(asString(userCore?.screen_name) ?? asString(userLegacy?.screen_name)),
    displayName: asString(userCore?.name) ?? asString(userLegacy?.name),
    userId: userResult ? asString(userResult.rest_id) ?? asString(userLegacy?.id_str) : null
  }
}

function extractTweetFullText(tweet: JsonRecord): string | null {
  const legacy = isRecord(tweet.legacy) ? tweet.legacy : null
  if (!legacy) return null
  const noteTweet = isRecord(tweet.note_tweet) ? tweet.note_tweet : null
  const noteResults =
    noteTweet && isRecord(noteTweet.note_tweet_results) ? noteTweet.note_tweet_results : null
  const noteResult = noteResults && isRecord(noteResults.result) ? noteResults.result : null
  return asString(noteResult?.text) ?? asString(legacy.full_text)
}

function extractQuotedText(tweet: JsonRecord): string | null {
  const quotedWrap = isRecord(tweet.quoted_status_result) ? tweet.quoted_status_result : null
  const quotedRaw = quotedWrap && isRecord(quotedWrap.result) ? quotedWrap.result : null
  if (!quotedRaw) return null
  const quotedTweet = unwrapTweetRecord(quotedRaw)
  if (!quotedTweet) return null
  const qText = extractTweetFullText(quotedTweet)
  if (!qText) return null
  const qAuthor = extractTweetAuthor(quotedTweet)
  const prefix = qAuthor.handle ? `@${qAuthor.handle}: ` : ''
  return `${prefix}${qText.replace(/\s+/g, ' ').trim()}`.slice(0, 400)
}

function extractBloggerTweet(
  node: JsonRecord,
  options: { includeRetweets?: boolean; includeReplies?: boolean }
): ParsedXBloggerTweet | null {
  const tweet = unwrapTweetRecord(node)
  if (!tweet || !isRecord(tweet.legacy)) return null

  const legacy = tweet.legacy
  const lang = asString(legacy.lang)
  if (lang === 'zxx') return null

  const restId = asString(tweet.rest_id) ?? asString(legacy.id_str)
  if (!restId) return null

  const author = extractTweetAuthor(tweet)
  if (!author.handle) return null

  const fullText = extractTweetFullText(tweet)
  if (!fullText) return null

  const isRetweet = Boolean(legacy.retweeted_status_result) || fullText.startsWith('RT @')
  if (isRetweet && !options.includeRetweets) return null

  const replyToTweet = asString(legacy.in_reply_to_status_id_str)
  const replyToUser = asString(legacy.in_reply_to_user_id_str)
  const isReplyToOther =
    Boolean(replyToTweet) && (!author.userId || !replyToUser || replyToUser !== author.userId)
  if (isReplyToOther && !options.includeReplies) return null

  const quotedText = extractQuotedText(tweet)
  const postType: XBloggerPostType = isRetweet
    ? 'retweet'
    : isReplyToOther
      ? 'reply'
      : quotedText
        ? 'quote'
        : 'original'

  const viewsObj = isRecord(tweet.views) ? tweet.views : null
  const views = asNumber(viewsObj?.count)
  const oneLine = fullText.replace(/\s+/g, ' ').trim()

  return {
    tweetId: restId,
    bloggerHandle: author.handle,
    bloggerName: author.displayName,
    postType,
    title: makeTitleFromText(oneLine),
    summary: oneLine.slice(0, 1600),
    url: `https://x.com/${author.handle}/status/${restId}`,
    publishedAt: parseIsoDate(legacy.created_at),
    metrics: {
      likes: asNumber(legacy.favorite_count),
      retweets: asNumber(legacy.retweet_count),
      replies: asNumber(legacy.reply_count),
      bookmarks: asNumber(legacy.bookmark_count),
      ...(views !== undefined ? { views } : {})
    },
    quotedText,
    lang
  }
}

function collectBloggerTweetsFromNode(
  node: unknown,
  options: { includeRetweets?: boolean; includeReplies?: boolean },
  out: ParsedXBloggerTweet[],
  seenUrls: Set<string>,
  entryId?: string
): void {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const item of node) {
      collectBloggerTweetsFromNode(item, options, out, seenUrls, entryId)
    }
    return
  }

  const record = node as JsonRecord
  const nextEntryId = asString(record.entryId) ?? entryId
  if (isPromotedItem(record, nextEntryId)) return

  if (record.__typename === 'Tweet' || record.__typename === 'TweetWithVisibilityResults') {
    const parsed = extractBloggerTweet(record, options)
    if (parsed && !seenUrls.has(parsed.url)) {
      seenUrls.add(parsed.url)
      out.push(parsed)
    }
    return
  }

  for (const val of Object.values(record)) {
    if (val && typeof val === 'object') {
      collectBloggerTweetsFromNode(val, options, out, seenUrls, nextEntryId)
    }
  }
}

/** 从 X GraphQL 载荷的 errors 数组提取简短报错原因（如 ProductDisabled / DenySuspendedUsers）。 */
export function extractXGraphqlErrorMessage(payload: unknown): string | null {
  if (!isRecord(payload) || !Array.isArray(payload.errors) || payload.errors.length === 0) {
    return null
  }
  const first = payload.errors[0]
  if (!isRecord(first)) return null
  return asString(first.message)
}

/** 解析博主关注流 / 博主主页 / 检索接口中的推文（无热度门槛、保留长推全文并区分原创/引用/转推/回复）。 */
export function parseXBloggerTweets(
  operationName: string,
  payload: unknown,
  options: { includeRetweets?: boolean; includeReplies?: boolean } = {}
): ParsedXBloggerTweet[] {
  if (!isRecord(payload) || !isRecord(payload.data)) return []

  let root: unknown = null
  if (operationName === 'SearchTimeline') {
    const search = isRecord(payload.data.search_by_raw_query)
      ? payload.data.search_by_raw_query
      : null
    const timeline = search && isRecord(search.search_timeline) ? search.search_timeline : null
    root = timeline?.timeline ?? null
  } else if (
    operationName === 'UserTweets' ||
    operationName === 'UserTweetsAndReplies' ||
    operationName === 'UserOriginalsTimeline'
  ) {
    const user = isRecord(payload.data.user) ? payload.data.user : null
    const result = user && isRecord(user.result) ? user.result : null
    const timelineV2 = result && isRecord(result.timeline_v2) ? result.timeline_v2 : null
    const timelineLegacy = result && isRecord(result.timeline) ? result.timeline : null
    root = timelineV2?.timeline ?? timelineLegacy?.timeline ?? null
  } else if (operationName === 'HomeLatestTimeline' || operationName === 'HomeTimeline') {
    const home = isRecord(payload.data.home) ? payload.data.home : null
    root = home?.home_timeline_urt ?? null
  } else {
    return []
  }

  if (!root) return []
  const out: ParsedXBloggerTweet[] = []
  const seenUrls = new Set<string>()
  collectBloggerTweetsFromNode(root, options, out, seenUrls)
  return out
}
