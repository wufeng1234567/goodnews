import type {
  ModelConfigInput,
  ModelConfigPublic,
  ModelProvider,
  ModelTestResult
} from '@goodnews/contracts'
import type { SettingsRepository } from '../../infra/db/repositories/settings-repository.js'
import { maskSecret, type SecretBox } from '../credentials/crypto.js'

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

  async test(): Promise<ModelTestResult> {
    const config = this.resolve()
    if (!config.baseUrl) {
      return { ok: false, text: false, tools: false, vision: false, message: '未配置 Base URL' }
    }
    if (!config.apiKey) {
      return { ok: false, text: false, tools: false, vision: false, message: '未配置 API Key' }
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
          message: `连接失败：HTTP ${modelsResponse.status}`
        }
      }

      const chatResponse = await fetch(`${config.baseUrl}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: config.model,
          messages: [{ role: 'user', content: 'ping' }],
          max_tokens: 1
        }),
        signal: AbortSignal.timeout(15_000)
      })

      if (!chatResponse.ok) {
        return {
          ok: false,
          text: false,
          tools: false,
          vision: false,
          message: `模型配置可连接，但文本调用失败：HTTP ${chatResponse.status}`
        }
      }

      return {
        ok: true,
        text: true,
        tools: false,
        vision: false,
        message: '文本能力可用；工具调用与视觉能力未探测，首次使用时确认'
      }
    } catch (error) {
      return {
        ok: false,
        text: false,
        tools: false,
        vision: false,
        message: `网络错误：${error instanceof Error ? error.message : '未知错误'}`
      }
    }
  }
}
