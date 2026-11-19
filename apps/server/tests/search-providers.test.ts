import { describe, expect, it, vi } from 'vitest'
import type * as DiagnosisSearch from '../src/services/diagnosis/search.js'
import { searchWeb } from '../src/services/diagnosis/search.js'
import {
  SEARCH_CACHE_TTL_MS,
  activeProviderId,
  listProviderAvailability,
  searchWithChain,
  type SearchCache
} from '../src/services/diagnosis/search-providers/index.js'

vi.mock('../src/services/diagnosis/search.js', async (importOriginal) => {
  const actual = await importOriginal<typeof DiagnosisSearch>()
  return {
    ...actual,
    searchWeb: vi.fn(async () => [
      {
        title: '新能源汽车产量创新高',
        url: 'https://example.com/a',
        snippet: '示例摘要',
        sourceName: '示例媒体',
        sourceTier: 'other',
        publishedAt: null
      }
    ])
  }
})

const officialConfig = {
  provider: 'deepseek' as const,
  baseUrl: 'https://api.deepseek.com',
  model: 'deepseek-flash',
  apiKey: 'sk-12345678901234567890'
}

function createCache(): SearchCache & { size: () => number } {
  const store = new Map<string, unknown>()
  return {
    getCache: <T>(key: string) => (store.get(key) as T | undefined) ?? null,
    setCache: (key: string, payload: unknown) => {
      store.set(key, payload)
    },
    size: () => store.size
  }
}

describe('search provider chain', () => {
  it('uses the official provider when a DeepSeek key is configured', () => {
    expect(activeProviderId(officialConfig)).toBe('deepseek-tools')
  })

  it('falls back to HTML engines without a key', () => {
    expect(activeProviderId(null)).toBe('html-engines')
  })

  it('exposes every provider with its key requirement', () => {
    const providers = listProviderAvailability(officialConfig)

    expect(providers.map((item) => item.id)).toEqual([
      'deepseek-tools',
      'html-engines',
      'manual-links'
    ])
    expect(providers.find((item) => item.id === 'deepseek-tools')?.available).toBe(true)
    expect(providers.find((item) => item.id === 'manual-links')?.requiresKey).toBe(false)
  })

  it('reuses cached hits within the TTL window', async () => {
    const cache = createCache()

    const first = await searchWithChain({
      query: '新能源汽车 产量',
      limit: 3,
      signal: new AbortController().signal,
      config: null,
      cache,
      now: new Date('2026-11-17T00:00:00Z')
    })
    const second = await searchWithChain({
      query: '新能源汽车 产量',
      limit: 3,
      signal: new AbortController().signal,
      config: null,
      cache,
      now: new Date('2026-11-17T00:30:00Z')
    })

    expect(first.cached).toBe(false)
    expect(second.cached).toBe(true)
    expect(second.hits).toHaveLength(1)
    expect(cache.size()).toBe(1)
    expect(vi.mocked(searchWeb)).toHaveBeenCalledTimes(1)
  })

  it('keeps the cache TTL at one hour', () => {
    expect(SEARCH_CACHE_TTL_MS).toBe(60 * 60 * 1000)
  })

  it('degrades to manual links when the HTML engine throws', async () => {
    vi.mocked(searchWeb).mockRejectedValueOnce(new Error('HTML 抓取失败'))

    const result = await searchWithChain({
      query: 'unique-query-for-failure',
      limit: 3,
      signal: new AbortController().signal,
      config: null,
      cache: null
    })

    expect(result.provider).toBe('manual-links')
    expect(result.hits).toEqual([])
  })
})