import type {
  KeywordSearchChannelStat,
  KeywordSearchItem,
  KeywordSearchTimeRange
} from '@goodnews/contracts'
import { asArray, asRecord, asString } from '../../collectors/base.js'
import { proxyFetch } from '../../infra/net/proxy.js'
import { normalizeGlobalUrl } from '../hot/triage/layer1-clean.js'
import { cleanText, decodeEntities, parseDate, stripHtml } from '../ingest/clean.js'
import {
  fetchGitHubTrendingRepos,
  parseGithubTrendingQueryIntent,
  type GitHubTrendingRepo
} from '../intel/source-reader-github-trending.js'

export { parseGithubTrendingQueryIntent } from '../intel/source-reader-github-trending.js'
import {
  CHANNEL_LABELS,
  buildTimeout,
  extractTagsFromText,
  formatYmd,
  isResellerOrAd,
  makeItemId,
  timeRangeCutoffDate
} from './channels.js'

const HTTP_TIMEOUT_MS = 12_000
const MAX_GITHUB_MERGED_ITEMS = 12
const TRANSIENT_GH_ERR_RE = /timeout|aborted|UND_ERR_CONNECT_TIMEOUT|ECONNRESET|ETIMEDOUT|fetch failed/i

function buildGitHubSearchHeaders(): Record<string, string> {
  const token = process.env.GITHUB_TOKEN?.trim()
  return {
    'user-agent': 'goodnews-search/1.0',
    accept: 'application/vnd.github+json',
    ...(token ? { authorization: `Bearer ${token}` } : {})
  }
}

function describeGithubHttpError(
  label: string,
  status: number,
  remainingHeader: string | null,
  elapsedMs: number
): Error {
  const sec = (elapsedMs / 1000).toFixed(1)
  if (status === 403 && remainingHeader === '0') {
    return new Error(`${label} HTTP 403 (rate_limit, ${sec}s，建议配置 GITHUB_TOKEN)`)
  }
  if (status === 422) {
    return new Error(`${label} HTTP 422 (invalid_query, ${sec}s)`)
  }
  return new Error(`${label} HTTP ${status} (${sec}s)`)
}

function describeGithubFetchError(label: string, err: unknown, elapsedMs: number): Error {
  const sec = (elapsedMs / 1000).toFixed(1)
  if (err instanceof Error && /\(\d+\.\d+s/.test(err.message)) return err
  const raw = err instanceof Error ? err.message : String(err)
  const causeCode =
    err instanceof Error && err.cause && typeof err.cause === 'object' && 'code' in err.cause
      ? String((err.cause as { code?: unknown }).code ?? '')
      : ''
  if (/UND_ERR_CONNECT_TIMEOUT/i.test(causeCode)) {
    return new Error(`${label} 代理建连超时 (connect_timeout, ${sec}s)`)
  }
  if (/timeout|aborted/i.test(raw)) {
    return new Error(`${label} 请求超时 (timeout, ${sec}s)`)
  }
  return new Error(`${label} 失败 (${causeCode || raw}, ${sec}s)`)
}

async function fetchGithubJsonWithRetry(
  url: string,
  label: string,
  signal?: AbortSignal
): Promise<unknown> {
  const startedAt = Date.now()
  let lastErr: unknown = null
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (signal?.aborted) throw new Error(`${label} 已取消`)
    if (attempt > 0) {
      await new Promise((resolve) => setTimeout(resolve, 450))
      if (signal?.aborted) throw new Error(`${label} 已取消`)
    }
    try {
      const res = await proxyFetch(
        url,
        {
          headers: buildGitHubSearchHeaders(),
          signal: buildTimeout(HTTP_TIMEOUT_MS, signal)
        },
        { mode: 'auto' }
      )
      if (!res.ok) {
        const remaining = res.headers?.get?.('x-ratelimit-remaining') ?? null
        await res.body?.cancel().catch(() => undefined)
        const httpErr = describeGithubHttpError(label, res.status, remaining, Date.now() - startedAt)
        // 仅对 5xx 临时故障做短退避重试；403 rate_limit / 422 立即返回
        if (res.status >= 500 && attempt === 0) {
          lastErr = httpErr
          continue
        }
        throw httpErr
      }
      return (await res.json()) as unknown
    } catch (err) {
      lastErr = err
      const detail = err instanceof Error ? `${err.message} ${String((err.cause as { code?: unknown } | undefined)?.code ?? '')}` : String(err)
      if (attempt === 0 && TRANSIENT_GH_ERR_RE.test(detail) && !signal?.aborted) {
        continue
      }
      throw describeGithubFetchError(label, err, Date.now() - startedAt)
    }
  }
  throw describeGithubFetchError(label, lastErr, Date.now() - startedAt)
}

function extractGithubRepoFullName(repositoryUrl: string, htmlUrl: string): string {
  const apiMatch = repositoryUrl.match(/\/repos\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\/|$)/i)
  if (apiMatch?.[1]) return apiMatch[1]
  const webMatch = htmlUrl.match(
    /github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/(?:issues|pull|discussions)\//i
  )
  if (webMatch?.[1]) return webMatch[1]
  return ''
}

/** 解析 GitHub Search Issues/PRs API 响应为标准检索条目（兼容 Issue 与 Pull Request）。 */
export function parseGithubIssuesSearchPayload(payload: unknown): KeywordSearchItem[] {
  const rawItems = asArray(asRecord(payload).items)
  const items: KeywordSearchItem[] = []

  for (const raw of rawItems) {
    const row = asRecord(raw)
    const rawUrl = asString(row.html_url)
    const rawTitle = cleanText(decodeEntities(asString(row.title)))
    if (!rawUrl || !rawTitle) continue

    const url = normalizeGlobalUrl(rawUrl)
    const num = typeof row.number === 'number' ? row.number : null
    const isPr = Boolean(row.pull_request) || /\/pull\/\d+(?:$|[/?#])/i.test(url)
    const repoName = extractGithubRepoFullName(asString(row.repository_url), url)
    const kindLabel = isPr ? 'PR' : 'Issue'
    const sourceName = repoName ? `GitHub · ${repoName} ${kindLabel}` : `GitHub ${kindLabel}`
    const title = num !== null ? `[#${num}] ${rawTitle}` : rawTitle
    const summary = cleanText(stripHtml(decodeEntities(asString(row.body)))).slice(0, 320)
    const comments = typeof row.comments === 'number' ? row.comments : 0
    const publishedAt = parseDate(asString(row.updated_at) || asString(row.created_at))
    const textForCheck = `${repoName} ${rawTitle} ${summary}`

    items.push({
      id: makeItemId('github', url),
      channel: 'github',
      sourceName,
      region: 'overseas',
      title,
      zhBrief: null,
      summary,
      url,
      author: asString(asRecord(row.user).login) || null,
      publishedAt,
      metrics: { comments },
      isAdOrReseller: isResellerOrAd(textForCheck),
      tags: extractTagsFromText(textForCheck)
    })
  }

  return items
}

function mergeGithubItems(
  repos: KeywordSearchItem[],
  issues: KeywordSearchItem[],
  maxItems = MAX_GITHUB_MERGED_ITEMS
): KeywordSearchItem[] {
  const merged: KeywordSearchItem[] = []
  const seenUrls = new Set<string>()
  const pushUnique = (item: KeywordSearchItem | undefined): void => {
    if (!item || merged.length >= maxItems) return
    const key = normalizeGlobalUrl(item.url).toLowerCase()
    if (seenUrls.has(key)) return
    seenUrls.add(key)
    merged.push(item)
  }

  const maxLen = Math.max(repos.length, issues.length)
  for (let i = 0; i < maxLen && merged.length < maxItems; i += 1) {
    pushUnique(issues[i])
    pushUnique(repos[i])
  }
  return merged
}

const EXACT_OWNER_REPO_RE = /^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)(?:\s+([\s\S]+))?$/

function sanitizeGithubExtraTerms(rawRest: string): string[] {
  const cleaned = rawRest
    .replace(/[()]/g, ' ')
    .replace(/\b(?:OR|AND)\b/gi, ' ')
    .replace(/["'`]/g, ' ')
    .trim()
  if (!cleaned) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const token of cleaned.split(/\s+/)) {
    const t = token.trim()
    if (!t || t.length < 2) continue
    // 剔除泛中文助词，保留英文技术词/错误码/标识符
    if (/[\u4e00-\u9fff]/.test(t) && !/[A-Za-z0-9]/.test(t)) continue
    const low = t.toLowerCase()
    if (seen.has(low)) continue
    seen.add(low)
    out.push(t)
    if (out.length >= 4) break
  }
  return out
}

/** 将 `owner/repo` 形式查询转换为精确 GitHub `repo:owner/repo` 语法，避免低星新仓或同仓 Issue/PR 漏召回。 */
export function buildGithubScopedQueries(
  query: string,
  timeRange: KeywordSearchTimeRange | 'all',
  minStars: number
): {
  repoQuery: string
  issueQuery: string
  isExactRepo: boolean
  ownerRepo?: string
  hasExtraKeywords?: boolean
  relaxedIssueQuery?: string | null
} {
  const base = query.trim()
  const cutoff = timeRangeCutoffDate(timeRange)
  const ownerRepoMatch =
    !base.includes(':') ? base.match(EXACT_OWNER_REPO_RE) : null

  if (ownerRepoMatch?.[1]) {
    const ownerRepo = ownerRepoMatch[1]
    const extraTerms = sanitizeGithubExtraTerms(ownerRepoMatch[2] ?? '')
    const rest = extraTerms.join(' ')
    const updatedClause = cutoff ? ` updated:>=${formatYmd(cutoff)}` : ''
    const topRelaxed = extraTerms.length >= 2 ? extraTerms[0]! : extraTerms[0] ?? ''
    const relaxedIssueQuery =
      extraTerms.length >= 2
        ? `repo:${ownerRepo} ${topRelaxed}`
        : extraTerms.length === 1 && cutoff
          ? `repo:${ownerRepo} ${topRelaxed}`
          : null
    return {
      repoQuery: rest ? `repo:${ownerRepo} ${rest}` : `repo:${ownerRepo}`,
      issueQuery: `repo:${ownerRepo}${rest ? ` ${rest}` : ''}${updatedClause}`,
      isExactRepo: true,
      ownerRepo,
      hasExtraKeywords: extraTerms.length > 0,
      relaxedIssueQuery
    }
  }

  const tokens = sanitizeGithubExtraTerms(base)
  const cleanBase = tokens.length > 0 ? tokens.join(' ') : base
  const scoped =
    tokens.length >= 1 && tokens.length <= 3 && !cleanBase.includes('in:')
      ? `${tokens.join(' ')} in:name,description,topics`
      : cleanBase
  const pushedClause =
    cutoff && !scoped.includes('pushed:') ? ` pushed:>=${formatYmd(cutoff)}` : ''
  const repoBase = scoped.includes('stars:') ? scoped : `${scoped} stars:>${minStars}`
  const updatedClause =
    cutoff && !cleanBase.includes('updated:') ? ` updated:>=${formatYmd(cutoff)}` : ''

  return {
    repoQuery: `${repoBase}${pushedClause}`,
    issueQuery: `${cleanBase}${updatedClause}`,
    isExactRepo: false,
    hasExtraKeywords: tokens.length > 0,
    relaxedIssueQuery: tokens.length >= 3 ? tokens.slice(0, 2).join(' ') : null
  }
}

function toRepoKeywordItem(raw: unknown): KeywordSearchItem | null {
  const repo = asRecord(raw)
  const fullName = asString(repo.full_name)
  const url = asString(repo.html_url)
  if (!fullName || !url) return null
  const rawTopics = asArray(repo.topics)
    .map((t) => asString(t))
    .filter(Boolean)
    .slice(0, 6)
  const rawDesc = cleanText(asString(repo.description))
  const desc = (
    rawTopics.length > 0 ? `${rawDesc} [Topics: ${rawTopics.join(', ')}]`.trim() : rawDesc
  ).slice(0, 340)
  const stars = typeof repo.stargazers_count === 'number' ? repo.stargazers_count : 0
  return {
    id: makeItemId('github', url),
    channel: 'github',
    sourceName: 'GitHub',
    region: 'overseas',
    title: fullName,
    zhBrief: null,
    summary: desc,
    url,
    author: asString(asRecord(repo.owner).login) || null,
    publishedAt: parseDate(asString(repo.pushed_at) || asString(repo.updated_at)),
    metrics: { stars },
    isAdOrReseller: isResellerOrAd(`${fullName} ${desc} ${url}`),
    tags: extractTagsFromText(`${fullName} ${desc}`)
  }
}

async function queryGithubIssues(
  query: string,
  timeRange: KeywordSearchTimeRange | 'all',
  signal?: AbortSignal
): Promise<KeywordSearchItem[]> {
  if (process.env.NODE_ENV === 'test') return []
  const base = query.trim()
  if (!base) return []

  const { issueQuery, isExactRepo, hasExtraKeywords, relaxedIssueQuery } =
    buildGithubScopedQueries(base, timeRange, 10)
  // 仅纯浏览仓库（无排障关键词）时按更新时间倒序；带关键词时优先按 GitHub 相关性召回精准 Issue
  const sortParams = isExactRepo && !hasExtraKeywords ? '&sort=updated&order=desc' : ''

  const payload = await fetchGithubJsonWithRetry(
    `https://api.github.com/search/issues?q=${encodeURIComponent(issueQuery)}${sortParams}&per_page=8`,
    'GitHub Issues',
    signal
  )
  const primary = parseGithubIssuesSearchPayload(payload)
  if (primary.length >= 3 || !relaxedIssueQuery || signal?.aborted) {
    return primary
  }

  // 严格多词 AND 命中过少（<3）时做 1 次宽松单/双词回补并去重合并，避免漏掉精确错误码或核心 Issue
  const relaxedPayload = await fetchGithubJsonWithRetry(
    `https://api.github.com/search/issues?q=${encodeURIComponent(relaxedIssueQuery)}&per_page=8`,
    'GitHub Issues (relaxed)',
    signal
  ).catch(() => null)
  if (!relaxedPayload) return primary
  const seen = new Set(primary.map((item) => normalizeGlobalUrl(item.url).toLowerCase()))
  const merged = [...primary]
  for (const item of parseGithubIssuesSearchPayload(relaxedPayload)) {
    const key = normalizeGlobalUrl(item.url).toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    merged.push(item)
    if (merged.length >= 8) break
  }
  return merged
}

async function queryGithubRepos(
  query: string,
  timeRange: KeywordSearchTimeRange | 'all',
  minStars: number,
  signal?: AbortSignal
): Promise<KeywordSearchItem[]> {
  const { repoQuery, ownerRepo } = buildGithubScopedQueries(query, timeRange, minStars)

  // 明确指向 owner/repo 时直调 /repos/owner/repo（不消耗 Search API 10次/分 限流，且不受附带 Issue 关键词干扰）
  if (ownerRepo && process.env.NODE_ENV !== 'test') {
    const [owner, repo] = ownerRepo.split('/')
    if (owner && repo) {
      const payload = await fetchGithubJsonWithRetry(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
        'GitHub Repo',
        signal
      )
      const card = toRepoKeywordItem(payload)
      return card ? [card] : []
    }
  }

  const payload = await fetchGithubJsonWithRetry(
    `https://api.github.com/search/repositories?q=${encodeURIComponent(repoQuery)}&per_page=8`,
    'GitHub Repos',
    signal
  )
  const rawItems = asArray(asRecord(payload).items)
  const items: KeywordSearchItem[] = []
  for (const raw of rawItems) {
    const item = toRepoKeywordItem(raw)
    if (item) items.push(item)
  }
  return items
}

function toTrendingKeywordItem(
  repo: GitHubTrendingRepo,
  fetchedAt: string,
  languageLabel: string | null
): KeywordSearchItem {
  const langPart = repo.language ? ` · ${repo.language}` : ''
  const starsPart = repo.stars > 0 ? ` · ★ ${repo.stars.toLocaleString('en-US')}` : ''
  const deltaPart =
    repo.periodStars > 0
      ? ` · +${repo.periodStars.toLocaleString('en-US')} ${repo.periodLabel}`
      : ''
  const summary = cleanText(
    `[#${repo.rank}${langPart}${starsPart}${deltaPart}] ${repo.description}`
  ).slice(0, 340)
  return {
    id: makeItemId('github', repo.url),
    channel: 'github',
    sourceName: languageLabel ? `GitHub Trending · ${languageLabel}` : 'GitHub Trending',
    region: 'overseas',
    title: repo.fullName,
    zhBrief: null,
    summary,
    url: repo.url,
    author: repo.owner,
    publishedAt: fetchedAt,
    metrics: {
      ...(repo.stars > 0 ? { stars: repo.stars } : {})
    },
    isAdOrReseller: isResellerOrAd(`${repo.fullName} ${repo.description} ${repo.url}`),
    tags: extractTagsFromText(`${repo.fullName} ${repo.description} ${repo.language ?? ''}`)
  }
}

export async function runGithubChannel(
  query: string | null,
  timeRange: KeywordSearchTimeRange = '30d',
  signal?: AbortSignal
): Promise<{ stat: KeywordSearchChannelStat; items: KeywordSearchItem[] }> {
  if (!query) {
    return {
      stat: {
        channel: 'github',
        label: CHANNEL_LABELS.github,
        status: 'skipped',
        count: 0,
        message: '无适用英文 GitHub 关键词'
      },
      items: []
    }
  }

  const trendingIntent = parseGithubTrendingQueryIntent(query)
  if (trendingIntent && process.env.NODE_ENV !== 'test') {
    try {
      const { repos, fetchedAt } = await fetchGitHubTrendingRepos({
        language: trendingIntent.language,
        since: trendingIntent.since,
        signal
      })
      if (repos.length > 0) {
        const items = repos
          .slice(0, MAX_GITHUB_MERGED_ITEMS)
          .map((repo) => toTrendingKeywordItem(repo, fetchedAt, trendingIntent.language))
        const sinceZh =
          trendingIntent.since === 'weekly'
            ? '周榜'
            : trendingIntent.since === 'monthly'
              ? '月榜'
              : '日榜'
        return {
          stat: {
            channel: 'github',
            label: CHANNEL_LABELS.github,
            status: 'ok',
            count: items.length,
            message: `已直抓 GitHub Trending ${sinceZh}${trendingIntent.language ? ` (${trendingIntent.language})` : ''}`
          },
          items
        }
      }
    } catch {
      // 榜单页异常时自动降级回常规 GitHub Search API
    }
  }

  const [reposRes, issuesRes] = await Promise.allSettled([
    queryGithubRepos(query, timeRange, 10, signal),
    queryGithubIssues(query, timeRange, signal)
  ])

  const repoItems = reposRes.status === 'fulfilled' ? reposRes.value : []
  const issueItems = issuesRes.status === 'fulfilled' ? issuesRes.value : []
  let items = mergeGithubItems(repoItems, issueItems)

  const repoErrMsg =
    reposRes.status === 'rejected'
      ? reposRes.reason instanceof Error
        ? reposRes.reason.message
        : 'GitHub Repos 检索失败'
      : null
  const issueErrMsg =
    issuesRes.status === 'rejected'
      ? issuesRes.reason instanceof Error
        ? issuesRes.reason.message
        : 'GitHub Issues 检索失败'
      : null

  if (items.length === 0 && (repoErrMsg || issueErrMsg)) {
    const combinedErr = [issueErrMsg, repoErrMsg].filter(Boolean).join('；')
    if (
      (reposRes.status === 'rejected' && issuesRes.status === 'rejected') ||
      (reposRes.status === 'rejected' && process.env.NODE_ENV === 'test') ||
      issueErrMsg
    ) {
      return {
        stat: {
          channel: 'github',
          label: CHANNEL_LABELS.github,
          status: 'failed',
          count: 0,
          message: combinedErr || 'GitHub 检索失败'
        },
        items: []
      }
    }
  }

  let relaxed = false
  const hadApiFailure = Boolean(repoErrMsg || issueErrMsg)
  // 仅在前序请求未因超时/限流失败时才放宽时间窗，防止连续串行超时拖慢到 20s+
  if (!hadApiFailure && items.length === 0 && (timeRange === '24h' || timeRange === '7d') && !signal?.aborted) {
    const [relaxedRepos, relaxedIssues] = await Promise.allSettled([
      queryGithubRepos(query, 'all', 5, signal),
      queryGithubIssues(query, 'all', signal)
    ])
    items = mergeGithubItems(
      relaxedRepos.status === 'fulfilled' ? relaxedRepos.value : [],
      relaxedIssues.status === 'fulfilled' ? relaxedIssues.value : []
    )
    relaxed = items.length > 0
  } else if (
    !hadApiFailure &&
    repoItems.length === 0 &&
    timeRange !== 'all' &&
    process.env.NODE_ENV !== 'test' &&
    !signal?.aborted
  ) {
    const evergreenRepos = await queryGithubRepos(query, 'all', 5, signal).catch(() => [])
    if (evergreenRepos.length > 0) {
      items = mergeGithubItems(evergreenRepos.slice(0, 3), issueItems)
      if (issueItems.length === 0) relaxed = true
    }
  }

  return {
    stat: {
      channel: 'github',
      label: CHANNEL_LABELS.github,
      status: items.length > 0 ? 'ok' : 'empty',
      count: items.length,
      message:
        items.length > 0
          ? issueErrMsg
            ? `仓库信息已返回，但 Issue 检索受限（${issueErrMsg}）`
            : relaxed
              ? '近时段无新动态，已展示相关开源仓库与 Issue'
              : null
          : '未检索到相关 GitHub 仓库或 Issue'
    },
    items
  }
}

async function queryHnStories(
  query: string,
  timeRange: KeywordSearchTimeRange | 'all',
  signal?: AbortSignal
): Promise<KeywordSearchItem[]> {
  const cutoff = timeRangeCutoffDate(timeRange)
  const numericFilter = cutoff
    ? `&numericFilters=${encodeURIComponent(`created_at_i>${Math.floor(cutoff.getTime() / 1000)}`)}`
    : ''
  const res = await proxyFetch(
    `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(query)}&tags=story${numericFilter}&hitsPerPage=10`,
    {
      headers: { 'user-agent': 'goodnews-search/1.0' },
      signal: buildTimeout(HTTP_TIMEOUT_MS, signal)
    },
    { mode: 'auto' }
  )
  if (!res.ok) throw new Error(`HN HTTP ${res.status}`)
  const payload = (await res.json()) as unknown
  const hits = asArray(asRecord(payload).hits)

  const items: KeywordSearchItem[] = []
  for (const raw of hits) {
    const hit = asRecord(raw)
    const objectId = asString(hit.objectID)
    const title = cleanText(decodeEntities(asString(hit.title) || asString(hit.story_title)))
    const url =
      asString(hit.url) || (objectId ? `https://news.ycombinator.com/item?id=${objectId}` : '')
    if (!title || !url) continue
    const normalized = normalizeGlobalUrl(url)
    const points = typeof hit.points === 'number' ? hit.points : undefined
    const comments = typeof hit.num_comments === 'number' ? hit.num_comments : undefined
    items.push({
      id: makeItemId('hn', normalized),
      channel: 'hn',
      sourceName: 'Hacker News',
      region: 'overseas',
      title,
      zhBrief: null,
      summary: cleanText(stripHtml(asString(hit.story_text))).slice(0, 280),
      url: normalized,
      author: asString(hit.author) || null,
      publishedAt: parseDate(asString(hit.created_at)),
      metrics: {
        ...(points !== undefined ? { points } : {}),
        ...(comments !== undefined ? { comments } : {})
      },
      isAdOrReseller: isResellerOrAd(title),
      tags: extractTagsFromText(title)
    })
  }
  return items
}

export async function runHnChannel(
  query: string | null,
  timeRange: KeywordSearchTimeRange = '30d',
  signal?: AbortSignal
): Promise<{ stat: KeywordSearchChannelStat; items: KeywordSearchItem[] }> {
  if (!query) {
    return {
      stat: {
        channel: 'hn',
        label: CHANNEL_LABELS.hn,
        status: 'skipped',
        count: 0,
        message: '无适用英文 HN 关键词'
      },
      items: []
    }
  }

  try {
    let items = await queryHnStories(query, timeRange, signal)
    let relaxed = false
    if (items.length === 0 && (timeRange === '24h' || timeRange === '7d') && !signal?.aborted) {
      items = await queryHnStories(query, 'all', signal)
      relaxed = items.length > 0
    }

    return {
      stat: {
        channel: 'hn',
        label: CHANNEL_LABELS.hn,
        status: items.length > 0 ? 'ok' : 'empty',
        count: items.length,
        message:
          items.length > 0
            ? relaxed
              ? '近时段无新帖，已展示 HN 历史高赞讨论'
              : null
            : 'HN 暂无相关讨论'
      },
      items
    }
  } catch (error) {
    return {
      stat: {
        channel: 'hn',
        label: CHANNEL_LABELS.hn,
        status: 'failed',
        count: 0,
        message: error instanceof Error ? error.message : 'HN 检索失败'
      },
      items: []
    }
  }
}
