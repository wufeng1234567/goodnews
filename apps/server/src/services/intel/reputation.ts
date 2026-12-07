import type {
  QuerySourceReputationInput,
  SourceReputationEntry,
  SourceReputationListResult,
  SourceReputationTier
} from '@goodnews/contracts'
import type { Db } from '../../infra/db/connection.js'
import { inferAuthorFromUrl } from './author-history.js'
import { isOfficialHelpOrDocsUrl } from './trace-engine.js'

export type ReputationLookupFn = (target: {
  author?: string | null
  url?: string | null
}) => SourceReputationEntry | null

type TraceEdgeAggregateRow = {
  root_url: string
  child_url: string
  stance: string
  author: string | null
  child_title: string | null
  note: string | null
  updated_at: string
  created_at: string
}

type ReputationAccumulator = {
  key: string
  kind: 'author' | 'domain'
  label: string
  contradictsCount: number
  supportsCount: number
  contextCount: number
  totalEdges: number
  lastSeenAt: string | null
  latestWarning: string | null
  latestWarningAt: string | null
}

type ReputationLedger = {
  entries: SourceReputationEntry[]
  authorMap: Map<string, SourceReputationEntry>
  domainMap: Map<string, SourceReputationEntry>
}

const MAX_WARNING_LENGTH = 160
const DEFAULT_LIMIT = 50

const EXCLUDED_PLATFORM_ROOT_DOMAINS: readonly string[] = [
  'x.com',
  'twitter.com',
  't.co',
  'fxtwitter.com',
  'vxtwitter.com',
  'reddit.com',
  'redd.it',
  'github.com',
  'githubusercontent.com',
  'gitlab.com',
  'bitbucket.org',
  'ycombinator.com',
  'v2ex.com',
  't.me',
  'telegram.me',
  'telegram.org',
  'linux.do',
  'nodeseek.com',
  'youtube.com',
  'youtu.be',
  'bilibili.com',
  'b23.tv',
  'tiktok.com',
  'douyin.com',
  'zhihu.com',
  'weibo.com',
  'weibo.cn',
  'xiaohongshu.com',
  'xhslink.com',
  'douban.com',
  'juejin.cn',
  'mp.weixin.qq.com',
  'medium.com',
  'dev.to',
  'discord.com',
  'discord.gg',
  'threads.net',
  'bsky.app',
  'facebook.com',
  'instagram.com',
  'linkedin.com',
  'google.com',
  'apple.com',
  'microsoft.com',
  'wikipedia.org',
  'archive.org',
  'archive.ph',
  'archive.is',
  'bit.ly',
  'tinyurl.com'
]

const TIER_RANK: Record<SourceReputationTier, number> = {
  caution: 0,
  trusted: 1,
  neutral: 2
}

const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/

function cleanAuthorDisplay(raw: string | null | undefined): string {
  if (!raw) return ''
  const cleaned = raw.trim().replace(/^\/?u\//i, '').replace(/^@+/, '').trim()
  if (!cleaned || /^\[(?:deleted|removed)\]$/i.test(cleaned)) return ''
  return cleaned.slice(0, 120)
}

function normalizeAuthorKey(raw: string | null | undefined): string {
  return cleanAuthorDisplay(raw).toLowerCase()
}

function hasUppercase(text: string): boolean {
  return text !== text.toLowerCase()
}

function isExcludedPlatformHost(host: string): boolean {
  if (!host || !host.includes('.') || host === 'localhost' || IPV4_RE.test(host) || host.includes(':')) {
    return true
  }
  return EXCLUDED_PLATFORM_ROOT_DOMAINS.some(
    (root) => host === root || host.endsWith(`.${root}`)
  )
}

/** 从 URL 提取可独立归因的非平台域名（去 `www.`），严格排除通用社媒/代码托管/官方帮助域名。 */
export function extractTrackableDomain(rawUrl: string | null | undefined): string | null {
  const trimmed = rawUrl?.trim()
  if (!trimmed) return null
  if (isOfficialHelpOrDocsUrl(trimmed)) return null
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
    if (isExcludedPlatformHost(host)) return null
    return host
  } catch {
    return null
  }
}

function normalizeDomainFilter(raw: string | null | undefined): string {
  const trimmed = raw?.trim()
  if (!trimmed) return ''
  try {
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
    return new URL(withScheme).hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return trimmed.toLowerCase().replace(/^www\./, '').replace(/\/.*$/, '')
  }
}

function truncateWarning(raw: string | null | undefined): string | null {
  if (!raw) return null
  const normalized = raw.replace(/\s+/g, ' ').trim()
  if (!normalized) return null
  return normalized.length > MAX_WARNING_LENGTH
    ? `${normalized.slice(0, MAX_WARNING_LENGTH - 1)}…`
    : normalized
}

function accumulateEdge(
  acc: ReputationAccumulator,
  row: TraceEdgeAggregateRow,
  displayLabel?: string
): void {
  if (displayLabel && (!acc.label || (!hasUppercase(acc.label) && hasUppercase(displayLabel)))) {
    acc.label = displayLabel
  }

  acc.totalEdges += 1
  if (row.stance === 'contradicts') acc.contradictsCount += 1
  else if (row.stance === 'supports') acc.supportsCount += 1
  else if (row.stance === 'context') acc.contextCount += 1

  const ts = row.updated_at || row.created_at || null
  if (ts && (!acc.lastSeenAt || ts > acc.lastSeenAt)) {
    acc.lastSeenAt = ts
  }

  if (row.stance === 'contradicts') {
    const warning = truncateWarning(row.note || row.child_title)
    if (
      warning &&
      (!acc.latestWarning || (ts && (!acc.latestWarningAt || ts > acc.latestWarningAt)))
    ) {
      acc.latestWarning = warning
      acc.latestWarningAt = ts
    }
  }
}

function finalizeEntry(acc: ReputationAccumulator): SourceReputationEntry {
  const rawScore = acc.supportsCount * 12 + acc.contextCount * 1 - acc.contradictsCount * 22
  const score = Math.max(-100, Math.min(100, rawScore))
  const tier: SourceReputationTier =
    acc.contradictsCount >= 2 || (acc.contradictsCount >= 1 && score <= -18)
      ? 'caution'
      : acc.supportsCount >= 2 && acc.contradictsCount === 0 && score >= 20
        ? 'trusted'
        : 'neutral'

  return {
    key: acc.key,
    kind: acc.kind,
    label: acc.label,
    score,
    tier,
    contradictsCount: acc.contradictsCount,
    supportsCount: acc.supportsCount,
    contextCount: acc.contextCount,
    totalEdges: acc.totalEdges,
    lastSeenAt: acc.lastSeenAt,
    latestWarning: acc.latestWarning
  }
}

function compareReputationEntries(a: SourceReputationEntry, b: SourceReputationEntry): number {
  const tierDiff = TIER_RANK[a.tier] - TIER_RANK[b.tier]
  if (tierDiff !== 0) return tierDiff
  if (a.tier === 'caution') {
    const cDiff = b.contradictsCount - a.contradictsCount
    if (cDiff !== 0) return cDiff
    const sDiff = a.score - b.score
    if (sDiff !== 0) return sDiff
    const eDiff = b.totalEdges - a.totalEdges
    if (eDiff !== 0) return eDiff
  } else if (a.tier === 'trusted') {
    const sDiff = b.score - a.score
    if (sDiff !== 0) return sDiff
    const supDiff = b.supportsCount - a.supportsCount
    if (supDiff !== 0) return supDiff
    const eDiff = b.totalEdges - a.totalEdges
    if (eDiff !== 0) return eDiff
  } else {
    const eDiff = b.totalEdges - a.totalEdges
    if (eDiff !== 0) return eDiff
    const magDiff = Math.abs(b.score) - Math.abs(a.score)
    if (magDiff !== 0) return magDiff
  }
  const timeDiff = (b.lastSeenAt ?? '').localeCompare(a.lastSeenAt ?? '')
  if (timeDiff !== 0) return timeDiff
  return a.key.localeCompare(b.key)
}

function loadReputationLedger(db: Db): ReputationLedger {
  let rows: TraceEdgeAggregateRow[]
  try {
    rows = db
      .prepare(
        `SELECT root_url, child_url, stance, author, child_title, note, updated_at, created_at
         FROM intel_trace_edges
         ORDER BY updated_at DESC, created_at DESC`
      )
      .all() as TraceEdgeAggregateRow[]
  } catch {
    return { entries: [], authorMap: new Map(), domainMap: new Map() }
  }

  const authorAccs = new Map<string, ReputationAccumulator>()
  const domainAccs = new Map<string, ReputationAccumulator>()

  for (const row of rows) {
    const displayAuthor = cleanAuthorDisplay(row.author)
    if (displayAuthor) {
      const normAuthor = displayAuthor.toLowerCase()
      let acc = authorAccs.get(normAuthor)
      if (!acc) {
        acc = {
          key: `author:${normAuthor}`,
          kind: 'author',
          label: displayAuthor,
          contradictsCount: 0,
          supportsCount: 0,
          contextCount: 0,
          totalEdges: 0,
          lastSeenAt: null,
          latestWarning: null,
          latestWarningAt: null
        }
        authorAccs.set(normAuthor, acc)
      }
      accumulateEdge(acc, row, displayAuthor)
    }

    const domain = extractTrackableDomain(row.root_url) ?? extractTrackableDomain(row.child_url)
    if (domain) {
      let acc = domainAccs.get(domain)
      if (!acc) {
        acc = {
          key: `domain:${domain}`,
          kind: 'domain',
          label: domain,
          contradictsCount: 0,
          supportsCount: 0,
          contextCount: 0,
          totalEdges: 0,
          lastSeenAt: null,
          latestWarning: null,
          latestWarningAt: null
        }
        domainAccs.set(domain, acc)
      }
      accumulateEdge(acc, row)
    }
  }

  const authorMap = new Map<string, SourceReputationEntry>()
  const domainMap = new Map<string, SourceReputationEntry>()
  const entries: SourceReputationEntry[] = []

  for (const [normAuthor, acc] of authorAccs) {
    const entry = finalizeEntry(acc)
    authorMap.set(normAuthor, entry)
    entries.push(entry)
  }
  for (const [domain, acc] of domainAccs) {
    const entry = finalizeEntry(acc)
    domainMap.set(domain, entry)
    entries.push(entry)
  }

  entries.sort(compareReputationEntries)
  return { entries, authorMap, domainMap }
}

/**
 * 基于 `intel_trace_edges` 持久化证据边实时聚合信源（作者与非平台域名）信誉账本。
 * 支持按 `author`、`domain`、`url`、`tier` 过滤与 `limit` 限制；表不存在时优雅降级返回空结果。
 */
export function querySourceReputation(
  db: Db,
  input?: QuerySourceReputationInput
): SourceReputationListResult {
  const ledger = loadReputationLedger(db)
  const summary = {
    totalTracked: ledger.entries.length,
    cautionCount: ledger.entries.filter((e) => e.tier === 'caution').length,
    trustedCount: ledger.entries.filter((e) => e.tier === 'trusted').length
  }

  const authorFilter = normalizeAuthorKey(input?.author)
  const domainFilter = normalizeDomainFilter(input?.domain)
  const urlFilter = input?.url?.trim() ?? ''

  const targetAuthors = new Set<string>()
  const targetDomains = new Set<string>()
  if (authorFilter) targetAuthors.add(authorFilter)
  if (domainFilter) targetDomains.add(domainFilter)
  if (urlFilter) {
    const inferred = inferAuthorFromUrl(urlFilter)
    if (inferred) {
      const norm = normalizeAuthorKey(inferred.author)
      if (norm) targetAuthors.add(norm)
    }
    const urlDomain = extractTrackableDomain(urlFilter)
    if (urlDomain) targetDomains.add(urlDomain)
  }

  const hasIdentityFilter = Boolean(authorFilter || domainFilter || urlFilter)
  let filtered = ledger.entries
  if (hasIdentityFilter) {
    filtered = filtered.filter((entry) => {
      if (entry.kind === 'author') return targetAuthors.has(entry.key.slice('author:'.length))
      return targetDomains.has(entry.key.slice('domain:'.length))
    })
  }
  if (input?.tier) {
    filtered = filtered.filter((entry) => entry.tier === input.tier)
  }

  const safeLimit = Math.min(100, Math.max(1, Math.floor(input?.limit ?? DEFAULT_LIMIT)))
  return {
    items: filtered.slice(0, safeLimit),
    summary
  }
}

/** 构造供搜索排序调用的轻量信誉查询闭包（单次查询建表，O(1) 查找：优先匹配作者，其次匹配非平台域名）。 */
export function buildReputationLookupFromDb(db: Db): ReputationLookupFn {
  const ledger = loadReputationLedger(db)
  return (target) => {
    const normAuthor = normalizeAuthorKey(target.author)
    if (normAuthor) {
      const hit = ledger.authorMap.get(normAuthor)
      if (hit) return hit
    }

    const rawUrl = target.url?.trim()
    if (rawUrl) {
      const inferred = inferAuthorFromUrl(rawUrl)
      if (inferred) {
        const inferredKey = normalizeAuthorKey(inferred.author)
        if (inferredKey) {
          const hit = ledger.authorMap.get(inferredKey)
          if (hit) return hit
        }
      }
      const domain = extractTrackableDomain(rawUrl)
      if (domain) {
        const hit = ledger.domainMap.get(domain)
        if (hit) return hit
      }
    }

    return null
  }
}
