import { isDeepSeekWebSearchModel } from '../../llm/client.js'
import type { ResolvedModelConfig } from '../../model-config/service.js'
import { extractJson } from '../parser.js'
import type { SearchHit, SearchProvider } from './types.js'

const SEARCH_TIMEOUT_MS = 45_000
const MAX_LIMIT = 10

/** 词典、字源类站点对事实核查无证据价值，命中后直接丢弃。 */
const DICT_HOSTS = ['baike.baidu.com', 'hanyu.baidu.com', 'dict.baidu.com', 'zdic.net']

/** 记忆返回 400/422 拒绝内置 `web_search` 的网关+模型组合，避免后续域反复试错超时。 */
const unsupportedGatewayKeys = new Set<string>()
/** 记忆连接失败/5xx 的离线网关冷却期（90 秒），避免多通道并发重复等待超时。 */
const UNREACHABLE_COOLDOWN_MS = 90_000
const unreachableGatewayUntil = new Map<string, number>()

export function resetUnsupportedGatewayCacheForTests(): void {
  unsupportedGatewayKeys.clear()
  unreachableGatewayUntil.clear()
}

function gatewayCacheKey(config: Pick<ResolvedModelConfig, 'baseUrl' | 'model'>): string {
  return `${config.baseUrl.replace(/\/+$/, '').toLowerCase()}::${config.model.trim().toLowerCase()}`
}

function isGatewayInCooldown(baseUrl: string): boolean {
  const key = baseUrl.replace(/\/+$/, '').toLowerCase()
  const until = unreachableGatewayUntil.get(key)
  if (!until) return false
  if (Date.now() >= until) {
    unreachableGatewayUntil.delete(key)
    return false
  }
  return true
}

function markGatewayUnreachable(baseUrl: string): void {
  const key = baseUrl.replace(/\/+$/, '').toLowerCase()
  unreachableGatewayUntil.set(key, Date.now() + UNREACHABLE_COOLDOWN_MS)
}

function isLoopbackBaseUrl(baseUrl: string): boolean {
  try {
    const host = new URL(baseUrl).hostname.replace(/^\[|\]$/g, '').toLowerCase()
    return host === '127.0.0.1' || host === 'localhost' || host === '::1'
  } catch {
    return false
  }
}

const gatewayQueues = new Map<string, { active: number; waiters: Array<() => void> }>()

/** 本地回环网关同一时间仅放行 1 个内置联网请求，防止多通道并发互相拖超时。 */
function acquireGatewaySlot(baseUrl: string, signal?: AbortSignal): Promise<() => void> {
  const key = baseUrl.replace(/\/+$/, '').toLowerCase()
  const limit = isLoopbackBaseUrl(baseUrl) ? 1 : 2
  let state = gatewayQueues.get(key)
  if (!state) {
    state = { active: 0, waiters: [] }
    gatewayQueues.set(key, state)
  }

  const makeRelease = (): (() => void) => {
    let released = false
    return () => {
      if (released) return
      released = true
      const current = gatewayQueues.get(key)
      if (!current) return
      current.active = Math.max(0, current.active - 1)
      while (current.active < limit && current.waiters.length > 0) {
        const next = current.waiters.shift()!
        current.active += 1
        next()
      }
    }
  }

  if (signal?.aborted) {
    return Promise.reject(signal.reason instanceof Error ? signal.reason : new Error('请求已取消'))
  }

  if (state.waiters.length === 0 && state.active < limit) {
    state.active += 1
    return Promise.resolve(makeRelease())
  }

  return new Promise<() => void>((resolve, reject) => {
    const wake = () => {
      if (signal) signal.removeEventListener('abort', onAbort)
      resolve(makeRelease())
    }
    const onAbort = () => {
      const idx = state.waiters.indexOf(wake)
      if (idx !== -1) state.waiters.splice(idx, 1)
      reject(signal?.reason instanceof Error ? signal.reason : new Error('请求已取消'))
    }
    if (signal) signal.addEventListener('abort', onAbort, { once: true })
    state.waiters.push(wake)
  })
}

function hostMatches(hostname: string, rule: string): boolean {
  if (rule === 'x.com' && (hostname === 'twitter.com' || hostname.endsWith('.twitter.com'))) {
    return true
  }
  if (rule === 'twitter.com' && (hostname === 'x.com' || hostname.endsWith('.x.com'))) {
    return true
  }
  return hostname === rule || hostname.endsWith(`.${rule}`)
}

function parseSiteRules(query: string): string[] {
  return [...query.matchAll(/site:(?:https?:\/\/)?([a-z0-9.-]+)/gi)].map((match) =>
    match[1]!.toLowerCase()
  )
}

function normalizeDate(value: unknown): string | null {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text || text.toLowerCase() === 'null') return null
  const match = text.match(/^(\d{4}-\d{2}-\d{2})/)
  return match?.[1] ?? text.slice(0, 19)
}

function buildSearchPrompt(safeLimit: number): string {
  return `Search the web for the user's exact query (respecting any site: filters if present) and output STRICT JSON only, no markdown fences: {"hits":[{"title":"...","url":"https://...","snippet":"<=180 chars factual summary","sourceName":"publisher/site","publishedAt":"YYYY-MM-DD or null"}]}. Include up to ${safeLimit} real verifiable URLs found by web_search. Never invent URLs or facts.`
}

function extractSseContent(rawSse: string): string {
  let content = ''
  for (const rawLine of rawSse.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line.startsWith('data:')) continue
    const data = line.slice(5).trim()
    if (!data || data === '[DONE]') continue
    try {
      const parsed = JSON.parse(data) as {
        choices?: Array<{ delta?: { content?: unknown }; message?: { content?: unknown } }>
      }
      const delta = parsed.choices?.[0]?.delta?.content
      const msg = parsed.choices?.[0]?.message?.content
      if (typeof delta === 'string') content += delta
      else if (typeof msg === 'string') content += msg
    } catch {
      // 忽略单行分片解析异常
    }
  }
  return content
}

async function readWebSearchContent(response: Response): Promise<string> {
  const contentType = response.headers.get('content-type')?.toLowerCase() ?? ''
  if (!contentType.includes('text/event-stream') || !response.body) {
    const raw = await response.text()
    if (raw.trimStart().startsWith('data:')) return extractSseContent(raw)
    try {
      const body = JSON.parse(raw) as {
        choices?: Array<{ message?: { content?: unknown } }>
      } | null
      return typeof body?.choices?.[0]?.message?.content === 'string'
        ? body.choices[0].message.content
        : ''
    } catch {
      return ''
    }
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let content = ''
  const MAX_SSE_CHARS = 512_000

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lastNl = buffer.lastIndexOf('\n')
      if (lastNl !== -1) {
        content += extractSseContent(buffer.slice(0, lastNl + 1))
        buffer = buffer.slice(lastNl + 1)
      }
      if (content.length >= MAX_SSE_CHARS || buffer.length >= MAX_SSE_CHARS) {
        await reader.cancel().catch(() => undefined)
        break
      }
    }
    buffer += decoder.decode()
    if (buffer.trim() && content.length < MAX_SSE_CHARS) {
      content += extractSseContent(buffer)
    }
  } finally {
    reader.releaseLock()
  }
  return content.slice(0, MAX_SSE_CHARS)
}

function parseHits(rawContent: string, query: string, limit: number): SearchHit[] {
  const parsed = extractJson(rawContent)
  const record = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
  const rawHits = Array.isArray(record?.hits) ? record.hits : []

  const sites = parseSiteRules(query)
  const seenUrls = new Set<string>()
  const hits: SearchHit[] = []

  for (const entry of rawHits) {
    const item = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : null
    if (!item) continue

    const rawUrl = typeof item.url === 'string' ? item.url.trim() : ''
    if (!/^https?:\/\//i.test(rawUrl)) continue

    let parsedUrl: URL
    try {
      parsedUrl = new URL(rawUrl)
    } catch {
      continue
    }
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') continue

    const hostname = parsedUrl.hostname.toLowerCase()
    if (DICT_HOSTS.some((rule) => hostMatches(hostname, rule))) continue
    if (sites.length > 0 && !sites.some((rule) => hostMatches(hostname, rule))) continue

    if (seenUrls.has(parsedUrl.href)) continue
    seenUrls.add(parsedUrl.href)

    const sourceName =
      (typeof item.sourceName === 'string' ? item.sourceName.trim() : '') ||
      hostname.replace(/^www\./, '') ||
      hostname
    const title = (typeof item.title === 'string' ? item.title.trim() : '') || sourceName || rawUrl
    const snippet = typeof item.snippet === 'string' ? item.snippet.trim() : ''

    hits.push({
      title,
      url: rawUrl,
      snippet,
      sourceName,
      publishedAt: normalizeDate(item.publishedAt)
    })

    if (hits.length >= limit) break
  }

  return hits
}

/** 网关内置搜索路径：通过 `tools: [{ type: 'web_search' }]` 调用 DeepSeek 类模型联网能力。 */
export const llmWebSearchProvider: SearchProvider = {
  id: 'llm-web-search',
  requiresKey: true,
  isAvailable(config) {
    return Boolean(
      config &&
      isDeepSeekWebSearchModel(config) &&
      !unsupportedGatewayKeys.has(gatewayCacheKey(config)) &&
      !isGatewayInCooldown(config.baseUrl)
    )
  },
  async search(query, { limit, signal, config }) {
    if (!config || !config.apiKey || !isDeepSeekWebSearchModel(config)) return []
    if (unsupportedGatewayKeys.has(gatewayCacheKey(config))) return []
    if (isGatewayInCooldown(config.baseUrl)) return []

    const trimmedQuery = query.trim()
    if (!trimmedQuery) return []

    const safeLimit = Math.min(Math.max(Math.floor(limit) || 1, 1), MAX_LIMIT)
    const baseUrl = config.baseUrl.replace(/\/+$/, '')
    const release = await acquireGatewaySlot(baseUrl, signal)

    try {
      // 排队唤醒后二次检查熔断状态，防止首个请求失败后排队通道雪崩重试
      if (unsupportedGatewayKeys.has(gatewayCacheKey(config)) || isGatewayInCooldown(baseUrl)) {
        return []
      }

      const fetchSignal = signal
        ? AbortSignal.any([signal, AbortSignal.timeout(SEARCH_TIMEOUT_MS)])
        : AbortSignal.timeout(SEARCH_TIMEOUT_MS)

      let response: Response
      try {
        response = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${config.apiKey}`
          },
          body: JSON.stringify({
            model: config.model,
            messages: [
              { role: 'system', content: buildSearchPrompt(safeLimit) },
              { role: 'user', content: trimmedQuery }
            ],
            stream: true,
            temperature: 0.1,
            tools: [{ type: 'web_search' }]
          }),
          signal: fetchSignal
        })
      } catch (err) {
        if (!signal?.aborted) {
          markGatewayUnreachable(baseUrl)
        }
        throw err
      }

      if (response.status === 400 || response.status === 422) {
        unsupportedGatewayKeys.add(gatewayCacheKey(config))
        await response.body?.cancel().catch(() => undefined)
        throw new Error(`网关模型不支持内置联网搜索（HTTP ${response.status}）`)
      }

      if (response.status >= 502 && response.status <= 504) {
        markGatewayUnreachable(baseUrl)
        await response.body?.cancel().catch(() => undefined)
        throw new Error(`网关联网搜索不可用（HTTP ${response.status}）`)
      }

      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined)
        throw new Error(`网关联网搜索失败（HTTP ${response.status}）`)
      }

      let content: string
      try {
        content = await readWebSearchContent(response)
      } catch (err) {
        if (!signal?.aborted) {
          markGatewayUnreachable(baseUrl)
        }
        throw err
      }
      if (!content.trim()) return []

      return parseHits(content, trimmedQuery, safeLimit)
    } finally {
      release()
    }
  }
}
