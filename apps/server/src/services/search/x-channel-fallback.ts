import type {
  KeywordSearchChannelStat,
  KeywordSearchItem,
  KeywordSearchPlan,
  KeywordSearchTimeRange,
  KeywordSearchXStatus,
  XFreeIndexProvider
} from '@goodnews/contracts'
import type { Db } from '../../infra/db/connection.js'
import { htmlEnginesProvider } from '../diagnosis/search-providers/html-engines.js'
import { llmWebSearchProvider } from '../diagnosis/search-providers/llm-web-search.js'
import { cleanText } from '../ingest/clean.js'
import type { ResolvedModelConfig } from '../model-config/service.js'
import { searchFreeIndex, type FreeIndexSearchHit } from '../x-public/free-index-search.js'
import { fetchFxEmbedTweetSummary } from '../x-public/fxembed.js'
import type { XSearchApiConfigService } from '../x-public/search-api-config.js'
import {
  CHANNEL_LABELS,
  extractTagsFromText,
  isHardNoise,
  isResellerOrAd,
  makeItemId
} from './channels.js'
import { matchesQueryRelevance } from './planner.js'
import {
  buildXFanoutQueries,
  normalizeXStatusUrl,
  queryLocalBloggerPool
} from './x-local-pool.js'

export { buildXFanoutQueries } from './x-local-pool.js'

const X_NETWORK_BUDGET_MS = 9_500
const EXTERNAL_WEB_TIMEOUT_MS = 8_500
const HTML_FALLBACK_TIMEOUT_MS = 6_000
const HYDRATE_BUDGET_MS = 3_500
const MIN_STEP_BUDGET_MS = 200
const MAX_X_TOTAL = 16
const MAX_HYDRATE_ITEMS = 8
const HYDRATE_CONCURRENCY = 3

async function hydrateDiscoveredTweetItems(
  items: KeywordSearchItem[],
  hydrateFn: typeof fetchFxEmbedTweetSummary,
  signal?: AbortSignal,
  keywords: string[] = []
): Promise<KeywordSearchItem[]> {
  const candidates: number[] = []
  for (let i = 0; i < items.length; i += 1) {
    const it = items[i]!
    const isDiscovered =
      it.sourceName.includes('网页补搜') || it.sourceName.includes('免费索引')
    if (!isDiscovered || !/\/status\/\d{10,25}/i.test(it.url)) continue
    if (!it.publishedAt || typeof it.metrics.likes !== 'number') {
      candidates.push(i)
      if (candidates.length >= MAX_HYDRATE_ITEMS) break
    }
  }
  if (candidates.length === 0) return items

  const droppedIndices = new Set<number>()
  let cursor = 0

  const worker = async () => {
    while (cursor < candidates.length && !signal?.aborted) {
      const targetIndex = candidates[cursor]
      cursor += 1
      if (targetIndex === undefined) break
      const current = items[targetIndex]
      if (!current) continue
      const hydrated = await hydrateFn(current.url, signal).catch(() => null)
      if (!hydrated) continue
      const hydratedText = cleanText(`${hydrated.title} ${hydrated.summary} ${hydrated.author ?? ''}`)
      if (isHardNoise(hydratedText)) {
        droppedIndices.add(targetIndex)
        continue
      }
      if (
        keywords.length > 0 &&
        (hydrated.title || hydrated.summary) &&
        !matchesQueryRelevance(`${hydratedText} ${current.url}`, keywords).relevant
      ) {
        droppedIndices.add(targetIndex)
        continue
      }
      items[targetIndex] = {
        ...current,
        author: hydrated.author ?? current.author,
        title: hydrated.title || current.title,
        summary: hydrated.summary || current.summary,
        publishedAt: hydrated.publishedAt ?? current.publishedAt,
        metrics: {
          ...current.metrics,
          ...hydrated.metrics
        },
        isAdOrReseller: current.isAdOrReseller || isResellerOrAd(hydratedText),
        tags: [...new Set([...current.tags, ...extractTagsFromText(hydratedText)])].slice(0, 6)
      }
    }
  }

  const concurrency = Math.min(HYDRATE_CONCURRENCY, candidates.length)
  await Promise.all(Array.from({ length: concurrency }, () => worker()))

  return droppedIndices.size > 0
    ? items.filter((_, idx) => !droppedIndices.has(idx))
    : items
}

/** 无号模式下检索 X 推文：博主库（单作者上限 3） -> 免费搜索索引（可选） -> 内置网页多视角 Fan-out -> FxEmbed 详情回水。 */
export async function runXChannelAccountFree(params: {
  plan: KeywordSearchPlan
  keywords?: string[]
  timeRange: KeywordSearchTimeRange
  db?: Db
  xSearchApi?: XSearchApiConfigService
  resolvedModelConfig?: ResolvedModelConfig | null
  signal?: AbortSignal
  llmWebSearchFn?: typeof llmWebSearchProvider.search
  htmlFallbackSearchFn?: typeof htmlEnginesProvider.search
  freeIndexSearchFn?: typeof searchFreeIndex
  hydrateTweetFn?: typeof fetchFxEmbedTweetSummary
  networkBudgetMs?: number
}): Promise<{
  stat: KeywordSearchChannelStat
  items: KeywordSearchItem[]
  xStatus: KeywordSearchXStatus
  warnings: string[]
}> {
  const {
    plan,
    keywords = [],
    timeRange,
    db,
    xSearchApi,
    resolvedModelConfig,
    signal,
    llmWebSearchFn = llmWebSearchProvider.search.bind(llmWebSearchProvider),
    htmlFallbackSearchFn = htmlEnginesProvider.search.bind(htmlEnginesProvider),
    freeIndexSearchFn = searchFreeIndex
  } = params

  const shouldHydrate = Boolean(params.hydrateTweetFn) || process.env.NODE_ENV !== 'test'
  const allowHtmlFallback = Boolean(params.htmlFallbackSearchFn) || process.env.NODE_ENV !== 'test'
  const hydrateFn = params.hydrateTweetFn ?? fetchFxEmbedTweetSummary
  const totalBudgetMs = Math.min(10_000, Math.max(100, params.networkBudgetMs ?? X_NETWORK_BUDGET_MS))
  const startedAt = Date.now()
  const remainingBudgetMs = (): number => Math.max(0, totalBudgetMs - (Date.now() - startedAt))

  const runWithinBudget = async <T>(
    maxStepMs: number,
    work: (stepSignal: AbortSignal) => Promise<T>
  ): Promise<T> => {
    const remaining = remainingBudgetMs()
    if (remaining < MIN_STEP_BUDGET_MS) {
      throw new Error('X 网络补搜超出时间预算')
    }
    const stepMs = Math.min(maxStepMs, remaining)
    const stepTimer = AbortSignal.timeout(stepMs)
    const stepSignal = signal ? AbortSignal.any([signal, stepTimer]) : stepTimer
    let hardTimer: ReturnType<typeof setTimeout> | undefined
    try {
      const pending = work(stepSignal)
      pending.catch(() => undefined)
      return await Promise.race([
        pending,
        new Promise<never>((_, reject) => {
          hardTimer = setTimeout(() => {
            reject(new Error(`请求超时 (${stepMs}ms)`))
          }, stepMs + 80)
        })
      ])
    } finally {
      if (hardTimer) clearTimeout(hardTimer)
    }
  }

  const warnings: string[] = []
  let items = queryLocalBloggerPool(db, timeRange, keywords)
  const seenUrls = new Set(items.map((item) => item.url))
  const usedLocalPool = items.length > 0
  let usedFreeIndex = false
  let usedWebFallback = false

  const ingestHits = (hits: FreeIndexSearchHit[], sourceName: string): number => {
    let added = 0
    for (const hit of hits) {
      if (!/^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\//i.test(hit.url)) continue
      if (/\/i\/trending\//i.test(hit.url)) continue
      const url = normalizeXStatusUrl(hit.url)
      if (seenUrls.has(url)) continue
      const combined = cleanText(`${hit.title} ${hit.snippet}`)
      if (isHardNoise(combined) || combined.length < 8) continue
      if (keywords.length > 0 && !matchesQueryRelevance(`${combined} ${url}`, keywords).relevant) {
        continue
      }
      const authorMatch = url.match(/x\.com\/([A-Za-z0-9_]{1,30})\/status\//i)
      const author =
        authorMatch?.[1] && authorMatch[1].toLowerCase() !== 'i' ? authorMatch[1] : null
      seenUrls.add(url)
      added += 1
      items.push({
        id: makeItemId('x', url),
        channel: 'x',
        sourceName,
        region: 'overseas',
        title: cleanText(hit.title),
        zhBrief: null,
        summary: cleanText(hit.snippet).slice(0, 320),
        url,
        author,
        publishedAt: hit.publishedAt ?? null,
        metrics: {},
        isAdOrReseller: isResellerOrAd(combined),
        tags: extractTagsFromText(combined)
      })
      if (items.length >= MAX_X_TOTAL) break
    }
    return added
  }

  const fanoutQueries = buildXFanoutQueries(plan, keywords)
  const apiCfg = xSearchApi?.resolve()
  const indexConfigured = Boolean(
    apiCfg &&
      apiCfg.indexProvider !== 'none' &&
      (apiCfg.indexProvider === 'searxng'
        ? Boolean(apiCfg.searxngBaseUrl)
        : Boolean(apiCfg.indexApiKey))
  )

  if (
    indexConfigured &&
    apiCfg &&
    fanoutQueries.length > 0 &&
    !signal?.aborted &&
    remainingBudgetMs() >= MIN_STEP_BUDGET_MS
  ) {
    const provider = apiCfg.indexProvider as Exclude<XFreeIndexProvider, 'none'>
    const indexQueries = fanoutQueries.slice(0, 3)
    const settled = await Promise.allSettled(
      indexQueries.map((q) =>
        runWithinBudget(EXTERNAL_WEB_TIMEOUT_MS, (stepSignal) =>
          freeIndexSearchFn({
            provider,
            query: q,
            apiKey: apiCfg.indexApiKey,
            searxngBaseUrl: apiCfg.searxngBaseUrl,
            timeRange,
            limit: 10,
            signal: stepSignal
          })
        )
      )
    )
    let indexAdded = 0
    const indexErrs: string[] = []
    for (const res of settled) {
      if (res.status === 'fulfilled') {
        indexAdded += ingestHits(res.value, 'X · 免费索引')
      } else if (!signal?.aborted) {
        indexErrs.push(res.reason instanceof Error ? res.reason.message : '请求异常')
      }
    }
    if (indexAdded > 0) usedFreeIndex = true
    else if (indexErrs.length === indexQueries.length && indexErrs[0]) {
      warnings.push(`免费 X 索引异常：${indexErrs[0]}`)
    }
  }

  const uniqueAuthors = new Set(items.map((item) => (item.author || item.url).toLowerCase()))
  const needsWebFallback = (!usedFreeIndex && items.length < 8) || uniqueAuthors.size < 3
  let gatewayFailed = false
  let gatewayFailMessage: string | null = null
  if (
    needsWebFallback &&
    resolvedModelConfig &&
    llmWebSearchProvider.isAvailable(resolvedModelConfig) &&
    !signal?.aborted &&
    remainingBudgetMs() >= MIN_STEP_BUDGET_MS
  ) {
    let webAdded = 0
    for (const query of fanoutQueries.slice(0, 2)) {
      if (
        webAdded >= 4 ||
        items.length >= MAX_X_TOTAL ||
        signal?.aborted ||
        remainingBudgetMs() < MIN_STEP_BUDGET_MS
      ) {
        break
      }
      try {
        const hits = await runWithinBudget(EXTERNAL_WEB_TIMEOUT_MS, (stepSignal) =>
          llmWebSearchFn(query, {
            limit: 10,
            signal: stepSignal,
            config: resolvedModelConfig
          })
        )
        const addedNow = ingestHits(hits, 'X · 网页补搜')
        if (addedNow > 0) {
          usedWebFallback = true
          webAdded += addedNow
        }
      } catch (err) {
        if (!signal?.aborted) {
          gatewayFailed = true
          const rawMsg = err instanceof Error ? err.message : '请求超时'
          gatewayFailMessage = /fetch failed|ECONNREFUSED/i.test(rawMsg)
            ? '本地模型网关未连接（跳过网关网页补搜）'
            : `X 网页补搜失败：${rawMsg}`
          break
        }
      }
    }
  }

  if (
    allowHtmlFallback &&
    needsWebFallback &&
    !usedWebFallback &&
    fanoutQueries.length > 0 &&
    !signal?.aborted &&
    remainingBudgetMs() >= MIN_STEP_BUDGET_MS
  ) {
    try {
      const htmlHits = await runWithinBudget(HTML_FALLBACK_TIMEOUT_MS, (stepSignal) =>
        htmlFallbackSearchFn(fanoutQueries[0]!, {
          limit: 8,
          signal: stepSignal,
          config: resolvedModelConfig ?? null
        })
      )
      const addedHtml = ingestHits(htmlHits, 'X · 网页补搜')
      if (addedHtml > 0) {
        usedWebFallback = true
      }
    } catch {
      // 公开 HTML 引擎降级失败时静默保留本地库结果
    }
  }

  if (gatewayFailed && !usedWebFallback && gatewayFailMessage) {
    warnings.push(gatewayFailMessage)
  }

  if (
    shouldHydrate &&
    items.length > 0 &&
    !signal?.aborted &&
    remainingBudgetMs() >= MIN_STEP_BUDGET_MS
  ) {
    items = await runWithinBudget(HYDRATE_BUDGET_MS, (stepSignal) =>
      hydrateDiscoveredTweetItems(items, hydrateFn, stepSignal, keywords)
    ).catch(() => items)
  }
  items = items.slice(0, MAX_X_TOTAL)

  const sourcesUsed: string[] = []
  if (usedLocalPool) sourcesUsed.push('关注博主库')
  if (usedFreeIndex) sourcesUsed.push('免费索引')
  if (usedWebFallback) sourcesUsed.push('网页补搜')

  const message =
    items.length > 0
      ? `无号模式 · 已通过 ${sourcesUsed.join(' + ')} 召回 X`
      : '无号模式暂未命中相关推文（建议在设置中配置 Serper/Brave/Tavily 免费索引或「关注博主」刷新全部博主）'

  return {
    stat: {
      channel: 'x',
      label: CHANNEL_LABELS.x,
      status: items.length > 0 ? 'ok' : 'empty',
      count: items.length,
      message
    },
    items,
    xStatus: 'ok',
    warnings
  }
}
