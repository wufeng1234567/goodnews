import { searchWeb } from '../search.js'
import type { SearchProvider } from './types.js'

/** 兜底路径：搜狗 / Bing / DuckDuckGo HTML 抓取，不需要 Key。 */
export const htmlEnginesProvider: SearchProvider = {
  id: 'html-engines',
  requiresKey: false,
  isAvailable: () => true,
  async search(query, { limit, signal }) {
    const hits = await searchWeb(query, signal)
    return hits.slice(0, Math.max(limit, 1)).map((hit) => ({
      title: hit.title,
      url: hit.url,
      snippet: hit.snippet,
      sourceName: hit.sourceName,
      publishedAt: hit.publishedAt ?? null
    }))
  }
}