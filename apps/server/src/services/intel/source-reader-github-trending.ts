import type { IntelLink, ReadSourceResult } from '@goodnews/contracts'
import { proxyFetch } from '../../infra/net/proxy.js'
import { cleanText, decodeEntities, stripHtml } from '../ingest/clean.js'
import { buildTimeout } from '../search/channels.js'

const TRENDING_TIMEOUT_MS = 12_000
const TRENDING_UA = 'GoodNews-Intel/1.0 (+https://github.com)'
const MAX_TRENDING_REPOS = 25

export type GitHubTrendingSince = 'daily' | 'weekly' | 'monthly'

export type GitHubTrendingRepo = {
  rank: number
  fullName: string
  owner: string
  repo: string
  url: string
  description: string
  language: string | null
  stars: number
  forks: number
  periodStars: number
  periodLabel: string
}

const SINCE_LABELS: Record<GitHubTrendingSince, { zh: string; en: string }> = {
  daily: { zh: '日榜', en: 'today' },
  weekly: { zh: '周榜', en: 'this week' },
  monthly: { zh: '月榜', en: 'this month' }
}

const GITHUB_TRENDING_LANG_MAP: Record<string, string> = {
  python: 'python',
  typescript: 'typescript',
  javascript: 'javascript',
  rust: 'rust',
  go: 'go',
  golang: 'go',
  java: 'java',
  cpp: 'c++',
  'c++': 'c++',
  csharp: 'c#',
  swift: 'swift',
  kotlin: 'kotlin',
  php: 'php',
  ruby: 'ruby',
  shell: 'shell',
  vue: 'vue'
}

/** 识别 `github trending / github 热门` 榜单检索意图，返回目标语言与周期（默认日榜）。 */
export function parseGithubTrendingQueryIntent(
  query: string
): { language: string | null; since: GitHubTrendingSince } | null {
  const trimmed = query.trim()
  if (!trimmed || /[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+/.test(trimmed)) return null
  if (!(/github/i.test(trimmed) && /(?:trending|热门|热榜|趋势|飙升)/i.test(trimmed))) {
    return null
  }
  const tokens = trimmed
    .replace(/["'()]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean)

  let language: string | null = null
  let since: GitHubTrendingSince = 'daily'
  for (const token of tokens) {
    const low = token.toLowerCase()
    if (/^(?:github|trending|hot|top|popular|repos?|projects?|today|daily)$/.test(low)) continue
    if (/^(?:weekly|周榜|本周)$/.test(low)) {
      since = 'weekly'
      continue
    }
    if (/^(?:monthly|月榜|本月)$/.test(low)) {
      since = 'monthly'
      continue
    }
    if (/[\u4e00-\u9fff]/.test(token)) {
      if (/(?:周榜|本周)/.test(token)) since = 'weekly'
      else if (/(?:月榜|本月)/.test(token)) since = 'monthly'
      continue
    }
    const mappedLang = GITHUB_TRENDING_LANG_MAP[low]
    if (mappedLang) {
      language = mappedLang
      continue
    }
    return null
  }
  return { language, since }
}

function parseFormattedCount(raw: string | undefined): number {
  if (!raw) return 0
  const digits = raw.replace(/[^\d]/g, '')
  if (!digits) return 0
  const parsed = Number.parseInt(digits, 10)
  return Number.isFinite(parsed) ? parsed : 0
}

/** 构造规范化的 GitHub Trending 页面地址（支持可选编程语言与 daily/weekly/monthly 周期）。 */
export function buildGitHubTrendingUrl(options?: {
  language?: string | null
  since?: GitHubTrendingSince
}): string {
  const lang = options?.language?.trim().toLowerCase() ?? ''
  const since = options?.since ?? 'daily'
  const pathSuffix = lang ? `/${encodeURIComponent(lang)}` : ''
  return `https://github.com/trending${pathSuffix}?since=${since}`
}

/** 解析 github.com/trending HTML，提取全部上榜仓库的排名、语言、总 Star、Fork 与周期新增 Star。 */
export function parseGitHubTrendingHtml(
  html: string,
  since: GitHubTrendingSince = 'daily'
): GitHubTrendingRepo[] {
  if (!html) return []
  const boxRows =
    html.match(/<article\b[^>]*class="[^"]*\bBox-row\b[^"]*"[^>]*>[\s\S]*?<\/article>/gi) ??
    html.match(/<article\b[^>]*>[\s\S]*?<\/article>/gi) ??
    []

  const repos: GitHubTrendingRepo[] = []
  const seen = new Set<string>()
  const defaultPeriodLabel = SINCE_LABELS[since].en

  for (const row of boxRows) {
    const h2Match = row.match(/<h2\b[^>]*>([\s\S]*?)<\/h2>/i)
    const linkMatch = h2Match?.[1]?.match(
      /<a\b[^>]*href="\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)"/i
    )
    const fullName = linkMatch?.[1]?.trim() ?? ''
    if (!fullName) continue
    const lowerKey = fullName.toLowerCase()
    if (seen.has(lowerKey)) continue
    const [owner, repo] = fullName.split('/')
    if (!owner || !repo) continue
    seen.add(lowerKey)

    const descMatch = row.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i)
    const description = descMatch?.[1]
      ? cleanText(decodeEntities(stripHtml(descMatch[1]))).slice(0, 320)
      : ''

    const langMatch = row.match(
      /<span\b[^>]*itemprop="programmingLanguage"[^>]*>([\s\S]*?)<\/span>/i
    )
    const language = langMatch?.[1]
      ? cleanText(decodeEntities(stripHtml(langMatch[1]))) || null
      : null

    const starsMatch = row.match(/<a\b[^>]*href="\/[^"]+\/stargazers"[^>]*>([\s\S]*?)<\/a>/i)
    const stars = parseFormattedCount(starsMatch?.[1] ? stripHtml(starsMatch[1]) : '')

    const forksMatch = row.match(/<a\b[^>]*href="\/[^"]+\/forks"[^>]*>([\s\S]*?)<\/a>/i)
    const forks = parseFormattedCount(forksMatch?.[1] ? stripHtml(forksMatch[1]) : '')

    const rowPlain = cleanText(decodeEntities(stripHtml(row)))
    const periodMatch = rowPlain.match(/([\d,]+)\s+stars?\s+(today|this\s+week|this\s+month)/i)
    const periodStars = parseFormattedCount(periodMatch?.[1])
    const periodLabel = periodMatch?.[2]
      ? periodMatch[2].replace(/\s+/g, ' ').toLowerCase()
      : defaultPeriodLabel

    repos.push({
      rank: repos.length + 1,
      fullName,
      owner,
      repo,
      url: `https://github.com/${fullName}`,
      description,
      language,
      stars,
      forks,
      periodStars,
      periodLabel
    })
    if (repos.length >= MAX_TRENDING_REPOS) break
  }

  return repos
}

/** 拉取实时 GitHub Trending 榜单页（带 1 次短退避重试），返回结构化仓库列表。 */
export async function fetchGitHubTrendingRepos(options?: {
  language?: string | null
  since?: GitHubTrendingSince
  signal?: AbortSignal
}): Promise<{ url: string; repos: GitHubTrendingRepo[]; fetchedAt: string }> {
  const since = options?.since ?? 'daily'
  const url = buildGitHubTrendingUrl({ language: options?.language, since })
  let lastErr: unknown = null

  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (options?.signal?.aborted) {
      throw new Error('GitHub Trending 拉取已取消')
    }
    if (attempt > 0) {
      await new Promise((resolve) => setTimeout(resolve, 450))
    }
    try {
      const res = await proxyFetch(
        url,
        {
          headers: {
            'user-agent': TRENDING_UA,
            accept: 'text/html,application/xhtml+xml'
          },
          signal: buildTimeout(TRENDING_TIMEOUT_MS, options?.signal)
        },
        { mode: 'auto' }
      )
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined)
        const err = new Error(`GitHub Trending HTTP ${res.status}`)
        if (res.status >= 500 && attempt === 0) {
          lastErr = err
          continue
        }
        throw err
      }
      const html = await res.text()
      return {
        url,
        repos: parseGitHubTrendingHtml(html, since),
        fetchedAt: new Date().toISOString()
      }
    } catch (error) {
      lastErr = error
      const msg = error instanceof Error ? error.message : String(error)
      const retryable = /timeout|aborted|ECONNRESET|ETIMEDOUT|fetch failed|socket/i.test(msg)
      if (!retryable || attempt === 1) throw error
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error('GitHub Trending 拉取失败')
}

/** 面向 goodnews_read_source 的 GitHub Trending 专页深读实现：一次性返回完整榜单条目与直链。 */
export async function readGitHubTrendingPage(
  rawUrl: string,
  options?: {
    language?: string | null
    since?: GitHubTrendingSince
    signal?: AbortSignal
  }
): Promise<ReadSourceResult | null> {
  const since = options?.since ?? 'daily'
  const language = options?.language?.trim() || null
  const { url, repos, fetchedAt } = await fetchGitHubTrendingRepos({
    language,
    since,
    signal: options?.signal
  }).catch(() => ({ url: rawUrl, repos: [] as GitHubTrendingRepo[], fetchedAt: new Date().toISOString() }))

  if (repos.length === 0) return null

  const sinceZh = SINCE_LABELS[since].zh
  const langSuffix = language ? ` · ${language}` : ''
  const lines = [
    `GitHub Trending ${sinceZh}${langSuffix}（实时抓取 ${repos.length} 个热门仓库，数据源：${url}）`,
    ''
  ]
  const links: IntelLink[] = []

  for (const item of repos) {
    const langTag = item.language ? `[${item.language}] ` : ''
    const delta = item.periodStars > 0 ? ` (+${item.periodStars.toLocaleString('en-US')} ${item.periodLabel})` : ''
    const total = item.stars > 0 ? `★ ${item.stars.toLocaleString('en-US')}` : ''
    const desc = item.description ? ` — ${item.description}` : ''
    lines.push(`${item.rank}. ${item.fullName} ${langTag}${total}${delta}${desc}`.trim())
    links.push({ text: item.fullName, url: item.url })
  }

  return {
    ok: true,
    kind: 'github',
    platform: 'GitHub',
    source: language ? `GitHub Trending · ${language}` : 'GitHub Trending',
    url,
    author: null,
    title: `GitHub Trending ${sinceZh}${langSuffix}（${repos.length} 个热门仓库）`,
    publishedAt: fetchedAt,
    metrics: {},
    content: lines.join('\n').slice(0, 8000),
    comments: [],
    links,
    fetchStrategy: 'github_trending_html'
  }
}
