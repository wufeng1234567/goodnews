import { asArray, asRecord, asString } from '../../collectors/base.js'
import { proxyFetch } from '../../infra/net/proxy.js'
import { cleanText, decodeEntities, parseDate, stripHtml } from '../ingest/clean.js'
import { parseFeed } from '../ingest/rss.js'
import { parseGitHubTrendingHtml } from '../intel/source-reader-github-trending.js'
import {
  parseTelegramChannelHtml,
  parseV2exTopicsPayload
} from '../search/community-sources.js'
import type { GlobalHotSource, RawGlobalCandidate } from './triage/types.js'

const RSS_USER_AGENT = 'goodnews-rss-reader/1.0'
const FETCH_TIMEOUT_MS = 12_000
const REDDIT_FEED_COOLDOWN_MS = 30 * 60_000

let redditFeedCooldownUntil = 0
let arcticShiftChain: Promise<void> = Promise.resolve()

function withArcticShiftSerial<T>(fn: () => Promise<T>): Promise<T> {
  const run = arcticShiftChain.then(fn, fn)
  arcticShiftChain = run.then(
    () => undefined,
    () => undefined
  )
  return run
}

/**
 * 10 个默认外网热点种子源：
 * - 4 个 X（Twitter）登录态采集源（Explore News/Trending + AI/时政高赞检索）
 * - 6 个实测 <3s、高信噪比、无反爬封锁的免登录黄金源
 */
export const GLOBAL_SEED_SOURCES: GlobalHotSource[] = [
  {
    id: 'src-x-news',
    name: 'X Explore News',
    platform: 'x',
    kind: 'x',
    categoryHint: 'politics',
    url: 'https://x.com/explore/tabs/news',
    enabled: true,
    requiresXAuth: true,
    lastRunAt: null,
    lastStatus: null,
    lastError: null
  },
  {
    id: 'src-x-trending',
    name: 'X Explore Trending',
    platform: 'x',
    kind: 'x',
    categoryHint: 'other',
    url: 'https://x.com/explore/tabs/trending',
    enabled: true,
    requiresXAuth: true,
    lastRunAt: null,
    lastStatus: null,
    lastError: null
  },
  {
    id: 'src-x-ai',
    name: 'X AI 大模型高赞',
    platform: 'x',
    kind: 'x',
    categoryHint: 'ai',
    url: 'https://x.com/search?q=(AI%20OR%20LLM%20OR%20OpenAI%20OR%20Claude%20OR%20Gemini%20OR%20DeepSeek%20OR%20Anthropic)%20min_faves%3A200%20-filter%3Areplies&src=typed_query&f=top',
    enabled: true,
    requiresXAuth: true,
    lastRunAt: null,
    lastStatus: null,
    lastError: null
  },
  {
    id: 'src-x-politics',
    name: 'X 国际时政高赞',
    platform: 'x',
    kind: 'x',
    categoryHint: 'politics',
    url: 'https://x.com/search?q=(politics%20OR%20tariff%20OR%20election%20OR%20sanctions%20OR%20%22White%20House%22%20OR%20geopolitics)%20min_faves%3A300%20-filter%3Areplies&src=typed_query&f=top',
    enabled: true,
    requiresXAuth: true,
    lastRunAt: null,
    lastStatus: null,
    lastError: null
  },
  {
    id: 'src-hf-papers',
    name: 'HuggingFace Daily Papers',
    platform: 'huggingface',
    kind: 'api',
    categoryHint: 'ai',
    url: 'https://huggingface.co/api/daily_papers',
    enabled: true,
    requiresXAuth: false,
    lastRunAt: null,
    lastStatus: null,
    lastError: null
  },
  {
    id: 'src-hn-ai',
    name: 'Hacker News AI',
    platform: 'hackernews',
    kind: 'api',
    categoryHint: 'ai',
    url: 'https://hn.algolia.com/api/v1/search_by_date?query=AI&tags=story&numericFilters=points%3E20&hitsPerPage=30',
    enabled: true,
    requiresXAuth: false,
    lastRunAt: null,
    lastStatus: null,
    lastError: null
  },
  {
    id: 'src-techcrunch-ai',
    name: 'TechCrunch AI',
    platform: 'rss',
    kind: 'rss',
    categoryHint: 'ai',
    url: 'https://techcrunch.com/category/artificial-intelligence/feed/',
    enabled: true,
    requiresXAuth: false,
    lastRunAt: null,
    lastStatus: null,
    lastError: null
  },
  {
    id: 'src-verge-ai',
    name: 'The Verge AI',
    platform: 'rss',
    kind: 'rss',
    categoryHint: 'ai',
    url: 'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml',
    enabled: true,
    requiresXAuth: false,
    lastRunAt: null,
    lastStatus: null,
    lastError: null
  },
  {
    id: 'src-bbc-world',
    name: 'BBC World News',
    platform: 'rss',
    kind: 'rss',
    categoryHint: 'politics',
    url: 'https://feeds.bbci.co.uk/news/world/rss.xml',
    enabled: true,
    requiresXAuth: false,
    lastRunAt: null,
    lastStatus: null,
    lastError: null
  },
  {
    id: 'src-guardian-world',
    name: 'The Guardian World',
    platform: 'rss',
    kind: 'rss',
    categoryHint: 'politics',
    url: 'https://www.theguardian.com/world/rss',
    enabled: true,
    requiresXAuth: false,
    lastRunAt: null,
    lastStatus: null,
    lastError: null
  },
  {
    id: 'src-reddit-localllama',
    name: 'Reddit r/LocalLLaMA',
    platform: 'reddit',
    kind: 'api',
    categoryHint: 'ai',
    url: 'https://www.reddit.com/r/LocalLLaMA/hot.json?limit=20',
    enabled: true,
    requiresXAuth: false,
    lastRunAt: null,
    lastStatus: null,
    lastError: null
  },
  {
    id: 'src-reddit-openai',
    name: 'Reddit r/OpenAI',
    platform: 'reddit',
    kind: 'api',
    categoryHint: 'ai',
    url: 'https://www.reddit.com/r/OpenAI/hot.json?limit=20',
    enabled: true,
    requiresXAuth: false,
    lastRunAt: null,
    lastStatus: null,
    lastError: null
  },
  {
    id: 'src-reddit-claude',
    name: 'Reddit r/ClaudeAI',
    platform: 'reddit',
    kind: 'api',
    categoryHint: 'ai',
    url: 'https://www.reddit.com/r/ClaudeAI/hot.json?limit=20',
    enabled: true,
    requiresXAuth: false,
    lastRunAt: null,
    lastStatus: null,
    lastError: null
  },
  {
    id: 'src-openai-blog',
    name: 'OpenAI News',
    platform: 'rss',
    kind: 'rss',
    categoryHint: 'ai',
    url: 'https://openai.com/news/rss.xml',
    enabled: true,
    requiresXAuth: false,
    lastRunAt: null,
    lastStatus: null,
    lastError: null
  },
  {
    id: 'src-v2ex-hot',
    name: 'V2EX 热门主题',
    platform: 'v2ex',
    kind: 'api',
    categoryHint: 'tech',
    url: 'https://www.v2ex.com/api/topics/hot.json',
    enabled: true,
    requiresXAuth: false,
    lastRunAt: null,
    lastStatus: null,
    lastError: null
  },
  {
    id: 'src-nodeseek-rss',
    name: 'NodeSeek 社区',
    platform: 'nodeseek',
    kind: 'rss',
    categoryHint: 'tech',
    url: 'https://rss.nodeseek.com/',
    enabled: true,
    requiresXAuth: false,
    lastRunAt: null,
    lastStatus: null,
    lastError: null
  },
  {
    id: 'src-tg-durov',
    name: 'Telegram @durov',
    platform: 'telegram',
    kind: 'rss',
    categoryHint: 'tech',
    url: 'https://t.me/s/durov',
    enabled: true,
    requiresXAuth: false,
    lastRunAt: null,
    lastStatus: null,
    lastError: null
  },
  {
    id: 'src-github-trending',
    name: 'GitHub Trending 日榜',
    platform: 'github',
    kind: 'rss',
    categoryHint: 'tech',
    url: 'https://github.com/trending?since=daily',
    enabled: true,
    requiresXAuth: false,
    lastRunAt: null,
    lastStatus: null,
    lastError: null
  }
]

function buildTimeoutSignal(signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

/** 解析 Reddit 子版块热榜 JSON（r/LocalLLaMA、r/OpenAI、r/ClaudeAI）。 */
export function parseRedditListing(
  payload: unknown,
  source: GlobalHotSource
): RawGlobalCandidate[] {
  const children = asArray(asRecord(asRecord(payload).data).children)
  const items: RawGlobalCandidate[] = []

  for (const entry of children) {
    const data = asRecord(asRecord(entry).data)
    if (data.over_18 === true || data.stickied === true || data.promoted === true) continue

    const title = cleanText(decodeEntities(asString(data.title)))
    const permalink = asString(data.permalink)
    const externalUrl = asString(data.url)
    const url = permalink ? `https://www.reddit.com${permalink}` : externalUrl
    if (!title || !url) continue

    const rawSelf = cleanText(stripHtml(decodeEntities(asString(data.selftext))))
    const linkHint =
      externalUrl && !externalUrl.includes('reddit.com/') ? `原文链接：${externalUrl}` : ''
    const summary = (rawSelf || linkHint).slice(0, 600)
    const authorName = asString(data.author)
    const createdUtc = typeof data.created_utc === 'number' ? data.created_utc : undefined
    const publishedAt =
      createdUtc && createdUtc > 0 ? new Date(createdUtc * 1000).toISOString() : null

    const score = typeof data.score === 'number' ? data.score : undefined
    const comments = typeof data.num_comments === 'number' ? data.num_comments : undefined

    items.push({
      sourceId: source.id,
      platform: 'reddit',
      sourceName: source.name,
      categoryHint: source.categoryHint,
      title,
      summary,
      url,
      author: authorName ? `u/${authorName}` : null,
      publishedAt,
      metrics: {
        ...(score !== undefined ? { points: score } : {}),
        ...(comments !== undefined ? { comments } : {})
      }
    })
  }

  return items
}

/** 解析 Arctic Shift `/api/posts/search` JSON（Reddit 403 时的零鉴权实时回退源）。 */
export function parseArcticShiftPosts(
  payload: unknown,
  source: GlobalHotSource
): RawGlobalCandidate[] {
  const rows = asArray(asRecord(payload).data)
  const items: RawGlobalCandidate[] = []

  for (const raw of rows) {
    const data = asRecord(raw)
    if (data.over_18 === true || data.stickied === true || data.promoted === true) continue

    const title = cleanText(decodeEntities(asString(data.title)))
    if (!title || /^\[(?:deleted|removed)\]$/i.test(title)) continue

    const subreddit = asString(data.subreddit)
    const id = asString(data.id)
    const permalink = asString(data.permalink)
    const externalUrl = asString(data.url)
    const url = permalink
      ? `https://www.reddit.com${permalink}`
      : subreddit && id
        ? `https://www.reddit.com/r/${subreddit}/comments/${id}/`
        : externalUrl
    if (!url) continue

    const rawSelf = cleanText(stripHtml(decodeEntities(asString(data.selftext))))
    const cleanSelf = /^\[(?:deleted|removed)\]$/i.test(rawSelf) ? '' : rawSelf
    const linkHint =
      externalUrl && !externalUrl.includes('reddit.com/') ? `原文链接：${externalUrl}` : ''
    const summary = (cleanSelf || linkHint).slice(0, 600)

    const authorName = asString(data.author)
    const author =
      authorName && !/^\[(?:deleted|removed)\]$/i.test(authorName) ? `u/${authorName}` : null
    const createdUtc = typeof data.created_utc === 'number' ? data.created_utc : undefined
    const publishedAt =
      createdUtc && createdUtc > 0 ? new Date(createdUtc * 1000).toISOString() : null

    const score = typeof data.score === 'number' ? data.score : undefined
    const comments = typeof data.num_comments === 'number' ? data.num_comments : undefined

    items.push({
      sourceId: source.id,
      platform: 'reddit',
      sourceName: source.name,
      categoryHint: source.categoryHint,
      title,
      summary,
      url,
      author,
      publishedAt,
      metrics: {
        ...(score !== undefined ? { points: score } : {}),
        ...(comments !== undefined ? { comments } : {})
      }
    })
  }

  return items
}

/** 解析 HuggingFace Daily Papers JSON。 */
export function parseHfDailyPapers(
  payload: unknown,
  source: GlobalHotSource
): RawGlobalCandidate[] {
  const rows = Array.isArray(payload) ? payload : asArray(asRecord(payload).papers)
  const items: RawGlobalCandidate[] = []

  for (const raw of rows) {
    const row = asRecord(raw)
    const paper = row.paper && typeof row.paper === 'object' ? asRecord(row.paper) : row
    const paperId = asString(paper.id) || asString(row.id)
    const title = cleanText(asString(row.title) || asString(paper.title))
    const url = paperId ? `https://huggingface.co/papers/${paperId}` : ''
    if (!title || !url) continue

    const summary = cleanText(
      stripHtml(asString(row.summary) || asString(paper.summary) || asString(paper.ai_summary))
    ).slice(0, 600)

    const authors = asArray(paper.authors)
      .map((entry) => {
        const authorRecord = asRecord(entry)
        return (
          asString(authorRecord.name) ||
          asString(asRecord(authorRecord.user).fullname) ||
          asString(asRecord(authorRecord.user).name)
        )
      })
      .filter(Boolean)

    const author =
      authors.length > 0
        ? `${authors.slice(0, 3).join(', ')}${authors.length > 3 ? ` (+${authors.length - 3})` : ''}`
        : null

    const publishedAt = parseDate(
      asString(row.publishedAt) ||
        asString(paper.publishedAt) ||
        asString(paper.submittedOnDailyAt)
    )

    const upvotes =
      typeof paper.upvotes === 'number'
        ? paper.upvotes
        : typeof row.upvotes === 'number'
          ? row.upvotes
          : undefined
    const comments = typeof row.numComments === 'number' ? row.numComments : undefined

    items.push({
      sourceId: source.id,
      platform: 'huggingface',
      sourceName: source.name,
      categoryHint: source.categoryHint,
      title,
      summary,
      url,
      author,
      publishedAt,
      metrics: {
        ...(upvotes !== undefined ? { upvotes } : {}),
        ...(comments !== undefined ? { comments } : {})
      }
    })
  }

  return items
}

/** 解析 Hacker News Algolia API JSON。 */
export function parseHnAlgolia(
  payload: unknown,
  source: GlobalHotSource
): RawGlobalCandidate[] {
  const hits = asArray(asRecord(payload).hits)
  const items: RawGlobalCandidate[] = []

  for (const raw of hits) {
    const hit = asRecord(raw)
    const objectId = asString(hit.objectID)
    const title = cleanText(decodeEntities(asString(hit.title) || asString(hit.story_title)))
    const url =
      asString(hit.url) ||
      (objectId ? `https://news.ycombinator.com/item?id=${objectId}` : '')
    if (!title || !url) continue

    const summary = cleanText(
      stripHtml(asString(hit.story_text) || asString(hit.comment_text))
    ).slice(0, 600)

    const publishedAt =
      parseDate(asString(hit.created_at)) ??
      (typeof hit.created_at_i === 'number' && Number.isFinite(hit.created_at_i)
        ? new Date(hit.created_at_i * 1000).toISOString()
        : null)

    const author = asString(hit.author) || null
    const points = typeof hit.points === 'number' ? hit.points : undefined
    const comments = typeof hit.num_comments === 'number' ? hit.num_comments : undefined

    items.push({
      sourceId: source.id,
      platform: 'hackernews',
      sourceName: source.name,
      categoryHint: source.categoryHint,
      title,
      summary,
      url,
      author,
      publishedAt,
      metrics: {
        ...(points !== undefined ? { points } : {}),
        ...(comments !== undefined ? { comments } : {})
      }
    })
  }

  return items
}

/**
 * 抓取单个免登录外网公开源。
 * 强制走代理并统一使用规范 RSS 客户端 UA（避免 Guardian 拦截伪装浏览器 UA 返回 403）。
 */
export async function fetchPublicGlobalSource(
  source: GlobalHotSource,
  signal?: AbortSignal
): Promise<RawGlobalCandidate[]> {
  if (source.requiresXAuth || source.kind === 'x') {
    throw new Error(`源 ${source.id} 需要 X 登录态采集，请改用浏览器捕获器`)
  }

  const accept =
    source.kind === 'api'
      ? 'application/json'
      : source.platform === 'telegram' || source.platform === 'github'
        ? 'text/html,application/xhtml+xml'
        : 'application/rss+xml, application/atom+xml, application/xml, text/xml'

  if (source.platform === 'reddit' || source.url.includes('reddit.com/r/')) {
    const subreddit = source.url.match(/reddit\.com\/r\/([A-Za-z0-9_]+)/i)?.[1]?.toLowerCase() ?? null
    if (Date.now() >= redditFeedCooldownUntil) {
      try {
        const redditRes = await proxyFetch(
          source.url,
          {
            headers: {
              'user-agent': 'goodnews-research/1.0 (local collector)',
              accept: 'application/json'
            },
            signal: AbortSignal.any([
              ...(signal ? [signal] : []),
              AbortSignal.timeout(4_000)
            ])
          },
          { mode: 'force' }
        )
        if (redditRes.ok) {
          const json = (await redditRes.json()) as unknown
          return parseRedditListing(json, source)
        }
        if (redditRes.status === 403 || redditRes.status === 429) {
          redditFeedCooldownUntil = Date.now() + REDDIT_FEED_COOLDOWN_MS
        }
        if (!subreddit) {
          throw new Error(`${source.name} 返回 HTTP ${redditRes.status}`)
        }
      } catch (err) {
        if (!subreddit || signal?.aborted) throw err
      }
    } else if (!subreddit) {
      throw new Error(`${source.name} 直连冷却中`)
    }

    return await withArcticShiftSerial(async () => {
      const fallbackUrl = `https://arctic-shift.photon-reddit.com/api/posts/search?subreddit=${encodeURIComponent(subreddit)}&limit=15`
      for (let attempt = 0; attempt < 2; attempt += 1) {
        if (attempt > 0) {
          await new Promise((r) => setTimeout(r, 900))
        }
        const fallbackRes = await proxyFetch(
          fallbackUrl,
          {
            headers: {
              'user-agent': RSS_USER_AGENT,
              accept: 'application/json'
            },
            signal: buildTimeoutSignal(signal)
          },
          { mode: 'auto' }
        )
        if (fallbackRes.ok) {
          return parseArcticShiftPosts(await fallbackRes.json(), source)
        }
        if ((fallbackRes.status !== 422 && fallbackRes.status !== 429) || attempt === 1) {
          throw new Error(`${source.name} 返回 HTTP ${fallbackRes.status}`)
        }
      }
      return []
    })
  }

  const response = await proxyFetch(
    source.url,
    {
      headers: {
        'user-agent': RSS_USER_AGENT,
        accept
      },
      signal: buildTimeoutSignal(signal)
    },
    { mode: 'force' }
  )

  if (!response.ok) {
    throw new Error(`${source.name} 返回 HTTP ${response.status}`)
  }

  if (source.platform === 'huggingface' || source.url.includes('huggingface.co/api/daily_papers')) {
    const json = (await response.json()) as unknown
    return parseHfDailyPapers(json, source)
  }

  if (source.platform === 'hackernews' || source.url.includes('hn.algolia.com')) {
    const json = (await response.json()) as unknown
    return parseHnAlgolia(json, source)
  }

  if (source.platform === 'v2ex' || source.url.includes('v2ex.com/api/topics/')) {
    const json = (await response.json()) as unknown
    return parseV2exTopicsPayload(json).map((entry) => ({
      sourceId: source.id,
      platform: 'v2ex' as const,
      sourceName: entry.sourceName,
      categoryHint: source.categoryHint,
      title: entry.title,
      summary: entry.summary,
      url: entry.url,
      author: entry.author,
      publishedAt: entry.publishedAt,
      metrics: {
        ...(entry.replies !== undefined ? { comments: entry.replies } : {})
      }
    }))
  }

  if (source.platform === 'github' || /github\.com\/trending/i.test(source.url)) {
    const html = await response.text()
    const nowIso = new Date().toISOString()
    return parseGitHubTrendingHtml(html, 'daily').map((repo) => {
      const langPart = repo.language ? ` · ${repo.language}` : ''
      const deltaPart = repo.periodStars > 0 ? ` · 今日 +${repo.periodStars.toLocaleString('en-US')}` : ''
      const starsPart = repo.stars > 0 ? ` · ★ ${repo.stars.toLocaleString('en-US')}` : ''
      const header = `[GitHub Trending #${repo.rank}${langPart}${starsPart}${deltaPart}]`
      return {
        sourceId: source.id,
        platform: 'github' as const,
        sourceName: source.name,
        categoryHint: source.categoryHint,
        title: repo.description ? `${repo.fullName} — ${repo.description.slice(0, 96)}` : `${repo.fullName} (GitHub Trending #${repo.rank})`,
        summary: repo.description ? `${header} ${repo.description}` : header,
        url: repo.url,
        author: repo.owner,
        publishedAt: nowIso,
        metrics: {
          ...(repo.stars > 0 ? { stars: repo.stars } : {}),
          ...(repo.periodStars > 0 ? { todayStars: repo.periodStars } : {})
        }
      }
    })
  }

  if (source.platform === 'telegram' || /^https?:\/\/t\.me\/s\//i.test(source.url)) {
    const html = await response.text()
    const ch = source.url.match(/t\.me\/s\/([^/?#]+)/i)?.[1] ?? source.name
    return parseTelegramChannelHtml(html, ch).map((entry) => ({
      sourceId: source.id,
      platform: 'telegram' as const,
      sourceName: entry.sourceName,
      categoryHint: source.categoryHint,
      title: entry.title,
      summary: entry.summary,
      url: entry.url,
      author: entry.author,
      publishedAt: entry.publishedAt,
      metrics: {
        ...(entry.views !== undefined ? { views: entry.views } : {})
      }
    }))
  }

  const xml = await response.text()
  const feedItems = parseFeed(xml, 40)
  const resolvedPlatform: RawGlobalCandidate['platform'] =
    source.platform === 'nodeseek' || source.url.includes('nodeseek.com') ? 'nodeseek' : 'rss'
  return feedItems.map((item) => ({
    sourceId: source.id,
    platform: resolvedPlatform,
    sourceName: source.name,
    categoryHint: source.categoryHint,
    title: item.title,
    summary: item.content === item.title ? '' : item.content.slice(0, 600),
    url: item.url,
    author: item.author,
    publishedAt: item.publishedAt,
    metrics: {}
  }))
}
