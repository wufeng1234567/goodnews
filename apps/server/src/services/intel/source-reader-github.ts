import type { IntelLink, ReadSourceComment, ReadSourceResult } from '@goodnews/contracts'
import { asArray, asRecord, asString } from '../../collectors/base.js'
import { proxyFetch } from '../../infra/net/proxy.js'
import { cleanText, parseDate, stripHtml } from '../ingest/clean.js'
import { buildTimeout } from '../search/channels.js'
import { extractImagesFromMarkup, extractOutboundWebLinks } from './media-extract.js'
import { readGitHubIssueHtmlFallback } from './source-reader-github-html.js'

export { parseGitHubIssueHtmlFallback } from './source-reader-github-html.js'
export {
  buildGitHubTrendingUrl,
  fetchGitHubTrendingRepos,
  parseGitHubTrendingHtml,
  readGitHubTrendingPage,
  type GitHubTrendingRepo,
  type GitHubTrendingSince
} from './source-reader-github-trending.js'

const READER_TIMEOUT_MS = 12_000
const MAX_GITHUB_RESPONSE_BYTES = 2 * 1024 * 1024
const MAX_GITHUB_CONCURRENT_OPS = 2
const GITHUB_RETRY_BACKOFF_MS = 500
const UA = 'GoodNews-Intel/1.0 (+https://github.com)'

let activeGitHubOps = 0
const gitHubWaitQueue: Array<() => void> = []

/** 对 GitHub 域名施加进程级并发上限（最多 2 路并行），防止 6 条 Issue 批量深读瞬间打爆代理建连或限流。 */
async function withGitHubSlot<T>(task: () => Promise<T>): Promise<T> {
  if (activeGitHubOps >= MAX_GITHUB_CONCURRENT_OPS) {
    await new Promise<void>((resolve) => {
      gitHubWaitQueue.push(resolve)
    })
  }
  activeGitHubOps += 1
  try {
    return await task()
  } finally {
    activeGitHubOps = Math.max(0, activeGitHubOps - 1)
    const next = gitHubWaitQueue.shift()
    if (next) next()
  }
}

function buildGitHubHeaders(): Record<string, string> {
  const token = process.env.GITHUB_TOKEN?.trim()
  return {
    accept: 'application/vnd.github+json',
    'user-agent': UA,
    ...(token ? { authorization: `Bearer ${token}` } : {})
  }
}

async function readBoundedText(
  res: { body?: ReadableStream<Uint8Array> | null; text(): Promise<string> },
  maxBytes: number
): Promise<string> {
  if (!res.body || typeof res.body.getReader !== 'function') {
    return (await res.text()).slice(0, maxBytes)
  }
  const reader = res.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: false })
  let total = 0
  let out = ''
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read()
      if (done || !value) break
      const slice =
        total + value.byteLength > maxBytes ? value.subarray(0, maxBytes - total) : value
      out += decoder.decode(slice, { stream: true })
      total += slice.byteLength
    }
    out += decoder.decode()
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
  return out
}

export type GitHubFetchOutcome = {
  data: unknown
  reason: string | null
}

function classifyGitHubFetchFailure(err: unknown): { reason: string; retryable: boolean } {
  const msg = err instanceof Error ? err.message : String(err)
  const causeCode =
    err instanceof Error && err.cause && typeof err.cause === 'object' && 'code' in err.cause
      ? String((err.cause as { code?: unknown }).code ?? '')
      : ''
  if (/UND_ERR_CONNECT_TIMEOUT/i.test(causeCode)) {
    return { reason: 'api_connect_timeout', retryable: true }
  }
  if (/timeout|aborted/i.test(msg)) {
    return { reason: `api_timeout_${Math.round(READER_TIMEOUT_MS / 1000)}s`, retryable: true }
  }
  if (/ECONNRESET|ETIMEDOUT|fetch failed|socket/i.test(`${msg} ${causeCode}`)) {
    return { reason: 'api_network_error', retryable: true }
  }
  return { reason: 'api_request_error', retryable: false }
}

/** 带 1 次瞬时退避重试与结构化失败原因的 GitHub JSON 拉取器（不吞掉 403 rate_limit 与建连超时）。 */
async function fetchGitHubJsonDetailed(
  url: string,
  headers: Record<string, string>,
  signal?: AbortSignal
): Promise<GitHubFetchOutcome> {
  let lastReason = 'api_request_error'
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (signal?.aborted) return { data: null, reason: 'api_aborted' }
    if (attempt > 0) {
      await new Promise((resolve) => setTimeout(resolve, GITHUB_RETRY_BACKOFF_MS))
      if (signal?.aborted) return { data: null, reason: 'api_aborted' }
    }
    try {
      const res = await proxyFetch(
        url,
        { headers, signal: buildTimeout(READER_TIMEOUT_MS, signal) },
        { mode: 'auto' }
      )
      if (!res.ok) {
        const remaining = res.headers?.get?.('x-ratelimit-remaining') ?? null
        await res.body?.cancel().catch(() => undefined)
        if (res.status === 403 && remaining === '0') {
          return { data: null, reason: 'api_403_ratelimit' }
        }
        if (res.status === 404) {
          return { data: null, reason: 'api_404_not_found' }
        }
        lastReason = `api_http_${res.status}`
        if (res.status >= 500 && attempt === 0) continue
        return { data: null, reason: lastReason }
      }
      const raw = await readBoundedText(res, MAX_GITHUB_RESPONSE_BYTES)
      try {
        return { data: JSON.parse(raw), reason: null }
      } catch {
        return { data: null, reason: 'api_invalid_json' }
      }
    } catch (err) {
      const classified = classifyGitHubFetchFailure(err)
      lastReason = classified.reason
      if (classified.retryable && attempt === 0 && !signal?.aborted) continue
      return { data: null, reason: lastReason }
    }
  }
  return { data: null, reason: lastReason }
}

export async function fetchJsonOrNull(
  url: string,
  headers: Record<string, string>,
  signal?: AbortSignal
): Promise<unknown> {
  const res = await fetchGitHubJsonDetailed(url, headers, signal)
  return res.data
}

async function fetchTextOrNull(
  url: string,
  headers: Record<string, string>,
  signal?: AbortSignal
): Promise<string | null> {
  const res = await proxyFetch(
    url,
    { headers, signal: buildTimeout(READER_TIMEOUT_MS, signal) },
    { mode: 'auto' }
  )
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined)
    return null
  }
  return readBoundedText(res, MAX_GITHUB_RESPONSE_BYTES)
}

/** 清理 GitHub README 中的徽章、HTML 居中容器与纯图片标签，提炼高信噪简介与安装摘要。 */
export function extractCompactReadmeExcerpt(rawMarkdown: string, maxChars = 1500): string {
  if (!rawMarkdown.trim()) return ''
  const cleaned = rawMarkdown
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<picture[\s\S]*?<\/picture>/gi, ' ')
    .replace(/<img\b[^>]*>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(?:div|p|section|header|footer|center|span|a|details|summary|table|thead|tbody|tr|td|th|sup|sub|strong|em|b|i)\b[^>]*>/gi, ' ')
    .replace(/\[!\[[^\]]*]\([^)]*\)]\([^)]*\)/g, '')
    .replace(/!\[[^\]]*]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)]\((https?:\/\/[^)\s]+|\.\.?\/[^)\s]+)\)/g, '$1')

  const keptLines: string[] = []
  for (const rawLine of cleaned.split(/\r?\n/)) {
    const line = rawLine.replace(/[ \t]+/g, ' ').trim()
    if (!line || /^[-_*=·|]{2,}$/.test(line)) continue
    keptLines.push(line)
  }

  return keptLines.join('\n').slice(0, maxChars).trim()
}

function parseGitHubIssueComments(commentsData: unknown, limit = 30): ReadSourceComment[] {
  const comments: ReadSourceComment[] = []
  for (const raw of asArray(commentsData)) {
    const c = asRecord(raw)
    const rawBody = asString(c.body)
    const images = extractImagesFromMarkup(rawBody, { limit: 4 })
    const text = cleanText(stripHtml(rawBody))
    if (!text && images.length === 0) continue
    const commentUrl = asString(c.html_url)
    comments.push({
      author: asString(asRecord(c.user).login) || null,
      text: (text || '[附图]').slice(0, 560),
      publishedAt: parseDate(asString(c.created_at)) ?? parseDate(asString(c.updated_at)),
      ...(commentUrl ? { url: commentUrl } : {}),
      ...(images.length > 0 ? { images } : {})
    })
    if (comments.length >= limit) break
  }
  return comments
}

/** 高楼层 Issue/PR（>30 评论）采用「首 15 楼 + 末 15 楼」去重拼接，既保留早期复现上下文又不错过末尾维护者反转结论。 */
export function mergeHeadAndTailComments(
  headComments: ReadSourceComment[],
  tailComments: ReadSourceComment[],
  maxTotal = 30
): ReadSourceComment[] {
  if (tailComments.length === 0) return headComments.slice(0, maxTotal)
  const tailSlice = tailComments.slice(-Math.min(15, Math.floor(maxTotal / 2)))
  const headBudget = Math.max(0, maxTotal - tailSlice.length)
  const headSlice = headComments.slice(0, headBudget)

  const seen = new Set<string>()
  const merged: ReadSourceComment[] = []
  const pushUnique = (c: ReadSourceComment) => {
    const key = c.url || `${c.author ?? ''}:${c.publishedAt ?? ''}:${c.text.slice(0, 60)}`
    if (seen.has(key)) return
    seen.add(key)
    merged.push(c)
  }
  for (const c of headSlice) pushUnique(c)
  for (const c of tailSlice) pushUnique(c)
  return merged.slice(0, maxTotal)
}

async function fetchGitHubHeadTailComments(
  commentsEndpoint: string,
  page1Data: unknown,
  totalComments: number | undefined,
  headers: Record<string, string>,
  signal?: AbortSignal
): Promise<ReadSourceComment[]> {
  const head = parseGitHubIssueComments(page1Data, 30)
  if (!totalComments || totalComments <= 30 || signal?.aborted) {
    return head
  }
  const lastPage = Math.ceil(totalComments / 30)
  if (lastPage <= 1) return head
  const tailRes = await fetchGitHubJsonDetailed(
    `${commentsEndpoint}?per_page=30&page=${lastPage}`,
    headers,
    signal
  )
  let tail = parseGitHubIssueComments(tailRes.data, 30)
  // 若末页仅有极少几条新评论（例如第 3 页只有 2 条），补拉前一页末尾补足 15 条最新上下文
  if (tail.length < 10 && lastPage > 2 && !signal?.aborted) {
    const prevRes = await fetchGitHubJsonDetailed(
      `${commentsEndpoint}?per_page=30&page=${lastPage - 1}`,
      headers,
      signal
    )
    const prev = parseGitHubIssueComments(prevRes.data, 30)
    tail = [...prev, ...tail]
  }
  return mergeHeadAndTailComments(head, tail, 30)
}

function collectRepoIssueSummaries(
  rawList: unknown,
  seenNumbers: Set<number>,
  mode: 'hot' | 'recent',
  limit = 5
): ReadSourceComment[] {
  const items: ReadSourceComment[] = []
  for (const rawIssue of asArray(rawList)) {
    const issue = asRecord(rawIssue)
    const isPr = Boolean(issue.pull_request)
    if (mode === 'hot' && isPr) continue
    const num = typeof issue.number === 'number' ? issue.number : null
    if (num !== null && seenNumbers.has(num)) continue
    const title = cleanText(asString(issue.title))
    if (!title) continue
    if (num !== null) seenNumbers.add(num)

    const commentCount = typeof issue.comments === 'number' ? issue.comments : 0
    const body = cleanText(stripHtml(asString(issue.body))).slice(0, 220)
    const issueUrl = asString(issue.html_url)
    const badge =
      mode === 'hot'
        ? `[热门 Issue${num ? ` #${num}` : ''}]`
        : `[最新 ${isPr ? 'PR' : 'Issue'}${num ? ` #${num}` : ''}]`

    items.push({
      author: asString(asRecord(issue.user).login) || null,
      text: `${badge} (${commentCount}评论) ${title}${body ? ` — ${body}` : ''}`,
      publishedAt:
        mode === 'hot'
          ? (parseDate(asString(issue.updated_at)) ?? parseDate(asString(issue.created_at)))
          : (parseDate(asString(issue.created_at)) ?? parseDate(asString(issue.updated_at))),
      score: commentCount,
      tag: mode === 'hot' ? 'hot_issue' : 'recent_issue',
      ...(issueUrl ? { url: issueUrl } : {})
    })
    if (items.length >= limit) break
  }
  return items
}

export async function readGitHubRepo(
  owner: string,
  repo: string,
  rawUrl: string,
  signal?: AbortSignal
): Promise<{ result: ReadSourceResult | null; fallbackReason?: string }> {
  return withGitHubSlot(async () => {
    const headers = buildGitHubHeaders()
    const base = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
    const [repoOutcome, releaseData, hotIssuesData, recentIssuesData, rawReadme] = await Promise.all([
      fetchGitHubJsonDetailed(base, headers, signal),
      fetchJsonOrNull(`${base}/releases/latest`, headers, signal).catch(() => null),
      fetchJsonOrNull(`${base}/issues?state=open&sort=comments&per_page=15`, headers, signal).catch(
        () => null
      ),
      fetchJsonOrNull(
        `${base}/issues?state=open&sort=created&direction=desc&per_page=6`,
        headers,
        signal
      ).catch(() => null),
      fetchTextOrNull(
        `${base}/readme`,
        { ...headers, accept: 'application/vnd.github.raw+json' },
        signal
      ).catch(() => null)
    ])

    const repoData = repoOutcome.data
    if (!repoData) {
      return {
        result: null,
        ...(repoOutcome.reason ? { fallbackReason: repoOutcome.reason } : {})
      }
    }
    const r = asRecord(repoData)
    const fullName = asString(r.full_name) || `${owner}/${repo}`
    const description = cleanText(asString(r.description))
    const stars = typeof r.stargazers_count === 'number' ? r.stargazers_count : undefined
    const forks = typeof r.forks_count === 'number' ? r.forks_count : undefined
    const openIssues = typeof r.open_issues_count === 'number' ? r.open_issues_count : undefined
    const pushedAt = parseDate(asString(r.pushed_at))
    const updatedAt = parseDate(asString(r.updated_at))
    const language = asString(r.language)
    const archived = Boolean(r.archived)
    const homepage = asString(r.homepage)
    const topics = asArray(r.topics)
      .map((t) => asString(t))
      .filter(Boolean)
      .slice(0, 8)
    const license = asString(asRecord(r.license).spdx_id)

    const rel = releaseData ? asRecord(releaseData) : null
    const releaseTag = rel ? asString(rel.tag_name) : ''
    const releaseName = rel ? cleanText(asString(rel.name)) : ''
    const releasePublishedAt = rel ? parseDate(asString(rel.published_at)) : null
    const releaseBody = rel ? cleanText(stripHtml(asString(rel.body))).slice(0, 900) : ''
    const releaseUrl = rel ? asString(rel.html_url) : ''

    const lines: string[] = [`${fullName}${archived ? ' [ARCHIVED]' : ''}`]
    if (description) lines.push(`简介：${description}`)
    const metaBits: string[] = []
    if (stars !== undefined) metaBits.push(`★ ${stars}`)
    if (forks !== undefined) metaBits.push(`Forks ${forks}`)
    if (openIssues !== undefined) metaBits.push(`Open Issues ${openIssues}`)
    if (language) metaBits.push(`语言 ${language}`)
    if (license && license !== 'NOASSERTION') metaBits.push(`协议 ${license}`)
    if (metaBits.length > 0) lines.push(metaBits.join(' | '))
    if (topics.length > 0) lines.push(`标签：${topics.join(', ')}`)
    if (pushedAt) lines.push(`最近提交（pushed_at）：${pushedAt}`)
    if (releaseTag) {
      lines.push(
        `最新版本：${releaseTag}${releaseName && releaseName !== releaseTag ? ` (${releaseName})` : ''}${releasePublishedAt ? ` @ ${releasePublishedAt}` : ''}`
      )
      if (releaseBody) lines.push(`发布说明：${releaseBody}`)
    }
    const readmeExcerpt = rawReadme ? extractCompactReadmeExcerpt(rawReadme, 1500) : ''
    if (readmeExcerpt) {
      lines.push(`README 摘要：\n${readmeExcerpt}`)
    }

    const seenNumbers = new Set<number>()
    const comments = [
      ...collectRepoIssueSummaries(hotIssuesData, seenNumbers, 'hot', 5),
      ...collectRepoIssueSummaries(recentIssuesData, seenNumbers, 'recent', 5)
    ]

    const links: IntelLink[] = []
    if (homepage && /^https?:\/\//i.test(homepage)) links.push({ text: '项目主页', url: homepage })
    if (releaseUrl) links.push({ text: `最新 Release ${releaseTag}`, url: releaseUrl })

    return {
      result: {
        ok: true,
        kind: 'github',
        platform: 'GitHub',
        source: `GitHub · ${fullName}`,
        url: asString(r.html_url) || rawUrl,
        author: asString(asRecord(r.owner).login) || owner,
        title: description ? `${fullName} — ${description.slice(0, 90)}` : fullName,
        publishedAt: pushedAt ?? releasePublishedAt ?? updatedAt,
        metrics: {
          ...(stars !== undefined ? { stars } : {}),
          ...(forks !== undefined ? { forks } : {}),
          ...(openIssues !== undefined ? { openIssues } : {})
        },
        content: lines.join('\n'),
        comments,
        links,
        fetchStrategy: 'github_api'
      }
    }
  })
}

export async function readGitHubIssue(
  owner: string,
  repo: string,
  issueNumber: string,
  rawUrl: string,
  signal?: AbortSignal
): Promise<{ result: ReadSourceResult | null; fallbackReason?: string }> {
  return withGitHubSlot(async () => {
    const headers = buildGitHubHeaders()
    const base = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/${issueNumber}`
    const [issueOutcome, commentsOutcome] = await Promise.all([
      fetchGitHubJsonDetailed(base, headers, signal),
      fetchGitHubJsonDetailed(`${base}/comments?per_page=30`, headers, signal)
    ])

    const issueData = issueOutcome.data
    if (!issueData) {
      const reason = issueOutcome.reason ?? 'api_unavailable'
      const htmlFallback = await readGitHubIssueHtmlFallback({
        owner,
        repo,
        issueNumber,
        url: rawUrl,
        fallbackReason: reason,
        ...(signal ? { signal } : {})
      })
      return { result: htmlFallback, fallbackReason: reason }
    }

    const issue = asRecord(issueData)
    const title = cleanText(asString(issue.title)) || `${owner}/${repo}#${issueNumber}`
    const rawBody = asString(issue.body)
    const body = cleanText(stripHtml(rawBody)).slice(0, 3200)
    const images = extractImagesFromMarkup(rawBody, { limit: 8 })
    const htmlUrl = asString(issue.html_url) || rawUrl
    const links = extractOutboundWebLinks(rawBody, { limit: 6, excludeUrl: htmlUrl })
    const state = asString(issue.state)
    const commentsCount = typeof issue.comments === 'number' ? issue.comments : undefined
    const comments = await fetchGitHubHeadTailComments(
      `${base}/comments`,
      commentsOutcome.data,
      commentsCount,
      headers,
      signal
    )

    return {
      result: {
        ok: true,
        kind: 'github',
        platform: 'GitHub',
        source: `GitHub · ${owner}/${repo} #${issueNumber}`,
        url: htmlUrl,
        author: asString(asRecord(issue.user).login) || null,
        title: `[${state || 'issue'}] ${title}`,
        publishedAt: parseDate(asString(issue.updated_at)) ?? parseDate(asString(issue.created_at)),
        metrics: {
          ...(commentsCount !== undefined ? { comments: commentsCount } : {})
        },
        content: body || title,
        ...(images.length > 0 ? { images } : {}),
        comments,
        links,
        fetchStrategy: 'github_api'
      }
    }
  })
}

export async function readGitHubPullRequest(
  owner: string,
  repo: string,
  prNumber: string,
  rawUrl: string,
  signal?: AbortSignal
): Promise<{ result: ReadSourceResult | null; fallbackReason?: string }> {
  return withGitHubSlot(async () => {
    const headers = buildGitHubHeaders()
    const repoBase = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
    const [prOutcome, commentsOutcome] = await Promise.all([
      fetchGitHubJsonDetailed(`${repoBase}/pulls/${prNumber}`, headers, signal),
      fetchGitHubJsonDetailed(`${repoBase}/issues/${prNumber}/comments?per_page=30`, headers, signal)
    ])

    const prData = prOutcome.data
    if (!prData) {
      const reason = prOutcome.reason ?? 'api_unavailable'
      const htmlFallback = await readGitHubIssueHtmlFallback({
        owner,
        repo,
        issueNumber: prNumber,
        isPr: true,
        url: rawUrl,
        fallbackReason: reason,
        ...(signal ? { signal } : {})
      })
      return { result: htmlFallback, fallbackReason: reason }
    }

    const pr = asRecord(prData)
    const title = cleanText(asString(pr.title)) || `${owner}/${repo}#${prNumber}`
    const state = asString(pr.state)
    const mergedAt = parseDate(asString(pr.merged_at))
    const merged = Boolean(pr.merged) || Boolean(mergedAt)
    const draft = Boolean(pr.draft)
    const statusLabel = merged ? 'merged' : draft ? `${state || 'open'}, draft` : state || 'pr'

    const headRef = asString(asRecord(pr.head).ref)
    const baseRef = asString(asRecord(pr.base).ref)
    const metaBits: string[] = [`状态：${merged ? '已合并 (merged)' : state || 'open'}`]
    if (mergedAt) metaBits.push(`合并时间：${mergedAt}`)
    if (headRef && baseRef) metaBits.push(`分支：${headRef} -> ${baseRef}`)
    if (typeof pr.changed_files === 'number') {
      const additions = typeof pr.additions === 'number' ? pr.additions : 0
      const deletions = typeof pr.deletions === 'number' ? pr.deletions : 0
      metaBits.push(`变更：${pr.changed_files} files (+${additions} / -${deletions})`)
    }

    const rawBody = asString(pr.body)
    const body = cleanText(stripHtml(rawBody)).slice(0, 3200)
    const images = extractImagesFromMarkup(rawBody, { limit: 8 })
    const htmlUrl = asString(pr.html_url) || rawUrl
    const links = extractOutboundWebLinks(rawBody, { limit: 6, excludeUrl: htmlUrl })
    const contentParts = [metaBits.join(' | '), ...(body ? [body] : [])]
    const issueComments = typeof pr.comments === 'number' ? pr.comments : undefined
    const comments = await fetchGitHubHeadTailComments(
      `${repoBase}/issues/${prNumber}/comments`,
      commentsOutcome.data,
      issueComments,
      headers,
      signal
    )
    const reviewComments = typeof pr.review_comments === 'number' ? pr.review_comments : 0
    const totalComments =
      issueComments !== undefined ? issueComments + reviewComments : comments.length

    return {
      result: {
        ok: true,
        kind: 'github',
        platform: 'GitHub',
        source: `GitHub · ${owner}/${repo} PR #${prNumber}`,
        url: htmlUrl,
        author: asString(asRecord(pr.user).login) || null,
        title: `[${statusLabel}] ${title}`,
        publishedAt: parseDate(asString(pr.updated_at)) ?? parseDate(asString(pr.created_at)),
        metrics: { comments: totalComments },
        content: contentParts.join('\n\n') || title,
        ...(images.length > 0 ? { images } : {}),
        comments,
        links,
        fetchStrategy: 'github_api'
      }
    }
  })
}
