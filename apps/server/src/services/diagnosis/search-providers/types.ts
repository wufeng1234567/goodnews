import type { ResolvedModelConfig } from '../../model-config/service.js'

export type SearchProviderId = 'deepseek-tools' | 'llm-web-search' | 'html-engines' | 'manual-links'

/** 检索意图分类，用于把 LLM 生成的检索式映射到与问题领域匹配的检索域。 */
export type SearchChannel =
  'official' | 'media' | 'wire' | 'factcheck' | 'academic' | 'social' | 'general'

export type SearchHit = {
  title: string
  url: string
  snippet: string
  sourceName: string
  publishedAt: string | null
}

/** LLM 生成的单条检索式。 */
export type PlannedQuery = {
  text: string
  language: 'zh' | 'en'
  channel: SearchChannel
  /** 该检索式对应的原子陈述下标（从 0 开始）；整段检索时为空。 */
  claimIndex?: number
}

export type ProviderAvailability = {
  id: SearchProviderId
  available: boolean
  requiresKey: boolean
}

export type SearchOptions = {
  limit: number
  signal: AbortSignal
  config: ResolvedModelConfig | null
}

export type SearchProvider = {
  id: SearchProviderId
  requiresKey: boolean
  isAvailable: (config: ResolvedModelConfig | null) => boolean
  search: (query: string, options: SearchOptions) => Promise<SearchHit[]>
}
