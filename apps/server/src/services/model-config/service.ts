import type {
  AvailableModelItem,
  AvailableModelsResponse,
  ModelConfigInput,
  ModelConfigPublic,
  ModelProvider,
  ModelTestResult
} from '@goodnews/contracts'
import type { SettingsRepository } from '../../infra/db/repositories/settings-repository.js'
import { maskSecret, type SecretBox } from '../credentials/crypto.js'
import { isDeepSeekWebSearchModel } from '../llm/client.js'

const SETTINGS_KEY = 'model_config'
const PROFILE_KEY = 'model_profile_active'

export type ModelProfileId = 'local' | 'deepseek' | 'custom'

export type ModelProfile = {
  id: 'local' | 'deepseek'
  label: string
  model: string
  baseUrl: string
  available: boolean
}

const LOCAL_PROFILE = {
  id: 'local' as const,
  label: '本地模型',
  provider: 'openai-compatible' as ModelProvider,
  baseUrl: 'http://127.0.0.1:3425/v1',
  model: 'workbuddy/deepseek-v4.1-flash',
  apiKey: 'local'
}

const DEEPSEEK_PROFILE = {
  id: 'deepseek' as const,
  label: 'DeepSeek 官方',
  provider: 'deepseek' as ModelProvider,
  baseUrl: 'https://api.deepseek.com',
  model: 'deepseek-flash'
}

type StoredConfig = {
  provider: ModelProvider
  baseUrl: string
  model: string
  apiKeyEncrypted?: string
}

export type ModelDefaults = {
  provider: ModelProvider
  baseUrl: string
  model: string
  apiKey?: string
}

export type ResolvedModelConfig = {
  provider: ModelProvider
  baseUrl: string
  model: string
  apiKey: string | null
}

function trimBaseUrl(value: string): string {
  return value.replace(/\/+$/, '')
}

const MODEL_FLASH_RE = /flash|mini|haiku|lite/i
const MODEL_HIGH_COST_RE = /glm-5\.4|opus|\bo1\b|\bo3\b|pro-max/i

function parseModelMetadata(item: {
  id?: string
  input_modalities?: string[]
  modalities?: { input?: string[] }
}): AvailableModelItem | null {
  const id = typeof item.id === 'string' ? item.id.trim() : ''
  if (!id) return null
  const vision =
    (Array.isArray(item.input_modalities) && item.input_modalities.includes('image')) ||
    (Array.isArray(item.modalities?.input) && item.modalities.input.includes('image'))
  const webSearch = /deepseek/i.test(id)
  const costTier: AvailableModelItem['costTier'] = MODEL_FLASH_RE.test(id)
    ? 'flash'
    : MODEL_HIGH_COST_RE.test(id)
      ? 'high'
      : 'standard'
  return {
    id,
    label: id,
    ...(costTier === 'flash' ? { recommended: true } : {}),
    vision,
    webSearch,
    costTier
  }
}

export class ModelConfigService {
  constructor(
    private readonly repo: SettingsRepository,
    private readonly secretBox: SecretBox,
    private readonly defaults: ModelDefaults
  ) {}

  private stored(): StoredConfig | null {
    const row = this.repo.get(SETTINGS_KEY)
    if (!row) return null
    try {
      return JSON.parse(row.value_json) as StoredConfig
    } catch {
      return null
    }
  }

  private resolveApiKey(stored: StoredConfig | null): string | null {
    if (stored?.apiKeyEncrypted) {
      try {
        return this.secretBox.decrypt(stored.apiKeyEncrypted)
      } catch {
        return null
      }
    }
    return this.defaults.apiKey && this.defaults.apiKey.length > 0 ? this.defaults.apiKey : null
  }

  getPublic(): ModelConfigPublic {
    const profile = this.profileConfig()
    if (profile) {
      return {
        provider: profile.provider,
        baseUrl: profile.baseUrl,
        model: profile.model,
        hasApiKey: Boolean(profile.apiKey),
        apiKeyMasked: profile.apiKey ? maskSecret(profile.apiKey) : null
      }
    }

    const stored = this.stored()
    const provider = stored?.provider ?? this.defaults.provider
    const baseUrl = stored?.baseUrl ?? this.defaults.baseUrl
    const model = stored?.model ?? this.defaults.model
    const apiKey = this.resolveApiKey(stored)

    return {
      provider,
      baseUrl,
      model,
      hasApiKey: Boolean(apiKey),
      apiKeyMasked: apiKey ? maskSecret(apiKey) : null
    }
  }

  update(input: ModelConfigInput): ModelConfigPublic {
    this.repo.delete(PROFILE_KEY)
    const stored = this.stored()
    let apiKeyEncrypted = stored?.apiKeyEncrypted

    if (input.apiKey && input.apiKey.trim().length > 0 && !input.apiKey.includes('****')) {
      apiKeyEncrypted = this.secretBox.encrypt(input.apiKey.trim())
    }

    this.repo.set(
      SETTINGS_KEY,
      {
        provider: input.provider,
        baseUrl: trimBaseUrl(input.baseUrl),
        model: input.model,
        ...(apiKeyEncrypted === undefined ? {} : { apiKeyEncrypted })
      } satisfies StoredConfig,
      true
    )

    return this.getPublic()
  }

  resolve(): ResolvedModelConfig {
    const profile = this.profileConfig()
    if (profile) return profile

    const stored = this.stored()
    return {
      provider: stored?.provider ?? this.defaults.provider,
      baseUrl: trimBaseUrl(stored?.baseUrl ?? this.defaults.baseUrl),
      model: stored?.model ?? this.defaults.model,
      apiKey: this.resolveApiKey(stored)
    }
  }

  /** 当前选中的模型档案；未选择时为 custom，走原有 stored/env 配置。 */
  private activeProfileId(): ModelProfileId {
    const row = this.repo.get(PROFILE_KEY)
    if (!row) return 'custom'

    try {
      const parsed = JSON.parse(row.value_json) as { id?: string }
      return parsed.id === 'local' || parsed.id === 'deepseek' ? parsed.id : 'custom'
    } catch {
      return 'custom'
    }
  }

  private profileConfig(): ResolvedModelConfig | null {
    const id = this.activeProfileId()
    if (id === 'local') {
      return {
        provider: LOCAL_PROFILE.provider,
        baseUrl: LOCAL_PROFILE.baseUrl,
        model: LOCAL_PROFILE.model,
        apiKey: LOCAL_PROFILE.apiKey
      }
    }
    if (id === 'deepseek') {
      return {
        provider: DEEPSEEK_PROFILE.provider,
        baseUrl: DEEPSEEK_PROFILE.baseUrl,
        model: DEEPSEEK_PROFILE.model,
        apiKey: this.defaults.apiKey ?? null
      }
    }
    return null
  }

  getProfiles(): { active: ModelProfileId; profiles: ModelProfile[] } {
    return {
      active: this.activeProfileId(),
      profiles: [
        {
          id: 'local',
          label: LOCAL_PROFILE.label,
          model: LOCAL_PROFILE.model,
          baseUrl: LOCAL_PROFILE.baseUrl,
          available: true
        },
        {
          id: 'deepseek',
          label: DEEPSEEK_PROFILE.label,
          model: DEEPSEEK_PROFILE.model,
          baseUrl: DEEPSEEK_PROFILE.baseUrl,
          available: Boolean(this.defaults.apiKey)
        }
      ]
    }
  }

  activateProfile(id: string): { active: ModelProfileId; profiles: ModelProfile[] } {
    if (id !== 'local' && id !== 'deepseek') throw new Error('未知模型档案')
    this.repo.set(PROFILE_KEY, { id })
    return this.getProfiles()
  }

  async listAvailableModels(overrideBaseUrl?: string): Promise<AvailableModelsResponse> {
    const config = this.resolve()
    const baseUrl = trimBaseUrl(overrideBaseUrl?.trim() || config.baseUrl)
    if (!baseUrl) {
      return { models: [], error: '未配置 Base URL' }
    }
    const headers: Record<string, string> = config.apiKey
      ? { authorization: `Bearer ${config.apiKey}` }
      : {}

    try {
      const response = await fetch(`${baseUrl}/models`, {
        headers,
        signal: AbortSignal.timeout(6_000)
      })
      if (!response.ok) {
        return { models: [], error: `拉取模型失败：HTTP ${response.status}` }
      }
      const payload = (await response.json().catch(() => null)) as {
        data?: Array<{ id?: string; input_modalities?: string[]; modalities?: { input?: string[] } }>
      } | null
      const parsed = (payload?.data ?? [])
        .map(parseModelMetadata)
        .filter((item): item is AvailableModelItem => Boolean(item))
        .map((item) => ({
          ...item,
          webSearch: isDeepSeekWebSearchModel({
            baseUrl,
            model: item.id,
            apiKey: config.apiKey ?? 'local'
          })
        }))

      const tierRank = { flash: 0, standard: 1, high: 2 } as const
      parsed.sort((a, b) => {
        const diff = tierRank[a.costTier ?? 'standard'] - tierRank[b.costTier ?? 'standard']
        return diff !== 0 ? diff : a.id.localeCompare(b.id)
      })
      return { models: parsed }
    } catch (error) {
      return {
        models: [],
        error: `网关不可达：${error instanceof Error ? error.message : '网络错误'}`
      }
    }
  }

  async test(): Promise<ModelTestResult> {
    const config = this.resolve()
    if (!config.baseUrl) {
      return {
        ok: false,
        text: false,
        tools: false,
        vision: false,
        webSearch: false,
        message: '未配置 Base URL'
      }
    }
    if (!config.apiKey) {
      return {
        ok: false,
        text: false,
        tools: false,
        vision: false,
        webSearch: false,
        message: '未配置 API Key'
      }
    }

    const headers = {
      authorization: `Bearer ${config.apiKey}`,
      'content-type': 'application/json'
    }

    try {
      const modelsResponse = await fetch(`${config.baseUrl}/models`, {
        headers: { authorization: headers.authorization },
        signal: AbortSignal.timeout(8_000)
      })
      if (!modelsResponse.ok) {
        return {
          ok: false,
          text: false,
          tools: false,
          vision: false,
          webSearch: false,
          message: `连接失败：HTTP ${modelsResponse.status}`
        }
      }

      const modelsPayload = (await modelsResponse.json().catch(() => null)) as {
        data?: Array<{ id?: string; input_modalities?: string[]; modalities?: { input?: string[] } }>
      } | null
      const targetModel = modelsPayload?.data?.find((m) => m.id === config.model)
      const vision = Boolean(
        (Array.isArray(targetModel?.input_modalities) &&
          targetModel.input_modalities.includes('image')) ||
          (Array.isArray(targetModel?.modalities?.input) &&
            targetModel.modalities.input.includes('image'))
      )

      const toolProbeRes = await fetch(`${config.baseUrl}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: config.model,
          messages: [{ role: 'user', content: 'ping' }],
          max_tokens: 1,
          tools: [
            {
              type: 'function',
              function: {
                name: 'ping_tool',
                description: 'probe tool support',
                parameters: { type: 'object', properties: {} }
              }
            }
          ],
          tool_choice: 'auto'
        }),
        signal: AbortSignal.timeout(15_000)
      })

      let textOk = false
      let toolsOk = false
      if (toolProbeRes.ok) {
        textOk = true
        toolsOk = true
      } else if (toolProbeRes.status === 400 || toolProbeRes.status === 422) {
        const plainRes = await fetch(`${config.baseUrl}/chat/completions`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: config.model,
            messages: [{ role: 'user', content: 'ping' }],
            max_tokens: 1
          }),
          signal: AbortSignal.timeout(15_000)
        })
        if (!plainRes.ok) {
          return {
            ok: false,
            text: false,
            tools: false,
            vision,
            webSearch: false,
            message: `模型配置可连接，但文本调用失败：HTTP ${plainRes.status}`
          }
        }
        textOk = true
      } else {
        return {
          ok: false,
          text: false,
          tools: false,
          vision,
          webSearch: false,
          message: `模型配置可连接，但文本调用失败：HTTP ${toolProbeRes.status}`
        }
      }

      let webSearchOk = false
      if (isDeepSeekWebSearchModel(config)) {
        try {
          const webRes = await fetch(`${config.baseUrl}/chat/completions`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              model: config.model,
              messages: [{ role: 'user', content: 'ping' }],
              max_tokens: 1,
              tools: [{ type: 'web_search' }]
            }),
            signal: AbortSignal.timeout(10_000)
          })
          webSearchOk = webRes.ok
        } catch {
          webSearchOk = false
        }
      }

      const summaryParts = [
        '文本可用',
        toolsOk ? '工具调用可用' : '工具调用不支持',
        vision ? '视觉可用' : '纯文本',
        webSearchOk ? '原生联网可用' : '原生联网不支持（将自动走检索链）'
      ]

      return {
        ok: textOk,
        text: textOk,
        tools: toolsOk,
        vision,
        webSearch: webSearchOk,
        message: summaryParts.join(' · ')
      }
    } catch (error) {
      return {
        ok: false,
        text: false,
        tools: false,
        vision: false,
        webSearch: false,
        message: `网络错误：${error instanceof Error ? error.message : '未知错误'}`
      }
    }
  }
}
