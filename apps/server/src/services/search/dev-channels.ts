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
  CHANNEL_LABELS,
  buildTimeout,
  extractTagsFromText,
  formatYmd,
  isResellerOrAd,
  makeItemId,
  timeRangeCutoffDate
} from './channels.js'

const HTTP_TIMEOUT_MS = 10_000
const MAX_GITHUB_MERGED_ITEMS = 12

function buildGitHubSearchHeaders(): Record<string, string> {
  const token = process.env.GITHUB_TOKEN?.trim()
  return {
    'user-agent': 'goodnews-search/1.0',
    accept: 'application/vnd.github+json',
    ...(token ? { authorization: `Bearer ${token}` } : {})
  }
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

/** 将 `owner/repo` 形式查询转换为精确 GitHub `repo:owner/repo` 语法，避免低星新仓或同仓 Issue/PR 漏召回。 */
export function buildGithubScopedQueries(
  query: string,
  timeRange: KeywordSearchTimeRange | 'all',
  minStars: number
): { repoQuery: string; issueQuery: string; isExactRepo: boolean } {
  const base = query.trim()
  const cutoff = timeRangeCutoffDate(timeRange)
  const ownerRepoMatch =
    !base.includes(':') ? base.match(EXACT_OWNER_REPO_RE) : null

  if (ownerRepoMatch?.[1]) {
    const ownerRepo = ownerRepoMatch[1]
    const rest = ownerRepoMatch[2]?.trim() ?? ''
    const updatedClause = cutoff ? ` updated:>=${formatYmd(cutoff)}` : ''
    return {
      repoQuery: rest ? `repo:${ownerRepo} ${rest}` : `repo:${ownerRepo}`,
      issueQuery: `repo:${ownerRepo}${rest ? ` ${rest}` : ''}${updatedClause}`,
      isExactRepo: true
    }
  }

  const tokens = base.split(/\s+/).filter(Boolean)
  const scoped =
    tokens.length >= 1 && tokens.length <= 3 && !base.includes('in:')
      ? `${tokens.join(' ')} in:name,description,topics`
      : base
  const pushedClause =
    cutoff && !scoped.includes('pushed:') ? ` pushed:>=${formatYmd(cutoff)}` : ''
  const repoBase = scoped.includes('stars:') ? scoped : `${scoped} stars:>${minStars}`
  const updatedClause =
    cutoff && !base.includes('updated:') ? ` updated:>=${formatYmd(cutoff)}` : ''

  return {
    repoQuery: `${repoBase}${pushedClause}`,
    issueQuery: `${base}${updatedClause}`,
    isExactRepo: false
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

  const { issueQuery, isExactRepo } = buildGithubScopedQueries(base, timeRange, 10)
  const sortParams = isExactRepo ? '&sort=updated&order=desc' : ''

  const res = await proxyFetch(
    `https://api.github.com/search/issues?q=${encodeURIComponent(issueQuery)}${sortParams}&per_page=8`,
    {
      headers: buildGitHubSearchHeaders(),
      signal: buildTimeout(HTTP_TIMEOUT_MS, signal)
    },
    { mode: 'auto' }
  )
  if (!res.ok) throw new Error(`GitHub Issues HTTP ${res.status}`)
  const payload = (await res.json()) as unknown
  return parseGithubIssuesSearchPayload(payload)
}

async function queryGithubRepos(
  query: string,
  timeRange: KeywordSearchTimeRange | 'all',
  minStars: number,
  signal?: AbortSignal
): Promise<KeywordSearchItem[]> {
  const { repoQuery } = buildGithubScopedQueries(query, timeRange, minStars)

  const res = await proxyFetch(
    `https://api.github.com/search/repositories?q=${encodeURIComponent(repoQuery)}&per_page=8`,
    {
      headers: buildGitHubSearchHeaders(),
      signal: buildTimeout(HTTP_TIMEOUT_MS, signal)
    },
    { mode: 'auto' }
  )
  if (!res.ok) throw new Error(`GitHub HTTP ${res.status}`)
  const payload = (await res.json()) as unknown
  const rawItems = asArray(asRecord(payload).items)

  const items: KeywordSearchItem[] = []
  for (const raw of rawItems) {
    const repo = asRecord(raw)
    const fullName = asString(repo.full_name)
    const url = asString(repo.html_url)
    if (!fullName || !url) continue
    const rawTopics = asArray(repo.topics)
      .map((t) => asString(t))
      .filter(Boolean)
      .slice(0, 6)
    const rawDesc = cleanText(asString(repo.description))
    const desc = (
      rawTopics.length > 0 ? `${rawDesc} [Topics: ${rawTopics.join(', ')}]`.trim() : rawDesc
    ).slice(0, 340)
    const stars = typeof repo.stargazers_count === 'number' ? repo.stargazers_count : 0
    items.push({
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
    })
  }
  return items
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

  const [reposRes, issuesRes] = await Promise.allSettled([
    queryGithubRepos(query, timeRange, 10, signal),
    queryGithubIssues(query, timeRange, signal)
  ])

  const repoItems = reposRes.status === 'fulfilled' ? reposRes.value : []
  const issueItems = issuesRes.status === 'fulfilled' ? issuesRes.value : []
  let items = mergeGithubItems(repoItems, issueItems)

  if (items.length === 0 && (reposRes.status === 'rejected' || issuesRes.status === 'rejected')) {
    const err =
      reposRes.status === 'rejected'
        ? reposRes.reason
        : issuesRes.status === 'rejected'
          ? issuesRes.reason
          : null
    if (reposRes.status === 'rejected' && (issuesRes.status === 'rejected' || process.env.NODE_ENV === 'test')) {
      return {
        stat: {
          channel: 'github',
          label: CHANNEL_LABELS.github,
          status: 'failed',
          count: 0,
          message: err instanceof Error ? err.message : 'GitHub 检索失败'
        },
        items: []
      }
    }
  }

  let relaxed = false
  // 24h / 7d 无最近结果时自动放宽时间窗；30d/90d 仅有 Issue 而缺主仓库时也回补同名常青高星仓库
  if (items.length === 0 && (timeRange === '24h' || timeRange === '7d') && !signal?.aborted) {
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
          ? relaxed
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
