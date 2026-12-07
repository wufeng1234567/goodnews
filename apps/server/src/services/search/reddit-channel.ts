import type {
  KeywordSearchChannel,
  KeywordSearchChannelStat,
  KeywordSearchIntent,
  KeywordSearchItem,
  KeywordSearchTimeRange
} from '@goodnews/contracts'
import { asArray, asRecord, asString } from '../../collectors/base.js'
import type { Db } from '../../infra/db/connection.js'
import { proxyFetch } from '../../infra/net/proxy.js'
import { htmlEnginesProvider } from '../diagnosis/search-providers/html-engines.js'
import { llmWebSearchProvider } from '../diagnosis/search-providers/llm-web-search.js'
import { normalizeGlobalUrl, sha256Hex } from '../hot/triage/layer1-clean.js'
import { cleanText, decodeEntities, stripHtml } from '../ingest/clean.js'
import { parseFeed } from '../ingest/rss.js'
import type { ResolvedModelConfig } from '../model-config/service.js'
import {
  extractTagsFromText,
  inferExactDateFromTextOrUrl,
  isHardNoise,
  isResellerOrAd,
  parseGoogleNewsRssTitle
} from './channels.js'
import { matchesQueryRelevance, splitSearchKeywords } from './planner.js'

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const REDDIT_DIRECT_TIMEOUT_MS = 4_000
const REDDIT_CIRCUIT_COOLDOWN_MS = 30 * 60_000
const REDDIT_ZERO_KEY_TIMEOUT_MS = 6_000
const REDDIT_ARCTIC_TIMEOUT_MS = 8_500
const REDDIT_LLM_FALLBACK_TIMEOUT_MS = 7_000

let redditDirectCooldownUntil = 0

export function resetRedditCircuitBreakerForTest(): void {
  redditDirectCooldownUntil = 0
}

export function getRedditCooldownUntilForTest(): number {
  return redditDirectCooldownUntil
}

function buildTimeout(ms: number, signal?: AbortSignal): AbortSignal {
  const timer = AbortSignal.timeout(ms)
  return signal ? AbortSignal.any([signal, timer]) : timer
}

function makeItemId(channel: KeywordSearchChannel, url: string): string {
  return `${channel}-${sha256Hex(url).slice(0, 12)}`
}

function redditTimeParam(timeRange: KeywordSearchTimeRange): string {
  if (timeRange === '24h') return 'day'
  if (timeRange === '7d') return 'week'
  if (timeRange === '30d') return 'month'
  if (timeRange === '90d') return 'year'
  return 'all'
}

function extractRedditSubredditFromUrl(rawUrl: string, fallbackText = ''): string | null {
  const m = rawUrl.match(/reddit\.com\/r\/([A-Za-z0-9_]+)/i)
  if (m?.[1]) return `Reddit · r/${m[1]}`
  const textMatch = fallbackText.match(/\br\/([A-Za-z0-9_]{2,30})\b/i)
  return textMatch?.[1] ? `Reddit · r/${textMatch[1]}` : null
}

function compactRedditTerms(cleanQuery: string): string {
  return cleanQuery
    .replace(/["'()]/g, ' ')
    .replace(/\b(?:OR|AND)\b/gi, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 4)
    .join(' ')
}

export type RedditChannelOverrides = {
  enableCircuitBreaker?: boolean
  enableZeroKeyFallback?: boolean
  fetchFn?: typeof proxyFetch
  htmlSearchFn?: typeof htmlEnginesProvider.search
  llmSearchFn?: typeof llmWebSearchProvider.search
  nowMs?: number
  db?: Db
  keywords?: string[]
  intent?: KeywordSearchIntent
}

const REDDIT_LEARN_CUE_RE = /\b(?:learn|resources?|roadmap|books?|guides?|tutorials?|courses?)\b/i

function appendLearnRedditCue(base: string, intent?: KeywordSearchIntent): string {
  if (intent !== 'learn' || !base || REDDIT_LEARN_CUE_RE.test(base)) return base
  return `${base} (learn OR resources OR roadmap OR book OR guide)`
}

/** 结合查询品牌/主题词推断全小写目标 Reddit 子版块（Arctic Shift 严格要求 subreddit 小写）。 */
export function inferRedditSubredditsForQuery(
  query: string,
  intent?: KeywordSearchIntent
): string[] {
  const subs: string[] = []
  const add = (sub: string) => {
    const clean = sub.toLowerCase()
    if (!subs.includes(clean)) subs.push(clean)
  }
  const explicit = query.match(/\br\/([A-Za-z0-9_]{2,30})\b/gi) ?? []
  for (const m of explicit) add(m.slice(2))

  if (/\brust\b|rustlang|cargo/i.test(query)) {
    add('rust')
    if (intent === 'learn') add('learnrust')
  }
  if (/\btypescript\b/i.test(query)) {
    add('typescript')
  }
  if (/\b(?:react|vue|nextjs|next\.js|vite|frontend|webdev|javascript|css|html)\b|前端/i.test(query)) {
    add('webdev')
  }
  if (/\b(?:machine\s*learning|deep\s*learning|pytorch|tensorflow|nlp|transformer|karpathy)\b|机器学习|深度学习/i.test(query)) {
    add('machinelearning')
  }
  if (/\b(?:kubernetes|k8s|helm)\b/i.test(query)) {
    add('kubernetes')
    add('devops')
  }
  if (/\b(?:devops|docker|terraform|linux)\b|运维|云原生/i.test(query)) {
    add('devops')
  }
  if (/\b(?:python|django|fastapi)\b/i.test(query)) {
    if (intent === 'learn') add('learnpython')
    add('python')
  }
  if (/\b(?:golang|go)\b/i.test(query)) {
    add('golang')
  }
  if (/claude|anthropic/i.test(query)) {
    add('claudeai')
    add('anthropic')
  }
  if (/openai|chatgpt|\bgpt\b|codex|sora/i.test(query)) {
    add('chatgpt')
    add('openai')
  }
  if (/gemini|antigravity|反重力|notebooklm|google\s*ai/i.test(query)) {
    add('bard')
    add('googlegeminiai')
  }
  if (/cursor|windsurf|cline|copilot|codeium/i.test(query)) {
    add('cursor')
    add('chatgptcoding')
  }
  if (/deepseek|qwen|llama|ollama|vllm|mistral|gguf|huggingface|rag|本地|开源|大模型/i.test(query)) {
    add('localllama')
  }
  if (intent === 'learn') {
    add('learnprogramming')
    return subs.slice(0, 3)
  }
  if (subs.length === 0) {
    add('localllama')
    add('chatgpt')
  }
  return subs.slice(0, 2)
}

function buildRedditItem(params: {
  url: string
  title: string
  summary: string
  fallbackSourceText?: string
  author?: string | null
  publishedAt?: string | null
  points?: number
  comments?: number
}): KeywordSearchItem {
  const combined = `${params.title} ${params.summary}`.trim()
  return {
    id: makeItemId('reddit', params.url),
    channel: 'reddit',
    sourceName:
      extractRedditSubredditFromUrl(params.url, params.fallbackSourceText ?? combined) ?? 'Reddit',
    region: 'overseas',
    title: params.title,
    zhBrief: null,
    summary: params.summary,
    url: params.url,
    author: params.author ?? null,
    publishedAt: params.publishedAt ?? inferExactDateFromTextOrUrl(combined, params.url),
    metrics: {
      ...(params.points !== undefined ? { points: params.points } : {}),
      ...(params.comments !== undefined ? { comments: params.comments } : {})
    },
    isAdOrReseller: isResellerOrAd(combined),
    tags: extractTagsFromText(combined)
  }
}

/** 解析 Arctic Shift `/api/posts/search` 响应为 Reddit 检索条目。 */
export function parseArcticShiftSearchPosts(payload: unknown): KeywordSearchItem[] {
  const rows = asArray(asRecord(payload).data)
  const items: KeywordSearchItem[] = []
  const seen = new Set<string>()

  for (const raw of rows) {
    const data = asRecord(raw)
    if (data.over_18 === true || data.stickied === true) continue
    const title = cleanText(decodeEntities(asString(data.title)))
    if (!title || /^\[(?:deleted|removed)\]$/i.test(title)) continue

    const subreddit = asString(data.subreddit)
    const id = asString(data.id)
    const permalink = asString(data.permalink)
    const rawUrl = permalink
      ? `https://www.reddit.com${permalink}`
      : subreddit && id
        ? `https://www.reddit.com/r/${subreddit}/comments/${id}/`
        : asString(data.url)
    if (!rawUrl || !/reddit\.com/i.test(rawUrl)) continue

    const url = normalizeGlobalUrl(rawUrl)
    if (seen.has(url)) continue
    seen.add(url)

    const rawSelf = cleanText(decodeEntities(asString(data.selftext)))
    const summary = /^\[(?:deleted|removed)\]$/i.test(rawSelf) ? '' : rawSelf.slice(0, 300)
    if (isHardNoise(`${title} ${summary}`)) continue

    const createdUtc = typeof data.created_utc === 'number' ? data.created_utc : null
    const publishedAt =
      createdUtc && Number.isFinite(createdUtc) && createdUtc > 0
        ? new Date(createdUtc * 1000).toISOString()
        : null
    const rawAuthor = asString(data.author)
    const author = rawAuthor && !/^\[(?:deleted|removed)\]$/i.test(rawAuthor) ? rawAuthor : null

    const item = buildRedditItem({
      url,
      title,
      summary,
      author,
      publishedAt,
      ...(typeof data.score === 'number' ? { points: data.score } : {}),
      ...(typeof data.num_comments === 'number' ? { comments: data.num_comments } : {})
    })
    if (subreddit) item.sourceName = `Reddit · r/${subreddit}`
    items.push(item)
  }

  return items
}

function queryLocalRedditCache(db: Db | undefined, keywords: string[]): KeywordSearchItem[] {
  if (!db || keywords.length === 0) return []
  const out: KeywordSearchItem[] = []
  const seen = new Set<string>()
  try {
    const rows = db
      .prepare(
        `SELECT source_name, title, summary, url, author, published_at, metrics_json
         FROM global_hot_items
         WHERE platform = 'reddit' AND triage_status = 'kept'
         ORDER BY COALESCE(published_at, fetched_at) DESC
         LIMIT 120`
      )
      .all() as Array<{
      source_name: string
      title: string
      summary: string
      url: string
      author: string | null
      published_at: string | null
      metrics_json: string
    }>
    for (const row of rows) {
      const url = normalizeGlobalUrl(row.url)
      if (seen.has(url)) continue
      const combined = `${row.title} ${row.summary} ${row.source_name}`
      if (!matchesQueryRelevance(combined, keywords).relevant) continue
      seen.add(url)
      let points: number | undefined
      let comments: number | undefined
      try {
        const m = JSON.parse(row.metrics_json) as { points?: unknown; comments?: unknown }
        if (typeof m.points === 'number') points = m.points
        if (typeof m.comments === 'number') comments = m.comments
      } catch {
        // ignore invalid json
      }
      const item = buildRedditItem({
        url,
        title: row.title,
        summary: row.summary.slice(0, 300),
        author: row.author,
        publishedAt: row.published_at,
        ...(points !== undefined ? { points } : {}),
        ...(comments !== undefined ? { comments } : {})
      })
      item.sourceName = row.source_name.startsWith('Reddit')
        ? row.source_name
        : `Reddit · ${row.source_name}`
      out.push(item)
      if (out.length >= 6) break
    }
  } catch {
    // ignore missing table
  }
  return out
}

export function parseRedditSearchPayload(payload: unknown): KeywordSearchItem[] {
  const children = asArray(asRecord(asRecord(payload).data).children)
  const items: KeywordSearchItem[] = []
  const seen = new Set<string>()

  for (const raw of children) {
    const data = asRecord(asRecord(raw).data)
    if (data.over_18 === true) continue

    const title = cleanText(decodeEntities(asString(data.title)))
    const permalink = asString(data.permalink)
    const rawUrl = permalink ? `https://www.reddit.com${permalink}` : asString(data.url)
    if (!title || !rawUrl) continue

    const url = normalizeGlobalUrl(rawUrl)
    if (seen.has(url)) continue
    seen.add(url)

    const subreddit = asString(data.subreddit)
    const selftext = cleanText(decodeEntities(asString(data.selftext))).slice(0, 300)
    if (isHardNoise(`${title} ${selftext}`)) continue

    const createdUtc = typeof data.created_utc === 'number' ? data.created_utc : null
    const publishedAt =
      createdUtc && Number.isFinite(createdUtc) ? new Date(createdUtc * 1000).toISOString() : null
    const item = buildRedditItem({
      url,
      title,
      summary: selftext,
      author: asString(data.author) || null,
      publishedAt,
      ...(typeof data.score === 'number' ? { points: data.score } : {}),
      ...(typeof data.num_comments === 'number' ? { comments: data.num_comments } : {})
    })
    if (subreddit) item.sourceName = `Reddit · r/${subreddit}`
    items.push(item)
  }

  return items
}

async function runFastZeroKeyRedditRecall(params: {
  compact: string
  fullQuery: string
  keywords: string[]
  intent?: KeywordSearchIntent
  db?: Db
  signal?: AbortSignal
  resolvedModelConfig?: ResolvedModelConfig | null
  fetchImpl: typeof proxyFetch
  htmlSearchImpl: typeof htmlEnginesProvider.search
}): Promise<KeywordSearchItem[]> {
  const { compact, fullQuery, keywords, intent, db, signal, resolvedModelConfig, fetchImpl, htmlSearchImpl } =
    params
  if (!compact || signal?.aborted) return []
  const zeroKeySignal = buildTimeout(REDDIT_ZERO_KEY_TIMEOUT_MS, signal)
  const arcticSignal = buildTimeout(REDDIT_ARCTIC_TIMEOUT_MS, signal)
  const effectiveKeywords = keywords.length > 0 ? keywords : splitSearchKeywords(fullQuery)
  const webCompact = appendLearnRedditCue(compact, intent)

  const fetchArcticShiftReddit = async (): Promise<KeywordSearchItem[]> => {
    const subs = inferRedditSubredditsForQuery(fullQuery, intent).slice(0, intent === 'learn' ? 2 : 1)
    const out: KeywordSearchItem[] = []
    for (const sub of subs) {
      if (arcticSignal.aborted) break
      const url = `https://arctic-shift.photon-reddit.com/api/posts/search?subreddit=${encodeURIComponent(sub)}&limit=15`
      const res = await fetchImpl(
        url,
        {
          headers: { 'user-agent': 'GoodNews-Intel/1.0', accept: 'application/json' },
          signal: arcticSignal
        },
        { mode: 'auto' }
      ).catch(() => null)
      if (!res || !res.ok) continue
      const parsed = parseArcticShiftSearchPosts(await res.json())
      for (const item of parsed) {
        if (
          effectiveKeywords.length > 0 &&
          !matchesQueryRelevance(`${item.title} ${item.summary} ${item.sourceName}`, effectiveKeywords)
            .relevant
        ) {
          continue
        }
        out.push(item)
      }
    }
    if (intent === 'learn') {
      out.sort((a, b) => {
        const learnA = REDDIT_LEARN_CUE_RE.test(`${a.title} ${a.summary}`) ? 1 : 0
        const learnB = REDDIT_LEARN_CUE_RE.test(`${b.title} ${b.summary}`) ? 1 : 0
        if (learnA !== learnB) return learnB - learnA
        return (b.metrics.points ?? 0) - (a.metrics.points ?? 0)
      })
    }
    return out
  }

  const fetchGnewsReddit = async (): Promise<KeywordSearchItem[]> => {
    const rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(`site:reddit.com ${webCompact}`)}&hl=en-US&gl=US&ceid=US:en`
    const res = await fetchImpl(
      rssUrl,
      {
        headers: { 'user-agent': UA, accept: 'application/rss+xml, application/xml, text/xml' },
        signal: zeroKeySignal
      },
      { mode: 'auto' }
    )
    if (!res.ok) return []
    const entries = parseFeed(await res.text())
    const out: KeywordSearchItem[] = []
    for (const entry of entries.slice(0, 8)) {
      const { title, media } = parseGoogleNewsRssTitle(entry.title)
      const refText = `${entry.title} ${media ?? ''} ${entry.content ?? ''}`
      if (!/reddit\.com/i.test(entry.url) && !/\breddit\b|\br\/[A-Za-z0-9_]+/i.test(refText)) continue
      const url = normalizeGlobalUrl(entry.url)
      const snippet = cleanText(stripHtml(entry.content || '')).slice(0, 280)
      if (!title || isHardNoise(`${title} ${snippet}`)) continue
      out.push(
        buildRedditItem({
          url,
          title,
          summary: snippet,
          fallbackSourceText: refText,
          publishedAt: entry.publishedAt
        })
      )
    }
    return out
  }

  const fetchHnAlgoliaReddit = async (): Promise<KeywordSearchItem[]> => {
    const hnUrl = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(`reddit.com ${compact}`)}&hitsPerPage=8`
    const res = await fetchImpl(
      hnUrl,
      { headers: { 'user-agent': UA, accept: 'application/json' }, signal: zeroKeySignal },
      { mode: 'auto' }
    )
    if (!res.ok) return []
    const hits = asArray(asRecord((await res.json()) as unknown).hits)
    const out: KeywordSearchItem[] = []
    for (const rawHit of hits) {
      const hit = asRecord(rawHit)
      const rawUrl = asString(hit.url)
      if (!rawUrl || !/reddit\.com\/r\//i.test(rawUrl)) continue
      const url = normalizeGlobalUrl(rawUrl)
      const title = cleanText(decodeEntities(asString(hit.title)))
      if (!title || isHardNoise(title)) continue
      const createdAt = asString(hit.created_at)
      out.push(
        buildRedditItem({
          url,
          title,
          summary: '',
          author: asString(hit.author) || null,
          publishedAt:
            createdAt && !Number.isNaN(Date.parse(createdAt))
              ? new Date(createdAt).toISOString()
              : null,
          ...(typeof hit.points === 'number' ? { points: hit.points } : {}),
          ...(typeof hit.num_comments === 'number' ? { comments: hit.num_comments } : {})
        })
      )
    }
    return out
  }

  const fetchHtmlReddit = async (): Promise<KeywordSearchItem[]> => {
    const htmlHits = await htmlSearchImpl(`site:reddit.com ${webCompact}`, {
      limit: 8,
      signal: zeroKeySignal,
      config: resolvedModelConfig ?? null
    })
    const out: KeywordSearchItem[] = []
    for (const hit of htmlHits) {
      const url = normalizeGlobalUrl(hit.url)
      if (!/reddit\.com\/r\//i.test(url)) continue
      const title = cleanText(hit.title)
      const summary = cleanText(hit.snippet).slice(0, 280)
      if (!title || isHardNoise(`${title} ${summary}`)) continue
      out.push(buildRedditItem({ url, title, summary, publishedAt: hit.publishedAt ?? null }))
    }
    return out
  }

  const localCached = queryLocalRedditCache(db, effectiveKeywords)
  const settled = await Promise.allSettled([
    fetchArcticShiftReddit(),
    fetchGnewsReddit(),
    fetchHnAlgoliaReddit(),
    fetchHtmlReddit()
  ])
  const deduped = new Map<string, KeywordSearchItem>()
  for (const item of localCached) {
    if (!deduped.has(item.url)) deduped.set(item.url, item)
  }
  for (const res of settled) {
    if (res.status !== 'fulfilled') continue
    for (const item of res.value) {
      if (!deduped.has(item.url)) deduped.set(item.url, item)
      if (deduped.size >= 12) break
    }
  }
  return [...deduped.values()]
}

function redditStat(
  status: KeywordSearchChannelStat['status'],
  count: number,
  message: string | null
): KeywordSearchChannelStat {
  return { channel: 'reddit', label: 'Reddit', status, count, message }
}

export async function runRedditChannel(
  query: string | null,
  timeRange: KeywordSearchTimeRange = '30d',
  signal?: AbortSignal,
  resolvedModelConfig?: ResolvedModelConfig | null,
  overrides?: RedditChannelOverrides
): Promise<{ stat: KeywordSearchChannelStat; items: KeywordSearchItem[] }> {
  const cleanQuery = (query ?? '').replace(/-filter:\S+/gi, '').trim()
  if (!cleanQuery) {
    return { stat: redditStat('skipped', 0, '无适用 Reddit 检索词'), items: [] }
  }

  const isNonTestEnv = process.env.NODE_ENV !== 'test'
  const useCircuitBreaker = overrides?.enableCircuitBreaker ?? isNonTestEnv
  const useZeroKeyFallback = overrides?.enableZeroKeyFallback ?? isNonTestEnv
  const fetchImpl = overrides?.fetchFn ?? proxyFetch
  const htmlSearchImpl =
    overrides?.htmlSearchFn ?? htmlEnginesProvider.search.bind(htmlEnginesProvider)
  const llmSearchImpl =
    overrides?.llmSearchFn ?? llmWebSearchProvider.search.bind(llmWebSearchProvider)
  const nowMs = overrides?.nowMs ?? Date.now()
  const intent = overrides?.intent

  let directError: string | null = null
  if (useCircuitBreaker && nowMs < redditDirectCooldownUntil) {
    directError = 'Reddit 直连冷却中 (403)'
  } else {
    const t = intent === 'learn' && timeRange === '30d' ? 'year' : redditTimeParam(timeRange)
    const qParam = encodeURIComponent(appendLearnRedditCue(cleanQuery, intent))
    for (const host of ['https://www.reddit.com', 'https://old.reddit.com']) {
      try {
        const res = await fetchImpl(
          `${host}/search.json?q=${qParam}&sort=relevance&t=${t}&limit=10`,
          {
            headers: {
              'user-agent': UA,
              accept: 'application/json,text/html;q=0.8',
              'accept-language': 'en-US,en;q=0.9'
            },
            signal: buildTimeout(REDDIT_DIRECT_TIMEOUT_MS, signal)
          },
          { mode: 'auto' }
        )
        if (!res.ok) {
          if (res.status === 403 || res.status === 429) {
            if (useCircuitBreaker) {
              redditDirectCooldownUntil =
                (overrides?.nowMs ?? Date.now()) + REDDIT_CIRCUIT_COOLDOWN_MS
            }
            directError = `Reddit HTTP ${res.status}`
            break
          }
          throw new Error(`Reddit HTTP ${res.status}`)
        }
        const items = parseRedditSearchPayload(await res.json()).slice(0, 10)
        if (items.length > 0) {
          return { stat: redditStat('ok', items.length, null), items }
        }
        directError = null
        break
      } catch (error) {
        directError = error instanceof Error ? error.message : 'Reddit 接口受限'
      }
    }
  }

  const compact = compactRedditTerms(cleanQuery)
  const merged = new Map<string, KeywordSearchItem>()

  let zeroKeyCompleted = false
  if (useZeroKeyFallback && !signal?.aborted) {
    const zeroKeyItems = await runFastZeroKeyRedditRecall({
      compact,
      fullQuery: cleanQuery,
      keywords: overrides?.keywords ?? [],
      ...(intent ? { intent } : {}),
      ...(overrides?.db ? { db: overrides.db } : {}),
      ...(signal ? { signal } : {}),
      resolvedModelConfig: resolvedModelConfig ?? null,
      fetchImpl,
      htmlSearchImpl
    }).catch(() => [])
    zeroKeyCompleted = !signal?.aborted
    for (const item of zeroKeyItems) merged.set(item.url, item)
    if (merged.size >= 2) {
      const items = [...merged.values()]
      const msg = directError ? '直连受限，已通过公开镜像与索引召回 Reddit' : null
      return { stat: redditStat('ok', items.length, msg), items }
    }
  }

  let fallbackFailed = false
  if (
    merged.size < 2 &&
    Boolean(overrides?.llmSearchFn) &&
    resolvedModelConfig &&
    llmWebSearchProvider.isAvailable(resolvedModelConfig) &&
    !signal?.aborted
  ) {
    try {
      const hits = await llmSearchImpl(`reddit ${compact}`, {
        limit: 8,
        signal: buildTimeout(REDDIT_LLM_FALLBACK_TIMEOUT_MS, signal),
        config: resolvedModelConfig
      })
      for (const hit of hits) {
        const url = normalizeGlobalUrl(hit.url)
        if (!/reddit\.com/i.test(url) || merged.has(url)) continue
        const title = cleanText(hit.title)
        const summary = cleanText(hit.snippet).slice(0, 280)
        if (!title || isHardNoise(`${title} ${summary}`)) continue
        merged.set(url, buildRedditItem({ url, title, summary, publishedAt: hit.publishedAt ?? null }))
      }
    } catch {
      fallbackFailed = true
    }
  }

  if (merged.size > 0) {
    const items = [...merged.values()]
    const msg = directError ? '直连受限，已通过公开镜像与索引召回 Reddit' : null
    return { stat: redditStat('ok', items.length, msg), items }
  }

  const failStatus = directError && !zeroKeyCompleted ? 'failed' : 'empty'
  const failMessage = directError
    ? fallbackFailed
      ? 'Reddit 直连受限 (403)，联网补搜超时'
      : '直连受限，公开子版块与索引暂无匹配讨论'
    : 'Reddit 暂无相关讨论'
  return { stat: redditStat(failStatus, 0, failMessage), items: [] }
}
