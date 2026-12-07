import { afterEach, describe, expect, it, vi } from 'vitest'
import type * as DiagnosisSearch from '../src/services/diagnosis/search.js'
import { searchWeb } from '../src/services/diagnosis/search.js'
import {
  llmWebSearchProvider,
  resetUnsupportedGatewayCacheForTests
} from '../src/services/diagnosis/search-providers/llm-web-search.js'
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
  apiKey: ['sk', '12345678901234567890'].join('-')
}

const magpieConfig = {
  provider: 'openai-compatible' as const,
  baseUrl: 'http://127.0.0.1:3425/v1',
  model: 'workbuddy/deepseek-v4.1-flash',
  apiKey: ['local', 'magpie', 'token'].join('-')
}

afterEach(() => {
  vi.unstubAllGlobals()
  resetUnsupportedGatewayCacheForTests()
})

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

  it('uses llm-web-search for local Magpie DeepSeek models and falls back without a key', () => {
    expect(activeProviderId(magpieConfig)).toBe('llm-web-search')
    expect(activeProviderId(null)).toBe('html-engines')
  })

  it('exposes every provider with its key requirement', () => {
    const providers = listProviderAvailability(officialConfig)

    expect(providers.map((item) => item.id)).toEqual([
      'deepseek-tools',
      'llm-web-search',
      'html-engines',
      'manual-links'
    ])
    expect(providers.find((item) => item.id === 'deepseek-tools')?.available).toBe(true)
    expect(providers.find((item) => item.id === 'llm-web-search')?.available).toBe(true)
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

  it('parses structured hits from llm-web-search, honors site: filter, and drops dictionary sites', async () => {
    const fetchMock = vi.fn<(input: string | URL, init?: RequestInit) => Promise<Response>>(async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  hits: [
                    {
                      title: 'Baike noise',
                      url: 'https://baike.baidu.com/item/minimax',
                      snippet: 'ignore me',
                      sourceName: '百度百科',
                      publishedAt: null
                    },
                    {
                      title: 'MiniMax Release Notes',
                      url: 'https://platform.minimax.io/docs/release-notes/models',
                      snippet: 'MiniMax M4 open-weight flagship',
                      sourceName: 'MiniMax Platform',
                      publishedAt: '2026-12-03'
                    },
                    {
                      title: 'Third party mirror',
                      url: 'https://example.org/other',
                      snippet: 'filtered by site rule',
                      sourceName: 'Other',
                      publishedAt: '2026-12-04'
                    }
                  ]
                })
              }
            }
          ]
        }),
        { status: 200 }
      )
    )
    vi.stubGlobal('fetch', fetchMock)

    const hits = await llmWebSearchProvider.search('MiniMax M4 site:minimax.io', {
      limit: 5,
      signal: new AbortController().signal,
      config: magpieConfig
    })

    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({
      title: 'MiniMax Release Notes',
      url: 'https://platform.minimax.io/docs/release-notes/models',
      publishedAt: '2026-12-03'
    })
    const reqBody = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body ?? '{}')) as {
      tools?: Array<{ type: string }>
    }
    expect(reqBody.tools).toEqual([{ type: 'web_search' }])
  })

  it('degrades llm-web-search to html-engines when gateway returns HTTP 400', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('unsupported tool type', { status: 400 })))

    const result = await searchWithChain({
      query: 'MiniMax M4',
      limit: 3,
      signal: new AbortController().signal,
      config: magpieConfig,
      cache: null
    })

    expect(result.provider).toBe('html-engines')
    expect(result.hits).toHaveLength(1)
    expect(llmWebSearchProvider.isAvailable(magpieConfig)).toBe(false)
  })

  it('opens a short cooldown when gateway connection fails to avoid repeated stalls', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed')
      })
    )

    expect(llmWebSearchProvider.isAvailable(magpieConfig)).toBe(true)
    await expect(
      llmWebSearchProvider.search('Claude Code fix', {
        limit: 3,
        signal: new AbortController().signal,
        config: magpieConfig
      })
    ).rejects.toThrow('fetch failed')
    expect(llmWebSearchProvider.isAvailable(magpieConfig)).toBe(false)
  })
})