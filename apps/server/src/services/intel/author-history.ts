import type {
  AuthorHistoryExpandedDetail,
  AuthorHistoryInput,
  AuthorHistoryItem,
  AuthorHistoryPlatform,
  AuthorHistoryResult,
  IntelLink,
  IntelTraceEdge,
  ReadSourceMetrics
} from '@goodnews/contracts'
import { isSafePublicHttpUrl } from '../../agent/local-web-tools.js'
import { asArray, asRecord, asString } from '../../collectors/base.js'
import type { Db } from '../../infra/db/connection.js'
import { proxyFetch } from '../../infra/net/proxy.js'
import { normalizeGlobalUrl } from '../hot/triage/layer1-clean.js'
import { cleanText, decodeEntities, parseDate, stripHtml } from '../ingest/clean.js'
import { buildTimeout } from '../search/channels.js'
import { asFiniteNumber } from '../x-public/fxembed-detail.js'
import { fetchPublicXUserTimeline } from '../x-public/fxembed.js'
import { isDirectImageUrl } from './media-extract.js'
import { readSourceUrl } from './source-reader.js'

const REQUEST_TIMEOUT_MS = 12_000
const EXPAND_COMMENTS_CONCURRENCY = 2
const MAX_EXPAND_COMMENTS = 4
const UA = 'GoodNews-Intel/1.0 (+https://github.com)'
const X_HOSTS = new Set([
  'x.com', 'www.x.com', 'mobile.x.com', 'twitter.com', 'www.twitter.com', 'mobile.twitter.com', 'fxtwitter.com', 'vxtwitter.com'
])
const X_RESERVED_PATHS = new Set(
  'i home explore search notifications messages settings compose intent hashtag login signup account tos privacy share lists communities bookmarks jobs spaces'.split(' ')
)
const GITHUB_RESERVED_OWNERS = new Set(
  'about account apps codespaces collections contact copilot customer-stories discussions enterprise events explore features gist issues login marketplace new notifications orgs pricing pulls readme resources search security settings signup site solutions sponsors team topics trending users why-github'.split(' ')
)
const TIME_RANGE_MS: Record<'7d' | '30d' | '90d', number> = {
  '7d': 7 * 86_400_000,
  '30d': 30 * 86_400_000,
  '90d': 90 * 86_400_000
}

export type AuthorTraceWarningLookup = {
  getPriorWarningsForUrlOrAuthor(url: string, author?: string | null): IntelTraceEdge[]
}
export type FetchAuthorHistoryOptions = {
  db?: Db
  traceStore?: AuthorTraceWarningLookup
  signal?: AbortSignal
}
type FetchHistoryOutcome = {
  ok: boolean
  authorName: string | null
  items: AuthorHistoryItem[]
  error?: string
}
type CachedXBloggerRow = {
  tweet_id: string
  blogger_handle: string
  blogger_name: string | null
  post_type: string
  title: string
  summary: string
  url: string
  published_at: string | null
  metrics_json: string | null
  quoted_text: string | null
}

/** 从公开帖子或主页 URL 自动反推平台与作者标识，过滤保留路径与非法句柄。 */
export function inferAuthorFromUrl(
  rawUrl: string
): { platform: AuthorHistoryPlatform; author: string } | null {
  let parsed: URL
  try {
    parsed = new URL(rawUrl.trim())
  } catch {
    return null
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null

  const host = parsed.hostname.toLowerCase()
  const first = parsed.pathname.split('/').filter(Boolean)[0] ?? ''

  if (X_HOSTS.has(host)) {
    const clean = first.replace(/^@+/, '')
    if (!clean || !/^[A-Za-z0-9_]{1,30}$/.test(clean) || X_RESERVED_PATHS.has(clean.toLowerCase())) {
      return null
    }
    return { platform: 'x', author: clean }
  }
  if (host === 'github.com' || host === 'www.github.com') {
    if (!first || !/^[A-Za-z0-9_.-]{1,39}$/.test(first) || GITHUB_RESERVED_OWNERS.has(first.toLowerCase())) {
      return null
    }
    return { platform: 'github', author: first }
  }
  if (host === 'reddit.com' || host.endsWith('.reddit.com')) {
    const user = parsed.pathname.match(/^\/(?:u|user)\/([A-Za-z0-9_-]{1,40})(?:\/|$)/i)?.[1]
    if (!user || /^(?:me|deleted|removed)$/i.test(user)) return null
    return { platform: 'reddit', author: user }
  }
  if (host === 'v2ex.com' || host === 'www.v2ex.com' || host === 'global.v2ex.com') {
    const user = parsed.pathname.match(/^\/member\/([A-Za-z0-9_-]{1,40})(?:\/|$)/i)?.[1]
    if (user) return { platform: 'v2ex', author: user }
  }
  return null
}

function cleanAuthorIdentifier(platform: AuthorHistoryPlatform, rawAuthor: string): string {
  const trimmed = rawAuthor.trim()
  return (platform === 'reddit' ? trimmed.replace(/^\/?u\//i, '') : trimmed).replace(/^@+/, '').trim()
}

function buildAuthorProfileUrl(platform: AuthorHistoryPlatform, author: string): string {
  const encoded = encodeURIComponent(author)
  if (platform === 'x') return `https://x.com/${encoded}`
  if (platform === 'github') return `https://github.com/${encoded}`
  if (platform === 'reddit') return `https://www.reddit.com/u/${encoded}`
  return `https://www.v2ex.com/member/${encoded}`
}

function publishedAtMs(value: string | null): number {
  if (!value) return -1
  const ms = Date.parse(value)
  return Number.isNaN(ms) ? -1 : ms
}

function unixSecondsToIso(value: unknown): string | null {
  const sec = asFiniteNumber(value)
  return sec !== undefined && sec > 0 ? new Date(sec * 1000).toISOString() : null
}

function isRedditHostUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, '')
    return host === 'reddit.com' || host.endsWith('.reddit.com') || host === 'redd.it'
  } catch {
    return false
  }
}

function dedupeAndSortNewest(items: AuthorHistoryItem[]): AuthorHistoryItem[] {
  const out: AuthorHistoryItem[] = []
  const seenIds = new Set<string>()
  const seenUrls = new Set<string>()
  for (const item of items) {
    const urlKey = normalizeGlobalUrl(item.url).toLowerCase()
    if ((item.id && seenIds.has(item.id)) || seenUrls.has(urlKey)) continue
    if (item.id) seenIds.add(item.id)
    seenUrls.add(urlKey)
    out.push(item)
  }
  out.sort((a, b) => publishedAtMs(b.publishedAt) - publishedAtMs(a.publishedAt))
  return out
}

async function fetchJsonDetailed(
  url: string,
  headers: Record<string, string>,
  signal?: AbortSignal
): Promise<{ ok: boolean; status: number; data: unknown; error?: string }> {
  try {
    const res = await proxyFetch(
      url,
      { headers, signal: buildTimeout(REQUEST_TIMEOUT_MS, signal) },
      { mode: 'auto' }
    )
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined)
      return { ok: false, status: res.status, data: null, error: `HTTP ${res.status}` }
    }
    return { ok: true, status: res.status, data: (await res.json()) as unknown }
  } catch (err) {
    return { ok: false, status: 0, data: null, error: err instanceof Error ? err.message : '网络请求失败' }
  }
}

function failOutcome(error: string, authorName: string | null = null): FetchHistoryOutcome {
  return { ok: false, authorName, items: [], error }
}

function buildMetrics(m: Record<string, unknown>): ReadSourceMetrics {
  const out: ReadSourceMetrics = {}
  const set = (key: keyof ReadSourceMetrics, val: unknown): void => {
    const n = asFiniteNumber(val)
    if (n !== undefined) out[key] = n
  }
  set('likes', m.likes)
  set('retweets', m.retweets)
  set('comments', m.replies ?? m.comments)
  set('views', m.views)
  set('stars', m.stars)
  set('forks', m.forks)
  set('openIssues', m.openIssues)
  set('points', m.points)
  return out
}

function parseCachedXMetrics(rawJson: string | null): ReadSourceMetrics {
  if (!rawJson) return {}
  try {
    return buildMetrics(asRecord(JSON.parse(rawJson)))
  } catch {
    return {}
  }
}

/** 仅只读合入本地 x_blogger_posts 归档，绝不向常驻 x_bloggers 表写入临时溯源对象。 */
function loadCachedXPosts(
  db: Db | undefined,
  handle: string,
  options: { includeReplies?: boolean; includeRetweets?: boolean }
): { authorName: string | null; items: AuthorHistoryItem[] } {
  if (!db) return { authorName: null, items: [] }
  try {
    const rows = db
      .prepare(
        `SELECT tweet_id, blogger_handle, blogger_name, post_type, title, summary, url, published_at, metrics_json, quoted_text
         FROM x_blogger_posts WHERE LOWER(blogger_handle) = LOWER(?)
         ORDER BY COALESCE(published_at, fetched_at) DESC LIMIT 120`
      )
      .all(handle) as CachedXBloggerRow[]
    let authorName: string | null = null
    const items: AuthorHistoryItem[] = []
    for (const row of rows) {
      const postType =
        row.post_type === 'quote' || row.post_type === 'reply' || row.post_type === 'retweet'
          ? row.post_type
          : 'original'
      if ((postType === 'reply' && !options.includeReplies) || (postType === 'retweet' && !options.includeRetweets)) {
        continue
      }
      if (!authorName && row.blogger_name) authorName = row.blogger_name
      items.push({
        id: row.tweet_id,
        platform: 'x',
        author: row.blogger_handle || handle,
        postType,
        title: row.title,
        summary: row.summary,
        url: normalizeGlobalUrl(row.url),
        publishedAt: row.published_at,
        metrics: parseCachedXMetrics(row.metrics_json),
        ...(row.quoted_text ? { quotedText: row.quoted_text } : {})
      })
    }
    return { authorName, items }
  } catch {
    return { authorName: null, items: [] }
  }
}

async function fetchXAuthorHistory(
  author: string,
  input: AuthorHistoryInput,
  options: FetchAuthorHistoryOptions
): Promise<FetchHistoryOutcome> {
  const limit = Math.min(50, Math.max(1, Math.floor(input.limit ?? 20)))
  // 存在关键词筛选时适度扩大实时扫描窗口（触发 cursor 第 2 页），提高历史命中率
  const liveLimit = input.q?.trim() ? Math.min(40, Math.max(30, limit)) : Math.min(40, Math.max(20, limit))

  let liveError: string | undefined
  let liveAuthorName: string | null = null
  const liveItems: AuthorHistoryItem[] = []

  try {
    const timeline = await fetchPublicXUserTimeline(author, {
      limit: liveLimit,
      ...(input.includeReplies !== undefined ? { includeReplies: input.includeReplies } : {}),
      ...(input.includeRetweets !== undefined ? { includeRetweets: input.includeRetweets } : {}),
      ...(options.signal ? { signal: options.signal } : {})
    })
    liveAuthorName = timeline.authorName
    for (const t of timeline.items) {
      liveItems.push({
        id: t.tweetId,
        platform: 'x',
        author: t.bloggerHandle || author,
        postType: t.postType,
        title: t.title,
        summary: t.summary,
        url: normalizeGlobalUrl(t.url),
        publishedAt: t.publishedAt,
        metrics: buildMetrics(t.metrics),
        ...(t.quotedText ? { quotedText: t.quotedText } : {}),
        ...(t.quotedUrl ? { quotedUrl: t.quotedUrl } : {}),
        ...(t.images && t.images.length > 0 ? { images: t.images } : {}),
        ...(t.links && t.links.length > 0 ? { links: t.links } : {})
      })
    }
  } catch (err) {
    liveError = err instanceof Error ? err.message : 'X 免登录时间线拉取失败'
  }

  const cached = loadCachedXPosts(options.db, author, {
    ...(input.includeReplies !== undefined ? { includeReplies: input.includeReplies } : {}),
    ...(input.includeRetweets !== undefined ? { includeRetweets: input.includeRetweets } : {})
  })
  // 实时结果排前（含最新互动与附图/外链），本地归档补齐更早记录并按 tweetId / URL 去重
  const merged = dedupeAndSortNewest([...liveItems, ...cached.items])
  const authorName = liveAuthorName ?? cached.authorName
  if (liveError && merged.length === 0) return failOutcome(liveError, authorName)
  return { ok: true, authorName, items: merged }
}

/** 解析 GitHub 用户近期仓库与 Issue/PR 活动列表为统一历史条目。 */
export function parseGitHubAuthorHistory(
  reposPayload: unknown,
  issuesPayload: unknown,
  author: string
): AuthorHistoryItem[] {
  const items: AuthorHistoryItem[] = []

  for (const raw of asArray(reposPayload)) {
    const r = asRecord(raw)
    const fullName = asString(r.full_name)
    const url = asString(r.html_url) || (fullName ? `https://github.com/${fullName}` : '')
    if (!fullName || !url) continue

    const desc = cleanText(asString(r.description))
    const lang = asString(r.language)
    const topics = asArray(r.topics).map((t) => asString(t)).filter(Boolean).slice(0, 6)
    const summary = [desc, lang ? `语言: ${lang}` : '', topics.length ? `标签: ${topics.join(', ')}` : '']
      .filter(Boolean)
      .join(' · ')
    const homepage = asString(r.homepage).trim()
    const links: IntelLink[] =
      homepage && isSafePublicHttpUrl(homepage) ? [{ text: '项目主页', url: homepage }] : []

    items.push({
      id: `repo:${asString(r.id) || fullName}`,
      platform: 'github',
      author: asString(asRecord(r.owner).login) || author,
      postType: 'repo',
      title: fullName,
      summary: (summary || fullName).slice(0, 600),
      url,
      publishedAt:
        parseDate(asString(r.pushed_at)) ??
        parseDate(asString(r.updated_at)) ??
        parseDate(asString(r.created_at)),
      metrics: buildMetrics({
        stars: r.stargazers_count,
        forks: r.forks_count,
        openIssues: r.open_issues_count
      }),
      ...(links.length > 0 ? { links } : {})
    })
  }

  for (const raw of asArray(asRecord(issuesPayload).items)) {
    const it = asRecord(raw)
    const url = asString(it.html_url)
    const rawTitle = cleanText(asString(it.title))
    if (!url || !rawTitle) continue

    const num = asFiniteNumber(it.number)
    const repoLabel = asString(it.repository_url).match(/\/repos\/([^/]+\/[^/]+)$/i)?.[1] ?? ''
    const prefix = [repoLabel, `${it.pull_request ? 'PR' : 'Issue'}${num !== undefined ? ` #${num}` : ''}`]
      .filter(Boolean)
      .join(' ')
    const comments = asFiniteNumber(it.comments)

    items.push({
      id: `issue:${asString(it.id) || url}`,
      platform: 'github',
      author: asString(asRecord(it.user).login) || author,
      postType: 'issue',
      title: prefix ? `[${asString(it.state) || 'issue'}] ${prefix}: ${rawTitle}` : rawTitle,
      summary: cleanText(stripHtml(asString(it.body))).slice(0, 600) || rawTitle,
      url,
      publishedAt: parseDate(asString(it.updated_at)) ?? parseDate(asString(it.created_at)),
      metrics: { ...(comments !== undefined ? { comments } : {}) }
    })
  }

  return dedupeAndSortNewest(items)
}

async function fetchGitHubAuthorHistory(
  author: string,
  signal?: AbortSignal
): Promise<FetchHistoryOutcome> {
  const token = process.env.GITHUB_TOKEN?.trim()
  const headers: Record<string, string> = {
    accept: 'application/vnd.github+json',
    'user-agent': UA,
    ...(token ? { authorization: `Bearer ${token}` } : {})
  }
  const [reposRes, issuesRes] = await Promise.all([
    fetchJsonDetailed(`https://api.github.com/users/${encodeURIComponent(author)}/repos?sort=pushed&per_page=15`, headers, signal),
    fetchJsonDetailed(
      `https://api.github.com/search/issues?q=${encodeURIComponent(`author:${author}`)}&sort=updated&order=desc&per_page=15`,
      headers,
      signal
    )
  ])
  if (!reposRes.ok && !issuesRes.ok) {
    return failOutcome(
      `GitHub API 拉取失败（repos: ${reposRes.error ?? reposRes.status}; issues: ${issuesRes.error ?? issuesRes.status}）`
    )
  }
  return {
    ok: true,
    authorName: null,
    items: parseGitHubAuthorHistory(reposRes.ok ? reposRes.data : null, issuesRes.ok ? issuesRes.data : null, author)
  }
}

/** 解析 Arctic Shift Reddit 用户历史发帖载荷。 */
export function parseRedditAuthorPostsPayload(payload: unknown, author: string): AuthorHistoryItem[] {
  const items: AuthorHistoryItem[] = []
  for (const raw of asArray(asRecord(payload).data)) {
    const p = asRecord(raw)
    const id = asString(p.id)
    const rawTitle = cleanText(decodeEntities(asString(p.title)))
    const rawSelf = cleanText(stripHtml(decodeEntities(asString(p.selftext))))
    const title = rawTitle && !/^\[(?:deleted|removed)\]$/i.test(rawTitle) ? rawTitle : ''
    const selftext = rawSelf && !/^\[(?:deleted|removed)\]$/i.test(rawSelf) ? rawSelf : ''
    if (!title && !selftext) continue

    const permalink = asString(p.permalink).trim()
    const safePermalink = permalink.startsWith('/') && !permalink.startsWith('//') ? permalink : ''
    const url = safePermalink
      ? `https://www.reddit.com${safePermalink}`
      : id
        ? `https://www.reddit.com/comments/${id}/`
        : ''
    if (!url) continue

    const rawExt = asString(p.url).trim()
    const extUrl = rawExt && isSafePublicHttpUrl(rawExt) ? rawExt : ''
    const images = extUrl && isDirectImageUrl(extUrl) ? [extUrl] : []
    const links: IntelLink[] =
      extUrl && !isRedditHostUrl(extUrl) && images.length === 0
        ? [{ text: title || extUrl, url: extUrl }]
        : []
    const subreddit = asString(p.subreddit)
    const summary = [subreddit ? `r/${subreddit}` : '', selftext].filter(Boolean).join(' · ').slice(0, 600)

    items.push({
      id: id || url,
      platform: 'reddit',
      author: asString(p.author) || author,
      postType: 'post',
      title: title || summary.slice(0, 120),
      summary: summary || title,
      url,
      publishedAt: unixSecondsToIso(p.created_utc),
      metrics: buildMetrics({ points: p.score, comments: p.num_comments }),
      ...(images.length > 0 ? { images } : {}),
      ...(links.length > 0 ? { links } : {})
    })
  }
  return dedupeAndSortNewest(items)
}

async function fetchRedditAuthorHistory(
  author: string,
  signal?: AbortSignal
): Promise<FetchHistoryOutcome> {
  const url = `https://arctic-shift.photon-reddit.com/api/posts/search?author=${encodeURIComponent(author)}&limit=30`
  const res = await fetchJsonDetailed(url, { 'user-agent': UA, accept: 'application/json' }, signal)
  if (!res.ok) {
    return failOutcome(`Arctic Shift Reddit 历史拉取失败（${res.error ?? `HTTP ${res.status}`}）`)
  }
  return { ok: true, authorName: null, items: parseRedditAuthorPostsPayload(res.data, author) }
}

/** 解析 V2EX 用户历史主题载荷。 */
export function parseV2exAuthorTopicsPayload(payload: unknown, author: string): AuthorHistoryItem[] {
  const items: AuthorHistoryItem[] = []
  for (const raw of asArray(payload)) {
    const row = asRecord(raw)
    const id = asString(row.id) || (typeof row.id === 'number' ? String(row.id) : '')
    const title = cleanText(decodeEntities(asString(row.title)))
    const content = cleanText(
      stripHtml(decodeEntities(asString(row.content) || asString(row.content_rendered)))
    )
    if (!title && !content) continue

    const rawUrl = asString(row.url).trim()
    const url = rawUrl && isSafePublicHttpUrl(rawUrl) ? rawUrl : id ? `https://www.v2ex.com/t/${id}` : ''
    if (!url) continue

    const nodeTitle = cleanText(asString(asRecord(row.node).title))
    const summary = [nodeTitle ? `[${nodeTitle}]` : '', content].filter(Boolean).join(' ').slice(0, 600)

    items.push({
      id: id || url,
      platform: 'v2ex',
      author: asString(asRecord(row.member).username) || author,
      postType: 'topic',
      title: title || summary.slice(0, 120),
      summary: summary || title,
      url,
      publishedAt: unixSecondsToIso(row.created),
      metrics: buildMetrics({ comments: row.replies })
    })
  }
  return dedupeAndSortNewest(items)
}

async function fetchV2exAuthorHistory(
  author: string,
  signal?: AbortSignal
): Promise<FetchHistoryOutcome> {
  const url = `https://www.v2ex.com/api/topics/show.json?username=${encodeURIComponent(author)}`
  const res = await fetchJsonDetailed(url, { 'user-agent': UA, accept: 'application/json' }, signal)
  if (!res.ok) return failOutcome(`V2EX 用户主题接口失败（${res.error ?? `HTTP ${res.status}`}）`)
  if (!Array.isArray(res.data)) {
    return failOutcome(`V2EX 返回异常：${asString(asRecord(res.data).message) || '用户不存在或接口受限'}`)
  }
  return { ok: true, authorName: null, items: parseV2exAuthorTopicsPayload(res.data, author) }
}

function tokenizeKeywords(rawQuery: string): string[] {
  const seen = new Set<string>()
  const tokens: string[] = []
  for (const part of rawQuery.trim().split(/[\s,，、;|/]+/)) {
    const clean = part.trim().toLowerCase()
    if (!clean || seen.has(clean)) continue
    seen.add(clean)
    tokens.push(clean)
  }
  return tokens
}

/** 按时间窗与多词关键词过滤作者历史，并按「命中词数优先 + 时间倒序」排序。 */
export function filterAndRankAuthorHistoryItems(
  items: AuthorHistoryItem[],
  params: { q?: string; timeRange?: '7d' | '30d' | '90d' | 'all'; limit?: number; nowMs?: number } = {}
): { totalMatched: number; items: AuthorHistoryItem[] } {
  const timeRange = params.timeRange ?? '90d'
  const limit = Math.min(50, Math.max(1, Math.floor(params.limit ?? 20)))
  const nowMs = params.nowMs ?? Date.now()
  const cutoffMs = timeRange === 'all' ? null : nowMs - TIME_RANGE_MS[timeRange]
  const tokens = params.q?.trim() ? tokenizeKeywords(params.q) : []

  const matched: Array<{ item: AuthorHistoryItem; hitCount: number; ts: number }> = []
  for (const item of items) {
    const ts = publishedAtMs(item.publishedAt)
    if (cutoffMs !== null && ts >= 0 && ts < cutoffMs) continue
    if (tokens.length > 0) {
      const haystack = `${item.title}\n${item.summary}\n${item.quotedText ?? ''}`.toLowerCase()
      const matchedKeywords = tokens.filter((tok) => haystack.includes(tok))
      if (matchedKeywords.length === 0) continue
      matched.push({ item: { ...item, matchedKeywords }, hitCount: matchedKeywords.length, ts })
    } else {
      matched.push({ item, hitCount: 0, ts })
    }
  }

  matched.sort((a, b) => b.hitCount - a.hitCount || b.ts - a.ts)
  return { totalMatched: matched.length, items: matched.slice(0, limit).map((e) => e.item) }
}

async function expandTopItemsComments(
  items: AuthorHistoryItem[],
  expandCount: number,
  signal?: AbortSignal
): Promise<void> {
  const targetCount = Math.min(MAX_EXPAND_COMMENTS, Math.max(0, Math.floor(expandCount)), items.length)
  if (targetCount <= 0 || signal?.aborted) return

  let nextIdx = 0
  const runWorker = async (): Promise<void> => {
    while (nextIdx < targetCount && !signal?.aborted) {
      const item = items[nextIdx++]
      if (!item || !isSafePublicHttpUrl(item.url)) continue
      try {
        const detail = await readSourceUrl(item.url, {
          ...(signal ? { signal } : {}),
          followLinks: false
        })
        if (!detail.ok) continue
        const expandedDetail: AuthorHistoryExpandedDetail = {
          content: detail.content,
          comments: detail.comments,
          ...(detail.collapsedLowSignalCount !== undefined && detail.collapsedLowSignalCount > 0
            ? { collapsedLowSignalCount: detail.collapsedLowSignalCount }
            : {}),
          ...(detail.images && detail.images.length > 0 ? { images: detail.images } : {}),
          ...(detail.links && detail.links.length > 0 ? { links: detail.links } : {})
        }
        item.expandedDetail = expandedDetail
      } catch {
        // 单条评论深读失败不影响其余历史条目返回
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(EXPAND_COMMENTS_CONCURRENCY, targetCount) }, () => runWorker())
  )
}

/** 按需回溯任意作者近期历史动态（X/GitHub/Reddit/V2EX），支持关键词筛选、评论展开与历史溯源预警附带。 */
export async function fetchAuthorHistory(
  input: AuthorHistoryInput,
  options: FetchAuthorHistoryOptions = {}
): Promise<AuthorHistoryResult> {
  const platform: AuthorHistoryPlatform = input.platform ?? 'x'
  const cleanAuthor = cleanAuthorIdentifier(platform, input.author)
  const timeRange = input.timeRange ?? '90d'
  const query = input.q?.trim() || null
  const limit = Math.min(50, Math.max(1, Math.floor(input.limit ?? 20)))

  const emptyResult = (
    error: string,
    extra?: { author?: string; authorName?: string | null; profileUrl?: string; warnings?: IntelTraceEdge[] }
  ): AuthorHistoryResult => ({
    ok: false,
    platform,
    author: extra?.author ?? '',
    authorName: extra?.authorName ?? null,
    profileUrl: extra?.profileUrl ?? '',
    totalScanned: 0,
    totalMatched: 0,
    timeRange,
    query,
    items: [],
    ...(extra?.warnings !== undefined ? { priorTraceWarnings: extra.warnings } : {}),
    error
  })

  if (!cleanAuthor) return emptyResult('作者标识不能为空')

  const profileUrl = buildAuthorProfileUrl(platform, cleanAuthor)
  let priorTraceWarnings: IntelTraceEdge[] | undefined
  if (options.traceStore) {
    try {
      priorTraceWarnings = options.traceStore.getPriorWarningsForUrlOrAuthor(profileUrl, cleanAuthor)
    } catch {
      priorTraceWarnings = []
    }
  }

  const fetched =
    platform === 'x'
      ? await fetchXAuthorHistory(cleanAuthor, input, options)
      : platform === 'github'
        ? await fetchGitHubAuthorHistory(cleanAuthor, options.signal)
        : platform === 'reddit'
          ? await fetchRedditAuthorHistory(cleanAuthor, options.signal)
          : await fetchV2exAuthorHistory(cleanAuthor, options.signal)

  if (!fetched.ok) {
    return emptyResult(fetched.error ?? '作者历史动态拉取失败', {
      author: cleanAuthor,
      authorName: fetched.authorName,
      profileUrl,
      ...(priorTraceWarnings !== undefined ? { warnings: priorTraceWarnings } : {})
    })
  }

  const filtered = filterAndRankAuthorHistoryItems(fetched.items, {
    ...(query ? { q: query } : {}),
    timeRange,
    limit
  })
  const expandTop = Math.min(MAX_EXPAND_COMMENTS, Math.max(0, Math.floor(input.expandTopComments ?? 0)))
  if (expandTop > 0 && filtered.items.length > 0) {
    await expandTopItemsComments(filtered.items, expandTop, options.signal)
  }

  return {
    ok: true,
    platform,
    author: cleanAuthor,
    authorName: fetched.authorName,
    profileUrl,
    totalScanned: fetched.items.length,
    totalMatched: filtered.totalMatched,
    timeRange,
    query,
    items: filtered.items,
    ...(priorTraceWarnings !== undefined ? { priorTraceWarnings } : {})
  }
}
