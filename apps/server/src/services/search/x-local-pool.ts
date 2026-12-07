import type {
  KeywordSearchItem,
  KeywordSearchPlan,
  KeywordSearchTimeRange
} from '@goodnews/contracts'
import type { Db } from '../../infra/db/connection.js'
import { normalizeGlobalUrl } from '../hot/triage/layer1-clean.js'
import { cleanText } from '../ingest/clean.js'
import {
  extractTagsFromText,
  isHardNoise,
  isResellerOrAd,
  makeItemId,
  timeRangeCutoffDate
} from './channels.js'
import {
  countSpecificTopicHits,
  extractPrimaryEntityAnchors,
  isGenericSearchModifier,
  matchesQueryRelevance
} from './planner.js'

const MAX_LOCAL_PER_AUTHOR = 3
const MAX_LOCAL_TOTAL = 10

type BloggerPostSearchRow = {
  blogger_handle: string
  blogger_name: string | null
  title: string
  summary: string
  zh_brief: string | null
  quoted_text: string | null
  url: string
  published_at: string | null
  fetched_at: string
  metrics_json: string
}

type GlobalHotXRow = {
  title: string
  summary: string
  zh_brief: string | null
  url: string
  author: string | null
  published_at: string | null
  fetched_at: string
  metrics_json: string
}

function parseMetricsJson(raw: string): KeywordSearchItem['metrics'] {
  try {
    const m = JSON.parse(raw) as { likes?: unknown; retweets?: unknown; replies?: unknown }
    return {
      ...(typeof m.likes === 'number' ? { likes: m.likes } : {}),
      ...(typeof m.retweets === 'number' ? { retweets: m.retweets } : {}),
      ...(typeof m.replies === 'number' ? { comments: m.replies } : {})
    }
  } catch {
    return {}
  }
}

function stripXQueryOperators(raw: string): string {
  return raw
    .replace(/\b(?:from|since|until|min_faves|min_retweets):[^\s)]+/gi, ' ')
    .replace(/-?filter:[^\s)]+/gi, ' ')
    .replace(/[()]/g, ' ')
    .replace(/\b(?:OR|AND)\b/gi, ' ')
}

export function normalizeXStatusUrl(rawUrl: string): string {
  const unified = rawUrl
    .trim()
    .replace(/^(https?:\/\/(?:www\.|mobile\.)?)twitter\.com\//i, '$1x.com/')
  return normalizeGlobalUrl(unified)
}

/** 剥离 X Explore 热榜固定元信息（如 `Only on X · Trending · 418K posts`），避免搜 `trending` 时误召回无关娱乐标签。 */
export function stripXHotBoilerplate(text: string): string {
  return cleanText(
    text
      .replace(/\bOnly\s+on\s+X\b/gi, ' ')
      .replace(/\bTrending(?:\s+in\s+[^·\n]+)?\b/gi, ' ')
      .replace(/\b[\d.,]+\s*[KMB]?\s*posts?\b/gi, ' ')
      .replace(/[·•|]+/g, ' ')
  )
}

/** 将长需求拆解为最多 4 组短词无引号 `site:x.com/status` 检索式（避免引号与 OR 拖慢网关搜索）。 */
export function buildXFanoutQueries(plan: KeywordSearchPlan, keywords: string[]): string[] {
  const quotedMatch = (plan.xEnQuery || '').match(/"([^"]{3,40})"/)
  const quotedPhrase = quotedMatch?.[1]?.trim().replace(/["']/g, '') ?? null

  const poolTokens = cleanText(
    `${keywords.join(' ')} ${stripXQueryOperators(plan.xEnQuery || '')} ${stripXQueryOperators(plan.xZhQuery || '')}`
  )
    .replace(/["']/g, ' ')
    .split(/\s+/)
    .filter(Boolean)

  const enCore: string[] = []
  const enMods: string[] = []
  const zhTokens: string[] = []
  const seen = new Set<string>()

  for (const t of poolTokens) {
    const lower = t.toLowerCase()
    if (seen.has(lower)) continue
    seen.add(lower)
    if (/[\u4e00-\u9fff]/.test(t)) {
      zhTokens.push(t)
    } else if (/^[a-z0-9._+-]+$/i.test(t) && t.length >= 2) {
      if (isGenericSearchModifier(t)) enMods.push(t)
      else enCore.push(t)
    }
  }

  const brand = enCore[0] || enMods[0] || ''
  const mod1 = enMods[0] || enCore[1] || ''
  const mod2 = enMods[1] || enMods[0] || ''
  const variants: string[] = []
  const pushQuery = (q: string) => {
    const normalized = cleanText(q).replace(/["']/g, '')
    if (!normalized) return
    const full = `site:x.com/status ${normalized}`
    if (!variants.includes(full)) variants.push(full)
  }

  if (quotedPhrase && mod1) {
    pushQuery(`${quotedPhrase} ${mod1}`)
  } else if (brand && mod1) {
    pushQuery(`${brand} ${mod1}${mod2 && mod2 !== mod1 ? ` ${mod2}` : ''}`)
  }

  if (zhTokens.length > 0) {
    const zhSlice = zhTokens[0]!
    pushQuery(brand ? `${brand} ${zhSlice}` : zhSlice)
  }

  if (brand) {
    const hasStudentOrDealsCue =
      plan.intent === 'deals' ||
      keywords.some((k) => /student|free|折扣|免费|优惠|学生|羊毛/i.test(k))
    if (hasStudentOrDealsCue) {
      const cueTerms = [enCore[0], enMods.includes('student') ? 'student' : mod1, 'free'].filter(
        (v, idx, arr): v is string => Boolean(v) && arr.indexOf(v) === idx
      )
      pushQuery(cueTerms.join(' '))
    }
    if (enMods.some((m) => /student|edu|学生|认证/i.test(m))) {
      pushQuery(`${brand} SheerID edu`)
    }
  }

  if (brand && (mod2 || enCore[1])) {
    pushQuery(`${brand} ${mod2 || enCore[1]}`)
  }

  if (variants.length === 0 && keywords.length > 0) {
    pushQuery(keywords.slice(0, 3).join(' '))
  }

  return variants.slice(0, 4)
}

export function queryLocalBloggerPool(
  db: Db | undefined,
  timeRange: KeywordSearchTimeRange,
  keywords: string[]
): KeywordSearchItem[] {
  if (!db) return []
  const effectiveSqlRange: KeywordSearchTimeRange =
    timeRange === '24h' || timeRange === '7d' ? '90d' : timeRange
  const sqlCutoff = timeRangeCutoffDate(effectiveSqlRange)
  const strictCutoffMs = timeRangeCutoffDate(timeRange)?.getTime() ?? 0
  let rows: BloggerPostSearchRow[] = []
  try {
    rows = sqlCutoff
      ? (db
          .prepare(
            `SELECT blogger_handle, blogger_name, title, summary, zh_brief, quoted_text, url, published_at, fetched_at, metrics_json
             FROM x_blogger_posts
             WHERE COALESCE(published_at, fetched_at) >= ?
             ORDER BY COALESCE(published_at, fetched_at) DESC
             LIMIT 360`
          )
          .all(sqlCutoff.toISOString()) as BloggerPostSearchRow[])
      : (db
          .prepare(
            `SELECT blogger_handle, blogger_name, title, summary, zh_brief, quoted_text, url, published_at, fetched_at, metrics_json
             FROM x_blogger_posts
             ORDER BY COALESCE(published_at, fetched_at) DESC
             LIMIT 360`
          )
          .all() as BloggerPostSearchRow[])
  } catch {
    rows = []
  }

  let hotXRows: GlobalHotXRow[] = []
  try {
    hotXRows = sqlCutoff
      ? (db
          .prepare(
            `SELECT title, summary, zh_brief, url, author, published_at, fetched_at, metrics_json
             FROM global_hot_items
             WHERE platform = 'x' AND triage_status = 'kept'
               AND COALESCE(published_at, fetched_at) >= ?
             ORDER BY COALESCE(published_at, fetched_at) DESC
             LIMIT 200`
          )
          .all(sqlCutoff.toISOString()) as GlobalHotXRow[])
      : (db
          .prepare(
            `SELECT title, summary, zh_brief, url, author, published_at, fetched_at, metrics_json
             FROM global_hot_items
             WHERE platform = 'x' AND triage_status = 'kept'
             ORDER BY COALESCE(published_at, fetched_at) DESC
             LIMIT 200`
          )
          .all() as GlobalHotXRow[])
  } catch {
    hotXRows = []
  }

  const coreKeywordCount = keywords.filter((k) => !isGenericSearchModifier(k)).length
  const primaryAnchors = extractPrimaryEntityAnchors(keywords)
  const mainstreamOnlyAnchors =
    primaryAnchors.length > 0 &&
    primaryAnchors.every((a) =>
      /^(?:claude|anthropic|chatgpt|openai|gpt|gemini|google|deepseek|qwen|通义(?:千问)?|千问|豆包|cursor)$/i.test(
        a.trim()
      )
    )
  const scored: Array<{
    item: KeywordSearchItem
    coreHits: number
    totalHits: number
    tsMs: number
    insideStrict: boolean
    handleKey: string
  }> = []
  const seen = new Set<string>()

  const pushCandidate = (cand: {
    url: string
    sourceName: string
    author: string | null
    title: string
    summary: string
    zhBrief: string | null
    matchText: string
    publishedAt: string
    metricsJson: string
  }) => {
    const url = normalizeXStatusUrl(cand.url)
    if (seen.has(url) || /\/i\/trending\//i.test(url)) return
    const combined = cleanText(cand.matchText)
    if (!combined || isHardNoise(combined)) return
    const rel = matchesQueryRelevance(combined, keywords)
    if (keywords.length > 0 && !rel.relevant) return
    if (mainstreamOnlyAnchors && rel.coreHits <= 1) {
      const topicCheck = countSpecificTopicHits(combined, keywords)
      if (topicCheck.specificTopicCount >= 2 && topicCheck.specificTopicHits === 0) {
        return
      }
    }
    seen.add(url)
    const tsMs = Date.parse(cand.publishedAt) || 0
    const authorClean = cand.author ? cand.author.replace(/^@+/, '').trim() : null
    scored.push({
      handleKey: (authorClean || url).toLowerCase(),
      coreHits: rel.coreHits,
      totalHits: rel.totalHits,
      tsMs,
      insideStrict: !strictCutoffMs || tsMs >= strictCutoffMs,
      item: {
        id: makeItemId('x', url),
        channel: 'x',
        sourceName: cand.sourceName,
        region: 'overseas',
        title: cand.title,
        zhBrief: cand.zhBrief,
        summary: cand.summary,
        url,
        author: authorClean,
        publishedAt: cand.publishedAt,
        metrics: parseMetricsJson(cand.metricsJson),
        isAdOrReseller: isResellerOrAd(combined),
        tags: extractTagsFromText(combined)
      }
    })
  }

  for (const row of rows) {
    const quoted = row.quoted_text ? cleanText(row.quoted_text) : ''
    const summaryWithQuote = quoted
      ? cleanText(`${row.summary} [引用] ${quoted}`).slice(0, 320)
      : row.summary
    pushCandidate({
      url: row.url,
      sourceName: 'X · 关注博主库',
      author: row.blogger_handle,
      title: row.title,
      summary: summaryWithQuote,
      zhBrief: row.zh_brief,
      matchText: `${row.title} ${row.summary} ${row.zh_brief ?? ''} ${quoted}`,
      publishedAt: row.published_at ?? row.fetched_at,
      metricsJson: row.metrics_json
    })
  }

  for (const row of hotXRows) {
    const urlAuthor = row.url.match(/x\.com\/([A-Za-z0-9_]{1,30})\/status\//i)?.[1] ?? null
    const isTrendClickUrl = /\/search\?[^#]*src=trend_click/i.test(row.url)
    const cleanHotSummary = isTrendClickUrl
      ? stripXHotBoilerplate(row.summary)
      : row.summary.replace(/\bOnly\s+on\s+X\s*·\s*Trending\b/gi, ' ')
    pushCandidate({
      url: row.url,
      sourceName: 'X · 全球热榜',
      author: row.author ?? urlAuthor,
      title: row.title,
      summary: row.zh_brief
        ? cleanText(`${row.zh_brief} ${row.summary}`).slice(0, 320)
        : row.summary,
      zhBrief: row.zh_brief,
      matchText: `${row.title} ${cleanHotSummary} ${row.zh_brief ?? ''}`,
      publishedAt: row.published_at ?? row.fetched_at,
      metricsJson: row.metrics_json
    })
  }

  let filtered = scored
  if (coreKeywordCount >= 2) {
    const strongCore = scored.filter((e) => e.coreHits >= 2)
    if (strongCore.length > 0) {
      filtered = strongCore
    }
  } else if (keywords.length >= 3) {
    const multiHit = scored.filter((e) => e.totalHits >= 2)
    if (multiHit.length > 0) {
      filtered = multiHit
    }
  }

  filtered.sort((a, b) => {
    if (a.insideStrict !== b.insideStrict) return a.insideStrict ? -1 : 1
    if (b.coreHits !== a.coreHits) return b.coreHits - a.coreHits
    if (b.totalHits !== a.totalHits) return b.totalHits - a.totalHits
    return b.tsMs - a.tsMs
  })

  const matched: KeywordSearchItem[] = []
  const authorCounts = new Map<string, number>()
  for (const entry of filtered) {
    if ((authorCounts.get(entry.handleKey) ?? 0) >= MAX_LOCAL_PER_AUTHOR) continue
    authorCounts.set(entry.handleKey, (authorCounts.get(entry.handleKey) ?? 0) + 1)
    matched.push(entry.item)
    if (matched.length >= MAX_LOCAL_TOTAL) break
  }

  return matched
}

/** 读取已启用 X 重点博主库最近一次抓取时间戳，供检索结果提示是否需刷新。 */
export function getXPoolLastRefreshedAt(db: Db | undefined): string | null {
  if (!db) return null
  try {
    const row = db
      .prepare('SELECT MAX(last_fetched_at) AS latest FROM x_bloggers WHERE enabled = 1')
      .get() as { latest: string | null } | undefined
    return row?.latest ?? null
  } catch {
    return null
  }
}
