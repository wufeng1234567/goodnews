import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { zodToJsonSchema } from '../src/agent/schema.js'
import { TOOLS, toLlmTools } from '../src/agent/tools.js'
import { AgentRuntime } from '../src/agent/runtime.js'
import { serializeToolOutcomeForLlm } from '../src/agent/tool-context-digest.js'
import { isSafePublicHttpUrl } from '../src/agent/local-web-tools.js'
import type { AgentEvent } from '../src/agent/events.js'
import type { ToolContext } from '../src/agent/tools.js'
import { LlmClient, type LlmMessage, type LlmStreamOptions } from '../src/services/llm/client.js'
import type { ModelConfigService } from '../src/services/model-config/service.js'
import { openDatabase } from '../src/infra/db/connection.js'
import { runMigrations } from '../src/infra/db/migrate.js'

type ObjectSchema = {
  type?: string
  required?: string[]
  properties: Record<string, Record<string, unknown>>
}

describe('zodToJsonSchema', () => {
  it('keeps required fields and strips defaults from required list', () => {
    const schema = z.object({
      url: z.string().min(5),
      count: z.number().int().min(1).max(10).default(5),
      flag: z.boolean().optional()
    })

    const json = zodToJsonSchema(schema) as ObjectSchema

    expect(json.type).toBe('object')
    expect(json.required).toEqual(['url'])
    expect(json.properties.url).toMatchObject({ type: 'string', minLength: 5 })
    expect(json.properties.count).toMatchObject({ type: 'integer', minimum: 1, maximum: 10 })
    expect(json.properties.flag).toMatchObject({ type: 'boolean' })
  })

  it('converts enums and arrays', () => {
    const schema = z.object({
      action: z.enum(['get', 'update']),
      urls: z.array(z.string().url()).max(4).optional()
    })

    const json = zodToJsonSchema(schema) as ObjectSchema

    expect(json.properties.action).toEqual({ type: 'string', enum: ['get', 'update'] })
    expect(json.properties.urls).toMatchObject({ type: 'array', maxItems: 4 })
  })

  it('produces object parameters for every registered tool', () => {
    for (const tool of TOOLS) {
      const json = zodToJsonSchema(tool.schema)
      expect(json.type).toBe('object')
    }
  })
})

function sseResponse(chunks: string[]): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder()
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
      controller.close()
    }
  })
  return new Response(body, { status: 200 })
}

const clientConfig = {
  resolve: () => ({
    provider: 'openai-compatible' as const,
    baseUrl: 'https://example.com/v1',
    model: 'deepseek-flash',
    apiKey: ['sk', 'test', 'key'].join('-')
  }),
  getPublic: () => ({ hasApiKey: true })
} as unknown as ModelConfigService

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('function calling in LlmClient', () => {
  it('sends tools and accumulates streamed tool calls', async () => {
    const chunks = [
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"fetch_hot","arguments":"{\\"key"}}]}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"word\\":\\"AI\\"}"}}]}}]}\n\n',
      'data: [DONE]\n\n'
    ]
    const fetchMock = vi.fn<(input: string | URL, init?: RequestInit) => Promise<Response>>()
    fetchMock.mockImplementation(async () => sseResponse(chunks))
    vi.stubGlobal('fetch', fetchMock)

    const client = new LlmClient(clientConfig)
    const messages: LlmMessage[] = [{ role: 'user', content: 'AI 热点' }]
    const tools = [
      {
        type: 'function' as const,
        function: {
          name: 'fetch_hot',
          description: '热点',
          parameters: { type: 'object', properties: { keyword: { type: 'string' } } }
        }
      }
    ]

    let toolCalls: Array<{ id: string; name: string; arguments: string }> = []
    for await (const chunk of client.stream(messages, undefined, { tools })) {
      if (chunk.toolCalls) toolCalls = chunk.toolCalls
    }

    expect(toolCalls).toEqual([{ id: 'call_1', name: 'fetch_hot', arguments: '{"keyword":"AI"}' }])

    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as {
      tools?: Array<{ function: { name: string } }>
      tool_choice?: string
    }
    expect(body.tools?.map((tool) => tool.function.name)).toEqual(['fetch_hot'])
    expect(body.tool_choice).toBe('auto')
  })

  it('serializes assistant tool calls and tool results back to the API', async () => {
    const fetchMock = vi.fn<(input: string | URL, init?: RequestInit) => Promise<Response>>()
    fetchMock.mockImplementation(async () =>
      sseResponse(['data: {"choices":[{"delta":{"content":"ok"}}]}\n\n', 'data: [DONE]\n\n'])
    )
    vi.stubGlobal('fetch', fetchMock)

    const client = new LlmClient(clientConfig)
    const messages: LlmMessage[] = [
      { role: 'user', content: '查配置' },
      {
        role: 'assistant',
        content: '',
        toolCalls: [{ id: 'call_1', name: 'model_config', arguments: '{"action":"get"}' }]
      },
      { role: 'tool', toolCallId: 'call_1', content: '{"ok":true}' }
    ]

    await client.complete(messages)

    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as {
      messages: Array<Record<string, unknown>>
    }
    expect(body.messages[1]).toMatchObject({
      role: 'assistant',
      tool_calls: [
        { id: 'call_1', type: 'function', function: { name: 'model_config', arguments: '{"action":"get"}' } }
      ]
    })
    expect(body.messages[2]).toEqual({
      role: 'tool',
      tool_call_id: 'call_1',
      content: '{"ok":true}'
    })
  })

  it('merges builtinTools with function tools, falls back on 400, and detects Magpie modalities.input vision', async () => {
    const fetchMock = vi
      .fn<(input: string | URL, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [{ id: 'deepseek-flash', modalities: { input: ['text', 'image'] } }]
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response('unsupported builtin web_search', { status: 400 }))
      .mockResolvedValueOnce(
        sseResponse(['data: {"choices":[{"delta":{"content":"降级成功"}}]}\n\n', 'data: [DONE]\n\n'])
      )
    vi.stubGlobal('fetch', fetchMock)

    const client = new LlmClient(clientConfig)
    expect(await client.supportsVision()).toBe(true)
    expect(client.supportsBuiltinWebTools()).toBe(true)

    let text = ''
    for await (const chunk of client.stream([{ role: 'user', content: '查最新消息' }], undefined, {
      builtinTools: [{ type: 'web_search' }, { type: 'web_fetch' }],
      tools: toLlmTools()
    })) {
      if (chunk.content) text += chunk.content
    }

    expect(text).toBe('降级成功')
    const firstBody = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body)) as {
      tools: Array<{ type: string }>
    }
    const retryBody = JSON.parse(String(fetchMock.mock.calls[2]?.[1]?.body)) as {
      tools: Array<{ type: string }>
    }
    expect(firstBody.tools.slice(0, 2).map((t) => t.type)).toEqual(['web_search', 'web_fetch'])
    expect(retryBody.tools.every((t) => t.type === 'function')).toBe(true)
    expect(client.supportsBuiltinWebTools()).toBe(false)
  })
})

describe('agent tool loop', () => {
  it('executes a model-requested tool and returns the follow-up answer', async () => {
    const db = openDatabase(':memory:')
    runMigrations(db)

    const llm = {
      hasApiKey: () => true,
      stream: async function* (
        messages: LlmMessage[],
        _signal?: AbortSignal,
        options?: LlmStreamOptions
      ) {
        if (!options?.tools || options.tools.length === 0) {
          yield { content: '未注入工具' }
          return
        }
        const hasToolResult = messages.some((message) => message.role === 'tool')
        if (!hasToolResult) {
          yield { toolCalls: [{ id: 'call_1', name: 'model_config', arguments: '{"action":"get"}' }] }
          return
        }
        const toolResult = messages.find((message) => message.role === 'tool')
        const toolContent = typeof toolResult?.content === 'string' ? toolResult.content : ''
        yield {
          content: toolContent.includes('deepseek-flash')
            ? '当前模型配置已读取'
            : '未拿到配置明细'
        }
      }
    }

    const runtime = new AgentRuntime(db, {
      llm,
      modelConfig: {
        getPublic: () => ({
          provider: 'openai-compatible',
          baseUrl: '',
          model: 'deepseek-flash',
          hasApiKey: true,
          apiKeyMasked: '****'
        }),
        resolve: () => ({
          provider: 'openai-compatible',
          baseUrl: '',
          model: 'deepseek-flash',
          apiKey: 'sk-test'
        })
      }
    } as unknown as ToolContext)

    const events: AgentEvent[] = []
    try {
      await runtime.run({ message: '帮我看看当前模型配置' }, (event) => events.push(event))
    } finally {
      db.close()
    }

    const toolCall = events.find((event) => event.type === 'tool_call')
    const toolResult = events.find((event) => event.type === 'tool_result')
    const finished = events.find((event) => event.type === 'run_finished')

    expect(toolCall).toMatchObject({ type: 'tool_call', toolName: 'model_config' })
    expect(toolResult).toMatchObject({ type: 'tool_result', ok: true })
    expect(finished).toMatchObject({ type: 'run_finished', status: 'completed' })

    const textEvents = events.filter((event) => event.type === 'text_delta')
    const blockIndex = events.findIndex((event) => event.type === 'ui_block')
    const textIndex = events.findIndex((event) => event.type === 'text_delta')

    expect(textEvents).toHaveLength(1)
    expect(textEvents[0]).toMatchObject({ text: '当前模型配置已读取' })
    expect(blockIndex).toBeGreaterThan(-1)
    expect(textIndex).toBeGreaterThan(blockIndex)
  })

  it('forwards each reviewer result as a review_card block', async () => {
    const db = openDatabase(':memory:')
    runMigrations(db)

    const review = {
      reviewerId: 'evidence' as const,
      version: 'v1',
      findings: [],
      degraded: false,
      durationMs: 12
    }
    const diagnosis = {
      diagnose: async (
        input: unknown,
        options?: { onReview?: (value: typeof review) => void }
      ) => {
        void input
        options?.onReview?.(review)
        return { headline: '测试结论', understanding: '', points: [], evidence: [] }
      }
    }
    const llm = {
      hasApiKey: () => true,
      stream: async function* (messages: LlmMessage[]) {
        if (!messages.some((message) => message.role === 'tool')) {
          yield {
            toolCalls: [
              { id: 'c1', name: 'analyze_information', arguments: '{"text":"咖啡 延寿"}' }
            ]
          }
          return
        }
        yield { content: '已完成' }
      }
    }
    const runtime = new AgentRuntime(db, {
      llm,
      diagnosis,
      modelConfig: {
        getPublic: () => ({
          provider: 'openai-compatible',
          baseUrl: '',
          model: 'deepseek-flash',
          hasApiKey: true,
          apiKeyMasked: '****'
        })
      }
    } as unknown as ToolContext)

    const events: AgentEvent[] = []
    try {
      await runtime.run({ message: '分析一下咖啡延寿' }, (event) => events.push(event))
    } finally {
      db.close()
    }

    expect(
      events.some((event) => event.type === 'ui_block' && event.block.type === 'review_card')
    ).toBe(true)
  })

  it('preserves URLs and snippets in oversized tool digests, blocks SSRF hosts, and forces wrap-up after 6 tool rounds', async () => {
    expect(isSafePublicHttpUrl('https://platform.minimax.io/docs')).toBe(true)
    expect(isSafePublicHttpUrl('http://127.0.0.1:3425/v1/models')).toBe(false)
    expect(isSafePublicHttpUrl('http://192.168.1.1/admin')).toBe(false)
    expect(isSafePublicHttpUrl('http://[::1]:8080/')).toBe(false)
    expect(isSafePublicHttpUrl('file:///etc/passwd')).toBe(false)

    const hugeItems = Array.from({ length: 40 }, (_, i) => ({
      id: `item-${i}`,
      channel: 'x',
      sourceName: 'X @demo',
      region: 'overseas',
      title: `Post headline ${i}`,
      zhBrief: `中文要点 ${i}`,
      summary: 'A'.repeat(600),
      url: `https://x.com/demo/status/${1000 + i}`,
      author: 'demo',
      publishedAt: '2026-12-05T08:00:00Z',
      metrics: { likes: 10 },
      isAdOrReseller: i === 0,
      tags: []
    }))
    const digested = serializeToolOutcomeForLlm('keyword_search', {
      ok: true,
      summary: '检索到 40 条线索',
      blocks: [
        {
          type: 'search_report',
          version: 1,
          payload: { report: { query: 'gemini', scope: 'all', items: hugeItems, methods: [] } },
          actions: []
        }
      ]
    })
    expect(digested.length).toBeLessThanOrEqual(14_000)
    expect(digested).toContain('https://x.com/demo/status/1001')
    expect(digested).not.toContain('请以界面卡片为准')

    const db = openDatabase(':memory:')
    runMigrations(db)
    let callCount = 0
    const llm = {
      hasApiKey: () => true,
      stream: async function* (
        _messages: LlmMessage[],
        _signal?: AbortSignal,
        options?: LlmStreamOptions
      ) {
        callCount += 1
        if (options?.tools && options.tools.length > 0) {
          yield {
            toolCalls: [{ id: `c-${callCount}`, name: 'model_config', arguments: '{"action":"get"}' }]
          }
          return
        }
        yield { content: '已到达轮次上限并强制完成最终汇总。' }
      }
    }

    const runtime = new AgentRuntime(db, {
      llm,
      modelConfig: {
        getPublic: () => ({
          provider: 'openai-compatible',
          baseUrl: '',
          model: 'deepseek-flash',
          hasApiKey: true,
          apiKeyMasked: '****'
        }),
        resolve: () => ({
          provider: 'openai-compatible',
          baseUrl: '',
          model: 'deepseek-flash',
          apiKey: ['sk', 'test'].join('-')
        })
      }
    } as unknown as ToolContext)

    const events: AgentEvent[] = []
    try {
      await runtime.run({ message: '连续查证 6 轮测试' }, (event) => events.push(event))
    } finally {
      db.close()
    }

    expect(callCount).toBe(7)
    expect(events.filter((e) => e.type === 'tool_call')).toHaveLength(6)
    expect(events.some((e) => e.type === 'text_delta' && e.text.includes('强制完成最终汇总'))).toBe(true)
  })

  it('exposes read_webpage alongside builtin web tools and swaps cleanly to local web_search when needed', () => {
    const builtinComboNames = toLlmTools({
      includeLocalWebTools: false,
      includeReadWebpage: true
    }).map((t) => t.function.name)
    expect(builtinComboNames).toContain('read_webpage')
    expect(builtinComboNames).not.toContain('web_search')

    const fallbackComboNames = toLlmTools({
      includeLocalWebTools: true,
      includeReadWebpage: true
    }).map((t) => t.function.name)
    expect(fallbackComboNames).toContain('web_search')
    expect(fallbackComboNames).toContain('read_webpage')
  })
})