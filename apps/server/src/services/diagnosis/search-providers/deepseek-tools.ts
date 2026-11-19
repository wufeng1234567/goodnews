import { searchWithDeepSeek, usableDeepSeekKey } from '../deepseek-search.js'
import type { SearchProvider } from './types.js'

const MAX_LIMIT = 10

/** 主路径：DeepSeek 官方 /tools/search，需要官方 sk- Key。 */
export const deepseekToolsProvider: SearchProvider = {
  id: 'deepseek-tools',
  requiresKey: true,
  isAvailable(config) {
    return Boolean(config && usableDeepSeekKey(config))
  },
  async search(query, { limit, signal, config }) {
    if (!config) return []

    const results = await searchWithDeepSeek(
      query,
      config,
      signal,
      Math.min(Math.max(limit, 1), MAX_LIMIT)
    )

    return results.map((item) => ({
      title: item.title,
      url: item.url,
      snippet: item.snippet || item.summary,
      sourceName: item.siteName,
      publishedAt: item.publishedAt
    }))
  }
}