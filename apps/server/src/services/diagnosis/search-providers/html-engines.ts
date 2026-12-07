import type { SearchHit } from '../search.js'
import { searchWeb } from '../search.js'
import type { SearchProvider } from './types.js'

/** 词典、字源、色值类站点：对事实核查没有证据价值，命中后直接丢弃。 */
const DICT_HOSTS = [
  'baike.baidu.com',
  'hanyu.baidu.com',
  'dict.baidu.com',
  'zdic.net',
  'hgcha.com',
  'hanyuguoxue.com',
  'ysdaima.com'
]

function hostMatches(hostname: string, rule: string): boolean {
  return hostname === rule || hostname.endsWith(`.${rule}`)
}

function parseSiteRules(query: string): string[] {
  return [...query.matchAll(/site:([a-z0-9.-]+)/gi)].map((match) => match[1]!.toLowerCase())
}

/** 提取中文 2-gram，用于判断结果是否真的和问题沾边（无需分词器）。 */
function cjkBigrams(query: string): string[] {
  const cleaned = query
    .replace(/site:[^\s]+/gi, ' ')
    .replace(/[^\u3400-\u9fff]/g, ' ')
  const grams = new Set<string>()

  for (const chunk of cleaned.split(/\s+/)) {
    for (let index = 0; index + 2 <= chunk.length; index += 1) {
      grams.add(chunk.slice(index, index + 2))
    }
  }

  return [...grams]
}

const STOP_LATIN = new Set(['site', 'http', 'https', 'www', 'com', 'org', 'net', 'gov', 'edu'])

function latinTerms(query: string): string[] {
  const cleaned = query.replace(/site:[^\s]+/gi, ' ')
  const terms = new Set<string>()
  for (const token of cleaned.match(/[A-Za-z][A-Za-z0-9_-]{2,}/g) ?? []) {
    const lower = token.toLowerCase()
    if (!STOP_LATIN.has(lower)) terms.add(lower)
  }
  return [...terms]
}

function isRootHomepage(rawUrl: string): boolean {
  try {
    const pathname = new URL(rawUrl).pathname
    return pathname === '' || pathname === '/'
  } catch {
    return false
  }
}

/**
 * 兜底引擎的质量闸：
 * 1. 丢弃词典/字源/色值站点；
 * 2. 查询里写了 `site:` 时，结果域名必须落在该范围内；
 * 3. 中英文混排查询支持匹配任一中文 2-gram 或英文实体词，避免误杀英文官方页；
 * 4. 存在非首页内容页时优先过滤纯首页（如官网落地页），减少无效泛页占坑。
 */
export function filterRelevantHits(hits: SearchHit[], query: string): SearchHit[] {
  const sites = parseSiteRules(query)
  const grams = cjkBigrams(query)
  const latins = latinTerms(query)

  const filtered = hits.filter((hit) => {
    let hostname = ''
    try {
      hostname = new URL(hit.url).hostname.toLowerCase()
    } catch {
      return false
    }

    if (DICT_HOSTS.some((rule) => hostMatches(hostname, rule))) return false
    if (sites.length > 0 && !sites.some((rule) => hostMatches(hostname, rule))) return false
    if (grams.length === 0) return true

    const text = `${hit.title} ${hit.snippet}`
    const lowerText = text.toLowerCase()
    return grams.some((gram) => text.includes(gram)) || latins.some((term) => lowerText.includes(term))
  })

  const nonHomepages = filtered.filter((hit) => !isRootHomepage(hit.url))
  return nonHomepages.length > 0 ? nonHomepages : filtered
}

/** 兜底路径：搜狗 / Bing / DuckDuckGo HTML 抓取，不需要 Key。 */
export const htmlEnginesProvider: SearchProvider = {
  id: 'html-engines',
  requiresKey: false,
  isAvailable: () => true,
  async search(query, { limit, signal }) {
    const hits = filterRelevantHits(await searchWeb(query, signal), query)
    return hits.slice(0, Math.max(limit, 1)).map((hit) => ({
      title: hit.title,
      url: hit.url,
      snippet: hit.snippet,
      sourceName: hit.sourceName,
      publishedAt: hit.publishedAt ?? null
    }))
  }
}