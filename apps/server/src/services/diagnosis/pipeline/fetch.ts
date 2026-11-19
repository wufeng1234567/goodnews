import type { DomainHit } from '../domains.js'
import { fetchExcerpt } from '../search.js'
import { withTimeout } from './timeout.js'
import type { Stage } from './types.js'

const EXCERPT_TIMEOUT_MS = 8_000
const MAX_HITS = 10
const MAX_EXCERPTS = 6

/** 阶段 4：URL 去重、限制条数，并为前 N 条抓取正文摘录。 */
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
        if (!deduped.has(hit.url)) deduped.set(hit.url, hit)
      }
    }
    const uniqueHits = [...deduped.values()].slice(0, MAX_HITS)

    const excerptTotal = Math.min(uniqueHits.length, MAX_EXCERPTS)
    if (excerptTotal > 0) ctx.progress?.(`正在读取原文（0/${excerptTotal}）`)
    let fetched = 0

    const enriched = await Promise.all(
      uniqueHits.map(async (hit, index) => {
        if (index >= MAX_EXCERPTS) return hit
        const detail = await withTimeout(
          (signal) => fetchExcerpt(hit.url, keywords, signal, config),
          EXCERPT_TIMEOUT_MS,
          '正文抓取'
        ).catch(() => null)

        fetched += 1
        ctx.progress?.(`正在读取原文（${fetched}/${excerptTotal}）`)

        return detail
          ? { ...hit, snippet: detail.excerpt, publishedAt: detail.publishedAt ?? hit.publishedAt }
          : hit
      })
    )

    ctx.hits = enriched

    return { status: uniqueHits.length > 0 ? 'ok' : 'degraded' }
  }
}