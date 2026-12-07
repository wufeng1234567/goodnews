import type { ResolvedModelConfig } from '../../model-config/service.js'
import { deepseekToolsProvider } from './deepseek-tools.js'
import { htmlEnginesProvider } from './html-engines.js'
import { llmWebSearchProvider } from './llm-web-search.js'
import { manualLinksProvider } from './manual-links.js'
import type { ProviderAvailability, SearchHit, SearchProvider, SearchProviderId } from './types.js'

/** 命中缓存保留 1 小时；同一 query 在分析会话内通常会被重复检索。 */
export const SEARCH_CACHE_TTL_MS = 60 * 60 * 1000

export const SEARCH_PROVIDERS: SearchProvider[] = [
  deepseekToolsProvider,
  llmWebSearchProvider,
  htmlEnginesProvider,
  manualLinksProvider
]

export type SearchCache = {
  getCache: <T>(key: string, now: string) => T | null
  setCache: (key: string, payload: unknown, expiresAt: string, createdAt: string) => void
}

export type ChainOptions = {
  query: string
  limit: number
  signal: AbortSignal
  config: ResolvedModelConfig | null
  cache?: SearchCache | null
  now?: Date
}

export type ChainResult = {
  provider: SearchProviderId
  hits: SearchHit[]
  cached: boolean
}

export function resolveProvider(config: ResolvedModelConfig | null): SearchProvider {
  const provider = SEARCH_PROVIDERS.find(
    (item) => item.id !== 'manual-links' && item.isAvailable(config)
  )
  return provider ?? manualLinksProvider
}

export function listProviderAvailability(
  config: ResolvedModelConfig | null
): ProviderAvailability[] {
  return SEARCH_PROVIDERS.map((provider) => ({
    id: provider.id,
    available: provider.isAvailable(config),
    requiresKey: provider.requiresKey
  }))
}

export function activeProviderId(config: ResolvedModelConfig | null): SearchProviderId {
  return resolveProvider(config).id
}

function cacheKey(provider: SearchProviderId, query: string): string {
  return `search:v1:${provider}:${query.trim().toLowerCase().slice(0, 200)}`
}

/**
 * provider 链：官方 search → 网关内置联网搜索 → HTML 引擎 → 人工链接。
 * 主路径抛错或返回空命中时会降级到 HTML 引擎，降级结果不写入主路径的缓存键。
 */
export async function searchWithChain(options: ChainOptions): Promise<ChainResult> {
  const now = options.now ?? new Date()
  let provider = resolveProvider(options.config)

  if (provider.id === 'manual-links') {
    return { provider: provider.id, hits: [], cached: false }
  }

  const key = cacheKey(provider.id, options.query)
  if (options.cache) {
    const cached = options.cache.getCache<SearchHit[]>(key, now.toISOString())
    if (cached && cached.length > 0) {
      return { provider: provider.id, hits: cached, cached: true }
    }
  }

  let hits: SearchHit[] = []
  let primaryFailed = false
  try {
    hits = await provider.search(options.query, {
      limit: options.limit,
      signal: options.signal,
      config: options.config
    })
  } catch (error) {
    if (options.signal.aborted) throw error
    primaryFailed = true
  }

  const canFallbackToHtml = provider.id === 'deepseek-tools' || provider.id === 'llm-web-search'

  // 官方/网关搜索失败或无结果时降级到 HTML 引擎；HTML 也失败时落到人工链接终点。
  if ((primaryFailed || hits.length === 0) && canFallbackToHtml && !options.signal.aborted) {
    try {
      hits = await htmlEnginesProvider.search(options.query, {
        limit: options.limit,
        signal: options.signal,
        config: options.config
      })
      provider = htmlEnginesProvider
    } catch {
      return { provider: 'manual-links', hits: [], cached: false }
    }
  } else if (primaryFailed) {
    return { provider: 'manual-links', hits: [], cached: false }
  }

  if (hits.length > 0 && options.cache) {
    options.cache.setCache(
      cacheKey(provider.id, options.query),
      hits,
      new Date(now.getTime() + SEARCH_CACHE_TTL_MS).toISOString(),
      now.toISOString()
    )
  }

  return { provider: provider.id, hits, cached: false }
}
