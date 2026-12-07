import type { IntelLink, ReadSourceComment, ReadSourceResult } from '@goodnews/contracts'
import { asArray, asRecord, asString } from '../../collectors/base.js'
import { proxyFetch } from '../../infra/net/proxy.js'
import { cleanText, parseDate, stripHtml } from '../ingest/clean.js'
import { buildTimeout } from '../search/channels.js'
import { extractImagesFromMarkup, extractOutboundWebLinks } from './media-extract.js'

const READER_TIMEOUT_MS = 10_000
const MAX_GITHUB_RESPONSE_BYTES = 2 * 1024 * 1024
const UA = 'GoodNews-Intel/1.0 (+https://github.com)'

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

export async function fetchJsonOrNull(
  url: string,
  headers: Record<string, string>,
  signal?: AbortSignal
): Promise<unknown> {
  const res = await proxyFetch(
    url,
    { headers, signal: buildTimeout(READER_TIMEOUT_MS, signal) },
    { mode: 'auto' }
  )
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined)
    return null
  }
  const raw = await readBoundedText(res, MAX_GITHUB_RESPONSE_BYTES)
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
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
      text: (text || '[附图]').slice(0, 420),
      publishedAt: parseDate(asString(c.created_at)) ?? parseDate(asString(c.updated_at)),
      ...(commentUrl ? { url: commentUrl } : {}),
      ...(images.length > 0 ? { images } : {})
    })
    if (comments.length >= limit) break
  }
  return comments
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
): Promise<ReadSourceResult | null> {
  const headers = buildGitHubHeaders()
  const base = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
  const [repoData, releaseData, hotIssuesData, recentIssuesData, rawReadme] = await Promise.all([
    fetchJsonOrNull(base, headers, signal).catch(() => null),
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

  if (!repoData) return null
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
    links
  }
}

export async function readGitHubIssue(
  owner: string,
  repo: string,
  issueNumber: string,
  rawUrl: string,
  signal?: AbortSignal
): Promise<ReadSourceResult | null> {
  const headers = buildGitHubHeaders()
  const base = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/${issueNumber}`
  const [issueData, commentsData] = await Promise.all([
    fetchJsonOrNull(base, headers, signal).catch(() => null),
    fetchJsonOrNull(`${base}/comments?per_page=30`, headers, signal).catch(() => null)
  ])
  if (!issueData) return null

  const issue = asRecord(issueData)
  const title = cleanText(asString(issue.title)) || `${owner}/${repo}#${issueNumber}`
  const rawBody = asString(issue.body)
  const body = cleanText(stripHtml(rawBody)).slice(0, 2600)
  const images = extractImagesFromMarkup(rawBody, { limit: 8 })
  const htmlUrl = asString(issue.html_url) || rawUrl
  const links = extractOutboundWebLinks(rawBody, { limit: 6, excludeUrl: htmlUrl })
  const state = asString(issue.state)
  const commentsCount = typeof issue.comments === 'number' ? issue.comments : undefined
  const comments = parseGitHubIssueComments(commentsData, 30)

  return {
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
    links
  }
}

export async function readGitHubPullRequest(
  owner: string,
  repo: string,
  prNumber: string,
  rawUrl: string,
  signal?: AbortSignal
): Promise<ReadSourceResult | null> {
  const headers = buildGitHubHeaders()
  const repoBase = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
  const [prData, commentsData] = await Promise.all([
    fetchJsonOrNull(`${repoBase}/pulls/${prNumber}`, headers, signal).catch(() => null),
    fetchJsonOrNull(`${repoBase}/issues/${prNumber}/comments?per_page=30`, headers, signal).catch(
      () => null
    )
  ])
  if (!prData) return null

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
  const body = cleanText(stripHtml(rawBody)).slice(0, 2800)
  const images = extractImagesFromMarkup(rawBody, { limit: 8 })
  const htmlUrl = asString(pr.html_url) || rawUrl
  const links = extractOutboundWebLinks(rawBody, { limit: 6, excludeUrl: htmlUrl })
  const contentParts = [metaBits.join(' | '), ...(body ? [body] : [])]
  const comments = parseGitHubIssueComments(commentsData, 30)
  const issueComments = typeof pr.comments === 'number' ? pr.comments : undefined
  const reviewComments = typeof pr.review_comments === 'number' ? pr.review_comments : 0
  const totalComments =
    issueComments !== undefined ? issueComments + reviewComments : comments.length

  return {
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
    links
  }
}
