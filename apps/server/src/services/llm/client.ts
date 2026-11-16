import type { ModelConfigService } from '../model-config/service.js'

export type LlmMessage = {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export type LlmChunk = {
  reasoning?: string
  content?: string
}

type StreamDelta = {
  reasoning_content?: unknown
  content?: unknown
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

/**
 * OpenAI-compatible 流式客户端。
 * 同时解析 `reasoning_content`（DeepSeek reasoner 等）与 `content`，
 * 供上层把“深度思考”和“正式回复”分开推送。
 */
export class LlmClient {
  constructor(private readonly config: ModelConfigService) {}

  hasApiKey(): boolean {
    return this.config.getPublic().hasApiKey
  }

  modelName(): string {
    return this.config.resolve().model
  }

  /** 非流式调用：收集完整正文，用于结构化抽取与诊断卡文案。 */
  async complete(messages: LlmMessage[], signal?: AbortSignal): Promise<string> {
    let text = ''
    for await (const chunk of this.stream(messages, signal)) {
      if (chunk.content) text += chunk.content
    }
    return text
  }

  async *stream(messages: LlmMessage[], signal?: AbortSignal): AsyncGenerator<LlmChunk> {
    const cfg = this.config.resolve()
    if (!cfg.baseUrl || !cfg.apiKey) {
      throw Object.assign(new Error('模型未配置：请到设置页填写 Base URL 与 API Key'), {
        code: 'MODEL_ERROR'
      })
    }

    let response: Response
    try {
      response = await fetch(`${cfg.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${cfg.apiKey}`
        },
        body: JSON.stringify({
          model: cfg.model,
          messages,
          stream: true,
          temperature: 0.3
        }),
        ...(signal ? { signal } : {})
      })
    } catch (error) {
      throw Object.assign(
        new Error(`模型请求失败：${error instanceof Error ? error.message : '网络错误'}`),
        { code: 'MODEL_ERROR' }
      )
    }

    if (!response.ok || !response.body) {
      throw Object.assign(new Error(`模型调用失败：HTTP ${response.status}`), {
        code: 'MODEL_ERROR'
      })
    }

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''

    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      buffer += decoder.decode(value, { stream: true })

      let newline = buffer.indexOf('\n')
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim()
        buffer = buffer.slice(newline + 1)
        newline = buffer.indexOf('\n')

        if (!line.startsWith('data:')) continue
        const data = line.slice(5).trim()
        if (data === '[DONE]') return

        try {
          const payload = JSON.parse(data) as {
            choices?: Array<{ delta?: StreamDelta }>
          }
          const delta = payload.choices?.[0]?.delta ?? {}
          const reasoning = asString(delta.reasoning_content)
          const content = asString(delta.content)
          if (reasoning || content) {
            yield {
              ...(reasoning ? { reasoning } : {}),
              ...(content ? { content } : {})
            }
          }
        } catch {
          // 忽略心跳/不完整行
        }
      }
    }
  }
}