import type {
  XFreeIndexProvider,
  XSearchConfigInput,
  XSearchConfigPublic,
  XSearchTestResult
} from '@goodnews/contracts'
import type { SettingsRepository } from '../../infra/db/repositories/settings-repository.js'
import { maskSecret, type SecretBox } from '../credentials/crypto.js'
import { searchFreeIndex } from './free-index-search.js'
import { fetchFxEmbedProfileTweets } from './fxembed.js'

const SETTINGS_KEY = 'x_search_api_config'
const DEFAULT_SEARXNG_URL = 'http://127.0.0.1:8888'

type StoredXSearchConfig = {
  allowLocalCookieFallback: boolean
  indexProvider: XFreeIndexProvider
  indexApiKeyEncrypted: string | null
  searxngBaseUrl: string
}

export type ResolvedXSearchApiConfig = {
  allowLocalCookieFallback: boolean
  indexProvider: XFreeIndexProvider
  indexApiKey: string | null
  searxngBaseUrl: string
}

function normalizeProvider(val: unknown): XFreeIndexProvider {
  if (val === 'serper' || val === 'brave' || val === 'tavily' || val === 'searxng') {
    return val
  }
  return 'none'
}

/** 管理 X 免登录采集、免费层搜索索引（Serper / Brave / Tavily / SearXNG）与可选本地 Cookie 兜底配置。 */
export class XSearchApiConfigService {
  constructor(
    private readonly repo: SettingsRepository,
    private readonly secretBox: SecretBox
  ) {}

  private stored(): { data: StoredXSearchConfig | null; updatedAt: string | null } {
    const row = this.repo.get(SETTINGS_KEY)
    if (!row) return { data: null, updatedAt: null }
    try {
      const parsed = JSON.parse(row.value_json) as Partial<StoredXSearchConfig>
      return {
        data: {
          allowLocalCookieFallback: parsed.allowLocalCookieFallback === true,
          indexProvider: normalizeProvider(parsed.indexProvider),
          indexApiKeyEncrypted:
            typeof parsed.indexApiKeyEncrypted === 'string' && parsed.indexApiKeyEncrypted.trim()
              ? parsed.indexApiKeyEncrypted
              : null,
          searxngBaseUrl:
            typeof parsed.searxngBaseUrl === 'string' && parsed.searxngBaseUrl.trim()
              ? parsed.searxngBaseUrl.trim().replace(/\/+$/, '')
              : DEFAULT_SEARXNG_URL
        },
        updatedAt: row.updated_at
      }
    } catch {
      return { data: null, updatedAt: row.updated_at }
    }
  }

  private decryptKey(encrypted: string | null): string | null {
    if (!encrypted) return null
    try {
      const plain = this.secretBox.decrypt(encrypted).trim()
      return plain || null
    } catch {
      return null
    }
  }

  getPublic(): XSearchConfigPublic {
    const { data, updatedAt } = this.stored()
    const keyPlain = this.decryptKey(data?.indexApiKeyEncrypted ?? null)
    return {
      mode: 'zero_login',
      indexProvider: data?.indexProvider ?? 'none',
      hasIndexApiKey: Boolean(keyPlain),
      indexApiKeyMasked: keyPlain ? maskSecret(keyPlain) : null,
      searxngBaseUrl: data?.searxngBaseUrl ?? DEFAULT_SEARXNG_URL,
      allowLocalCookieFallback: data?.allowLocalCookieFallback === true,
      updatedAt
    }
  }

  resolve(): ResolvedXSearchApiConfig {
    const { data } = this.stored()
    return {
      allowLocalCookieFallback: data?.allowLocalCookieFallback === true,
      indexProvider: data?.indexProvider ?? 'none',
      indexApiKey: this.decryptKey(data?.indexApiKeyEncrypted ?? null),
      searxngBaseUrl: data?.searxngBaseUrl ?? DEFAULT_SEARXNG_URL
    }
  }

  update(input: XSearchConfigInput): XSearchConfigPublic {
    const prev = this.stored().data
    const nextProvider =
      input.indexProvider !== undefined
        ? normalizeProvider(input.indexProvider)
        : (prev?.indexProvider ?? 'none')

    let nextKeyEncrypted = prev?.indexApiKeyEncrypted ?? null
    if (input.clearIndexApiKey === true) {
      nextKeyEncrypted = null
    } else if (typeof input.indexApiKey === 'string') {
      const trimmed = input.indexApiKey.trim()
      if (trimmed && !trimmed.includes('****')) {
        nextKeyEncrypted = this.secretBox.encrypt(trimmed)
      }
    }

    let nextSearxngUrl = prev?.searxngBaseUrl ?? DEFAULT_SEARXNG_URL
    if (input.searxngBaseUrl !== undefined) {
      const cleaned = input.searxngBaseUrl.trim().replace(/\/+$/, '')
      if (cleaned) {
        if (!/^https?:\/\/\S+$/i.test(cleaned)) {
          throw Object.assign(new Error('SearXNG 地址必须以 http:// 或 https:// 开头'), {
            code: 'INVALID_ARGUMENT',
            statusCode: 400
          })
        }
        nextSearxngUrl = cleaned
      }
    }

    const nextAllowCookie =
      input.allowLocalCookieFallback !== undefined
        ? input.allowLocalCookieFallback === true
        : (prev?.allowLocalCookieFallback === true)

    const next: StoredXSearchConfig = {
      allowLocalCookieFallback: nextAllowCookie,
      indexProvider: nextProvider,
      indexApiKeyEncrypted: nextKeyEncrypted,
      searxngBaseUrl: nextSearxngUrl
    }
    this.repo.set(SETTINGS_KEY, next, Boolean(nextKeyEncrypted))
    return this.getPublic()
  }

  async test(): Promise<XSearchTestResult> {
    const resolved = this.resolve()
    let fxCount = 0
    try {
      const sample = await fetchFxEmbedProfileTweets('OpenAI', { count: 5 })
      fxCount = sample.length
      if (fxCount === 0) {
        return {
          ok: false,
          message: 'FxEmbed 免费镜像暂时返回空数据，请检查代理或稍后重试'
        }
      }
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : 'FxEmbed 免费镜像探测失败'
      }
    }

    const indexReady =
      resolved.indexProvider === 'searxng'
        ? Boolean(resolved.searxngBaseUrl)
        : resolved.indexProvider !== 'none' && Boolean(resolved.indexApiKey)

    if (!indexReady) {
      return {
        ok: true,
        sampleCount: fxCount,
        message: `FxEmbed v2 免登录连通正常（返回 @OpenAI ${fxCount} 条）；尚未配置免费搜索索引`
      }
    }

    try {
      const hits = await searchFreeIndex({
        provider: resolved.indexProvider as Exclude<XFreeIndexProvider, 'none'>,
        query: 'site:x.com/status OpenAI',
        apiKey: resolved.indexApiKey,
        searxngBaseUrl: resolved.searxngBaseUrl,
        timeRange: '30d',
        limit: 5
      })
      return {
        ok: true,
        sampleCount: hits.length > 0 ? hits.length : fxCount,
        message: `FxEmbed(${fxCount}条) + ${resolved.indexProvider} 索引连通正常，探测返回 ${hits.length} 条链接`
      }
    } catch (err) {
      return {
        ok: false,
        sampleCount: fxCount,
        message: `FxEmbed 正常，但 ${resolved.indexProvider} 索引探测失败：${err instanceof Error ? err.message : '未知错误'}`
      }
    }
  }
}
