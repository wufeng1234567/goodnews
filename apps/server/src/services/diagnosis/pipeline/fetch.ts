import type { DomainHit } from '../domains.js'
import { classifySource, fetchExcerpt } from '../search.js'
import type { Stage } from './types.js'
import { withTimeout } from './timeout.js'

const EXCERPT_TIMEOUT_MS = 8_000
const MAX_HITS = 10
const MAX_EXCERPTS = 6

const OFFICIAL_TECH_HOSTS =
  /(^|\.)(github\.com|huggingface\.co|arxiv\.org|openai\.com|anthropic\.com|minimaxi\.com|minimax\.io|deepseek\.com|deepmind\.google|ai\.meta\.com|gov\.cn)$/i

function canonicalUrl(raw: string): string {
  try {
    const parsed = new URL(raw)
    parsed.hash = ''
    if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
      parsed.pathname = parsed.pathname.slice(0, -1)
    }
    return parsed.toString()
  } catch {
    return raw.trim()
  }
}

function buildReferenceHits(urls: string[], existingUrls: Set<string>): DomainHit[] {
  const refs: DomainHit[] = []
  for (const rawUrl of urls) {
    const key = canonicalUrl(rawUrl)
    if (existingUrls.has(key)) continue
    existingUrls.add(key)
    try {
      const host = new URL(rawUrl).hostname.toLowerCase()
      const { sourceName } = classifySource(rawUrl)
      refs.push({
        domain: OFFICIAL_TECH_HOSTS.test(host) ? 'tech_official' : 'en_web',
        title: rawUrl,
        url: rawUrl,
        snippet: '',
        sourceName,
        publishedAt: null
      })
    } catch {
      // 忽略格式不合法的链接
    }
  }
  return refs
}

/** 阶段 4：纳入原文参考链接并做 URL 去重，为前 N 条抓取正文摘录。 */
export const fetchStage: Stage = {
  name: 'fetch',
  async run(ctx) {
    const parsed = ctx.parsed
    const config = ctx.config
    const runs = ctx.runs

    if (!parsed || !config || !runs) {
      return { status: 'skipped', warnings: ['缺少检索结果，已跳过正文抓取'] }
    }

    const keywords = parsed.entities
      .filter((entity) => entity.type !== 'time')
      .map((entity) => entity.name)
      .slice(0, 5)

    if (keywords.length === 0 && parsed.claims[0]) {
      keywords.push(parsed.claims[0].text.slice(0, 30))
    }

    const deduped = new Map<string, DomainHit>()
    for (const run of runs) {
      for (const hit of run.hits) {
        const key = canonicalUrl(hit.url)
        if (!deduped.has(key)) deduped.set(key, hit)
      }
    }

    const refHits = buildReferenceHits(ctx.referenceUrls ?? [], new Set(deduped.keys()))
    const refUrlSet = new Set(refHits.map((hit) => hit.url))
    const uniqueHits = [...refHits, ...deduped.values()].slice(0, MAX_HITS)

    const excerptTotal = Math.min(uniqueHits.length, MAX_EXCERPTS)
    if (excerptTotal > 0) ctx.progress?.(`正在读取原文（0/${excerptTotal}）`)
    let fetched = 0

    const enriched = await Promise.all(
      uniqueHits.map(async (hit, index) => {
        if (index >= MAX_EXCERPTS) return refUrlSet.has(hit.url) ? null : hit
        const detail = await withTimeout(
          (signal) => fetchExcerpt(hit.url, keywords, signal, config),
          EXCERPT_TIMEOUT_MS,
          '正文抓取'
        ).catch(() => null)

        fetched += 1
        ctx.progress?.(`正在读取原文（${fetched}/${excerptTotal}）`)

        if (!detail) {
          // 来自用户输入但无法直接抓取（如纯客户端渲染页或被拦截）的链接静默跳过，避免生成空标题卡片
          return refUrlSet.has(hit.url) ? null : hit
        }

        return {
          ...hit,
          title:
            refUrlSet.has(hit.url) && detail.title ? detail.title : hit.title,
          snippet: detail.excerpt,
          publishedAt: detail.publishedAt ?? hit.publishedAt
        }
      })
    )

    ctx.hits = enriched.filter((hit): hit is DomainHit => hit !== null)

    return { status: ctx.hits.length > 0 ? 'ok' : 'degraded' }
  }
}
