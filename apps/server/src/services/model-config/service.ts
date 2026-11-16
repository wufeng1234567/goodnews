import type {
  ModelConfigInput,
  ModelConfigPublic,
  ModelProvider,
  ModelTestResult
} from '@goodnews/contracts'
import type { SettingsRepository } from '../../infra/db/repositories/settings-repository.js'
import { maskSecret, type SecretBox } from '../credentials/crypto.js'

const SETTINGS_KEY = 'model_config'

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
    const stored = this.stored()
    return {
      provider: stored?.provider ?? this.defaults.provider,
      baseUrl: trimBaseUrl(stored?.baseUrl ?? this.defaults.baseUrl),
      model: stored?.model ?? this.defaults.model,
      apiKey: this.resolveApiKey(stored)
    }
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
