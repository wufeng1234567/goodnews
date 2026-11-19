import type { ModelConfigService } from '../model-config/service.js'

export type LlmToolDefinition = {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: Record<string, unknown>
  }
}

export type LlmToolCall = {
  id: string
  name: string
  arguments: string
}

export type LlmContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; imageUrl: string }

export type LlmMessage = {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | LlmContentPart[]
  toolCalls?: LlmToolCall[]
  toolCallId?: string
}

export type LlmChunk = {
  reasoning?: string
  content?: string
  toolCalls?: LlmToolCall[]
}

export type LlmStreamOptions = {
  tools?: LlmToolDefinition[]
  temperature?: number
}

type StreamToolCall = {
  index?: number
  id?: string
  function?: { name?: string; arguments?: string }
}

type StreamDelta = {
  reasoning_content?: unknown
  content?: unknown
  tool_calls?: StreamToolCall[]
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

export function toApiContent(
  content: string | LlmContentPart[]
): string | Array<Record<string, unknown>> {
  if (typeof content === 'string') return content
  return content.map((part) =>
    part.type === 'text'
      ? { type: 'text', text: part.text }
      : { type: 'image_url', image_url: { url: part.imageUrl } }
  )
}

export function toApiMessages(messages: LlmMessage[]): Array<Record<string, unknown>> {
  return messages.map((message) => {
    if (message.role === 'assistant' && message.toolCalls && message.toolCalls.length > 0) {
      return {
        role: 'assistant',
        content:
          typeof message.content === 'string'
            ? message.content || null
            : toApiContent(message.content),
        tool_calls: message.toolCalls.map((call) => ({
          id: call.id,
          type: 'function',
          function: { name: call.name, arguments: call.arguments }
        }))
      }
    }
    if (message.role === 'tool') {
      return {
        role: 'tool',
        tool_call_id: message.toolCallId ?? '',
        content: typeof message.content === 'string' ? message.content : ''
      }
    }
    return { role: message.role, content: toApiContent(message.content) }
  })
}

/**
 * OpenAI-compatible 流式客户端。
 * 解析 `reasoning_content`（DeepSeek 等）与 `content`，并支持 function calling：
 * 流结束前累积 `tool_calls` 增量，最后一次性 yield 完整调用列表。
 */
export class LlmClient {
  constructor(private readonly config: ModelConfigService) {}

  hasApiKey(): boolean {
    return this.config.getPublic().hasApiKey
  }

  modelName(): string {
    return this.config.resolve().model
  }

  private visionCache: { value: boolean; at: number } | null = null

  /**
   * 探测当前模型是否支持图片输入。
   * 读 OpenAI 兼容 `/models` 的 `input_modalities`；不支持或查询失败时返回 false。
   */
  async supportsVision(): Promise<boolean> {
    if (this.visionCache && Date.now() - this.visionCache.at < 300_000) {
      return this.visionCache.value
    }

    const cfg = this.config.resolve()
    if (!cfg.baseUrl || !cfg.apiKey) return false

    let value = false
    try {
      const response = await fetch(`${cfg.baseUrl}/models`, {
        headers: { authorization: `Bearer ${cfg.apiKey}` },
        signal: AbortSignal.timeout(5_000)
      })
      if (response.ok) {
        const payload = (await response.json()) as {
          data?: Array<{ id?: string; input_modalities?: string[] }>
        }
        const model = payload.data?.find((item) => item.id === cfg.model)
        value = Array.isArray(model?.input_modalities) && model.input_modalities.includes('image')
      }
    } catch {
      value = false
    }

    this.visionCache = { value, at: Date.now() }
    return value
  }

  /** 非流式调用：收集完整正文，用于结构化抽取与诊断卡文案。 */
  async complete(messages: LlmMessage[], signal?: AbortSignal): Promise<string> {
    let text = ''
    for await (const chunk of this.stream(messages, signal)) {
      if (chunk.content) text += chunk.content
    }
    return text
  }

  /** 非流式 + function calling：收集正文与工具调用，供专家审查等内部流程使用。 */
  async completeWithTools(
    messages: LlmMessage[],
    tools: LlmToolDefinition[],
    signal?: AbortSignal
  ): Promise<{ text: string; toolCalls: LlmToolCall[] }> {
    let text = ''
    let toolCalls: LlmToolCall[] = []
    for await (const chunk of this.stream(messages, signal, { tools })) {
      if (chunk.content) text += chunk.content
      if (chunk.toolCalls) toolCalls = chunk.toolCalls
    }
    return { text, toolCalls }
  }

  async *stream(
    messages: LlmMessage[],
    signal?: AbortSignal,
    options?: LlmStreamOptions
  ): AsyncGenerator<LlmChunk> {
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
          messages: toApiMessages(messages),
          stream: true,
          temperature: options?.temperature ?? 0.3,
          ...(options?.tools && options.tools.length > 0
            ? { tools: options.tools, tool_choice: 'auto' }
            : {})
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
    const pending = new Map<number, LlmToolCall>()
    let buffer = ''
    let finished = false

    while (!finished) {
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
        if (data === '[DONE]') {
          finished = true
          break
        }

        try {
          const payload = JSON.parse(data) as {
            choices?: Array<{ delta?: StreamDelta }>
          }
          const delta = payload.choices?.[0]?.delta ?? {}

          if (Array.isArray(delta.tool_calls)) {
            for (const call of delta.tool_calls) {
              const index = call.index ?? pending.size
              const existing = pending.get(index) ?? { id: '', name: '', arguments: '' }
              pending.set(index, {
                id: call.id ?? existing.id,
                name: call.function?.name ?? existing.name,
                arguments: existing.arguments + (call.function?.arguments ?? '')
              })
            }
          }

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

    const toolCalls = [...pending.values()].filter((call) => call.name.length > 0)
    if (toolCalls.length > 0) yield { toolCalls }
  }
}