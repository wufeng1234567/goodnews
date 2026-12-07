import { randomUUID } from 'node:crypto'
import { ZodError } from 'zod'
import type { ApiError, DiagnosisReview, ErrorCode } from '@goodnews/contracts'
import { ERROR_META } from '@goodnews/contracts'
import type { Db } from '../infra/db/connection.js'
import { TOOL_MAP, toLlmTools, type ToolContext, type ToolName, type ToolOutcome } from './tools.js'
import type {
  LlmBuiltinToolDefinition,
  LlmContentPart,
  LlmMessage,
  LlmStreamOptions,
  LlmToolCall,
  LlmToolDefinition
} from '../services/llm/client.js'
import type { AgentEvent, AgentEventSink } from './events.js'
import { getPrompt } from '../services/llm/prompts/index.js'
import { readSessionFiles, shouldListSessionFiles } from './session-files.js'
import { loadImageParts } from './image-parts.js'
import { readHistory, readRecentMessages } from './message-history.js'
import { detectUrl, extractCount, extractKeyword, fallbackAnswer, planSteps } from './planner.js'
import { serializeToolOutcomeForLlm } from './tool-context-digest.js'

export { fallbackAnswer, planSteps }

export type RunInput = {
  sessionId?: string
  message: string
  contentId?: string
  /** 本条消息附带的图片上传 id，用于以 data URL 传给支持视觉的模型。 */
  imageIds?: string[]
  webSearch?: boolean
}

export type AgentRunOptions = {
  runId: string
  sessionId: string
}

type StepContext = {
  contentId?: string
  url?: string
  title?: string
}

const TOOL_TIMEOUT_MS = 60_000
const SEARCH_TIMEOUT_MS = 90_000
const COLLECT_TIMEOUT_MS = 180_000
const MAX_TOOL_ROUNDS = 6
const BUILTIN_WEB_TOOLS: LlmBuiltinToolDefinition[] = [{ type: 'web_search' }, { type: 'web_fetch' }]

const SYSTEM_PROMPT = getPrompt('agent.system').body

function apiError(code: ErrorCode, message: string, requestId: string): ApiError {
  const { retryable, suggestion } = ERROR_META[code]
  return { code, message, retryable, suggestion, requestId }
}

/**
 * 按事件条数截断，而不是按字符串截断：后者会破坏 JSON 导致会话无法解析。
 * 保留首尾事件（开头 run_started、结尾 run_finished），中间逐条丢弃。
 */
function serializeEvents(events: AgentEvent[]): string {
  const copy = [...events]
  let json = JSON.stringify(copy)
  while (json.length > 400_000 && copy.length > 60) {
    copy.splice(1, 1)
    json = JSON.stringify(copy)
  }
  return json
}

export class AgentRuntime {
  private readonly active = new Map<string, AbortController>()

  constructor(
    private readonly db: Db,
    private readonly ctx: ToolContext
  ) {}

  cancel(runId: string): boolean {
    const controller = this.active.get(runId)
    if (!controller) return false
    controller.abort()
    return true
  }

  async run(
    input: RunInput,
    emit: AgentEventSink,
    options?: Partial<AgentRunOptions>
  ): Promise<void> {
    const runId = options?.runId ?? randomUUID()
    const sessionId = input.sessionId ?? options?.sessionId ?? this.ensureSession(input.message)
    const controller = new AbortController()
    this.active.set(runId, controller)

    const events: AgentEvent[] = []
    const send: AgentEventSink = (event) => {
      events.push(event)
      emit(event)
    }

    this.startRun(runId, sessionId, input.message)
    this.saveMessage(sessionId, 'user', input.message)

    send({ type: 'run_started', runId, sessionId })
    send({ type: 'status', stage: 'understanding', message: '正在理解问题' })

    let assistantText = ''

    try {
      const context: StepContext = { ...(input.contentId ? { contentId: input.contentId } : {}) }

      const llmPlan = await this.runWithTools(input, sessionId, context, send, controller.signal)
      if (llmPlan.mode === 'handled') {
        this.completeTextRun(runId, sessionId, llmPlan.text, events, send)
        return
      }

      const steps = planSteps(input.message)

      if (steps.length === 0) {
        send({ type: 'status', stage: 'thinking', message: '正在深度思考' })
        assistantText = await this.answerWithLlm(
          input.message,
          sessionId,
          send,
          controller.signal,
          input.webSearch
        )
        this.completeTextRun(runId, sessionId, assistantText, events, send)
        return
      }

      send({
        type: 'status',
        stage: 'planning',
        message: steps.length > 1 ? `计划执行 ${steps.length} 个步骤` : `计划调用 ${steps[0]}`
      })

      let failed = false

      for (const step of steps) {
        if (controller.signal.aborted) break

        const tool = TOOL_MAP.get(step)
        if (!tool) throw new Error(`工具未注册：${step}`)

        const args = this.buildArgs(step, input, context)
        send({ type: 'tool_call', toolName: step, label: tool.label, args })
        send({ type: 'status', stage: 'calling_tool', message: `正在${tool.label}` })

        const outcome = await this.withTimeout(
          tool.execute(args, this.buildToolCtx(sessionId, input.message, controller.signal)),
          this.toolTimeoutMs(step),
          controller.signal,
          step
        )

        send({
          type: 'tool_result',
          toolName: step,
          label: tool.label,
          ok: outcome.ok,
          summary: outcome.summary
        })
        for (const block of outcome.blocks) send({ type: 'ui_block', block })
        send({ type: 'text_delta', text: outcome.summary })
        assistantText = outcome.summary

        this.updateContext(step, outcome, context)

        if (!outcome.ok) {
          failed = true
          if (outcome.error) send({ type: 'error', error: outcome.error })
          break
        }
      }

      if (controller.signal.aborted) {
        this.finishRun(runId, 'cancelled', events, send)
        return
      }

      if (!failed) {
        send({ type: 'status', stage: 'reporting', message: '正在生成报告' })
        if (assistantText.trim()) this.saveMessage(sessionId, 'assistant', assistantText)
      }
      this.finishRun(runId, failed ? 'failed' : 'completed', events, send)
    } catch (error) {
      if (controller.signal.aborted) {
        this.finishRun(runId, 'cancelled', events, send)
        return
      }

      const [code, message] =
        error instanceof ZodError
          ? [
              'INVALID_ARGUMENT' as const,
              `参数不完整或格式不正确：${error.issues
                .map((issue) => `${issue.path.join('.') || '参数'} ${issue.message}`)
                .join('；')}`
            ]
          : [
              (error as { code?: ErrorCode }).code ?? ('INTERNAL' as const),
              error instanceof Error ? error.message : '运行失败'
            ]
      send({ type: 'error', error: apiError(code, message, runId) })
      this.finishRun(runId, 'failed', events, send)
    } finally {
      this.active.delete(runId)
    }
  }

  /**
   * 真正的 function calling：把工具 schema 交给模型，由模型决定调用哪个工具。
   * 模型不可用、网关不支持 tools 或首轮没有任何输出时返回 fallback，交给规则规划兜底。
   */
  private async runWithTools(
    input: RunInput,
    sessionId: string,
    context: StepContext,
    send: AgentEventSink,
    signal: AbortSignal
  ): Promise<{ mode: 'handled' | 'fallback'; text: string }> {
    const llm = this.ctx.llm
    if (!llm?.hasApiKey()) return { mode: 'fallback', text: '' }

    const webSearchEnabled = input.webSearch !== false
    const vision = (await llm.supportsVision?.()) ?? false
    const messages = this.buildMessages(
      sessionId,
      input.message,
      vision ? input.imageIds : undefined
    )
    let executed = 0
    let lastText = ''

    for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
      if (signal.aborted) return { mode: 'handled', text: lastText }

      // 每轮动态重算联网策略：若上游网关 400/422 拒收内置 web_search，下轮自动无缝切换为本地 web_search 工具
      const useBuiltinWeb = webSearchEnabled && Boolean(llm.supportsBuiltinWebTools?.())
      const builtinTools = useBuiltinWeb ? BUILTIN_WEB_TOOLS : []
      const tools = toLlmTools({
        includeLocalWebTools: webSearchEnabled && !useBuiltinWeb,
        includeReadWebpage: webSearchEnabled
      })

      const statusMsg =
        round === 0 && webSearchEnabled
          ? '正在理解问题并按需联网检索'
          : round === 0
            ? '正在规划调用'
            : '正在分析线索并继续查证'
      send({ type: 'status', stage: 'planning', message: statusMsg })

      let turn: { text: string; toolCalls: LlmToolCall[] }
      try {
        turn = await this.streamAssistant(messages, tools, send, signal, builtinTools)
      } catch (error) {
        if (signal.aborted) throw error
        return { mode: executed > 0 ? 'handled' : 'fallback', text: lastText }
      }

      lastText = turn.text

      if (turn.toolCalls.length === 0) {
        const handled = Boolean(turn.text) || executed > 0
        return { mode: handled ? 'handled' : 'fallback', text: turn.text }
      }

      messages.push({ role: 'assistant', content: turn.text, toolCalls: turn.toolCalls })

      for (const call of turn.toolCalls) {
        if (signal.aborted) return { mode: 'handled', text: lastText }
        const result = await this.executeToolCall(call, sessionId, input.message, context, send, signal)
        executed += 1
        messages.push({ role: 'tool', toolCallId: call.id, content: result })
      }
    }

    if (executed > 0 && !lastText.trim() && !signal.aborted) {
      send({ type: 'status', stage: 'organizing', message: '正在整理最终结论' })
      try {
        const finalTurn = await this.streamAssistant(messages, [], send, signal, [])
        lastText = finalTurn.text
      } catch (error) {
        if (signal.aborted) throw error
      }
    }

    return { mode: 'handled', text: lastText }
  }

  private async streamAssistant(
    messages: LlmMessage[],
    tools: LlmToolDefinition[],
    send: AgentEventSink,
    signal: AbortSignal,
    builtinTools?: LlmBuiltinToolDefinition[]
  ): Promise<{ text: string; toolCalls: LlmToolCall[] }> {
    const llm = this.ctx.llm
    if (!llm) return { text: '', toolCalls: [] }

    const started = Date.now()
    let text = ''
    let hasReasoning = false
    let toolCalls: LlmToolCall[] = []
    const streamOptions: LlmStreamOptions = {
      ...(tools.length > 0 ? { tools } : {}),
      ...(builtinTools && builtinTools.length > 0 ? { builtinTools } : {})
    }
    const hasOptions = Object.keys(streamOptions).length > 0

    try {
      for await (const chunk of llm.stream(
        messages,
        signal,
        ...(hasOptions ? [streamOptions] : [])
      )) {
        if (chunk.reasoning) {
          hasReasoning = true
          send({ type: 'reasoning_delta', text: chunk.reasoning })
        }
        if (chunk.content) {
          text += chunk.content
          send({ type: 'text_delta', text: chunk.content })
        }
        if (chunk.toolCalls) toolCalls = chunk.toolCalls
      }
    } finally {
      if (hasReasoning) {
        send({
          type: 'reasoning_done',
          secs: Math.max(1, Math.round((Date.now() - started) / 1000))
        })
      }
    }

    return { text, toolCalls }
  }

  private async executeToolCall(
    call: LlmToolCall,
    sessionId: string,
    userMessage: string,
    context: StepContext,
    send: AgentEventSink,
    signal: AbortSignal
  ): Promise<string> {
    const tool = TOOL_MAP.get(call.name as ToolName)
    const args = this.parseCallArgs(call.arguments)

    if (!tool) {
      const message = `未知工具：${call.name}`
      send({ type: 'tool_result', toolName: call.name, ok: false, summary: message })
      return JSON.stringify({ ok: false, error: message })
    }

    send({ type: 'tool_call', toolName: call.name, label: tool.label, args })
    send({ type: 'status', stage: 'calling_tool', message: `正在${tool.label}` })

    try {
      const outcome = await this.withTimeout(
        tool.execute(args, this.buildToolCtx(sessionId, userMessage, signal, send)),
        this.toolTimeoutMs(call.name),
        signal,
        call.name
      )

      send({
        type: 'tool_result',
        toolName: call.name,
        label: tool.label,
        ok: outcome.ok,
        summary: outcome.summary
      })
      for (const block of outcome.blocks) send({ type: 'ui_block', block })

      this.updateContext(call.name as ToolName, outcome, context)

      return serializeToolOutcomeForLlm(call.name, outcome)
    } catch (error) {
      if (signal.aborted) throw error
      const message = error instanceof Error ? error.message : '工具执行失败'
      send({ type: 'tool_result', toolName: call.name, label: tool.label, ok: false, summary: message })
      return JSON.stringify({ ok: false, error: message })
    }
  }

  private parseCallArgs(raw: string): Record<string, unknown> {    try {
      const parsed = JSON.parse(raw || '{}') as unknown
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {}
    } catch {
      return {}
    }
  }

  private updateContext(intent: ToolName, outcome: ToolOutcome, context: StepContext): void {
    if (intent === 'collect_comments' && outcome.ok) {
      const table = outcome.blocks.find((block) => block.type === 'comment_table')
      if (table) {
        context.contentId = String(table.payload.contentId ?? '')
        context.url = String(table.payload.url ?? '')
        context.title = String(table.payload.title ?? '')
      }
    }

    if (intent === 'evaluate_content' && outcome.ok) {
      const card = outcome.blocks.find((block) => block.type === 'evaluation_card')
      const evaluation = card?.payload.evaluation as { contentId?: string } | undefined
      if (evaluation?.contentId) context.contentId = evaluation.contentId
    }
  }

  private async answerWithLlm(
    message: string,
    sessionId: string,
    send: AgentEventSink,
    signal: AbortSignal,
    webSearch?: boolean
  ): Promise<string> {
    const llm = this.ctx.llm
    const fallback = fallbackAnswer(message)
    if (!llm?.hasApiKey()) {
      send({ type: 'text_delta', text: fallback })
      return fallback
    }

    const useBuiltinWeb = webSearch !== false && Boolean(llm.supportsBuiltinWebTools?.())
    let text = ''
    const sink: AgentEventSink = (event) => {
      if (event.type === 'text_delta') text += event.text
      send(event)
    }

    try {
      await this.streamAssistant(
        this.buildMessages(sessionId, message),
        [],
        sink,
        signal,
        useBuiltinWeb ? BUILTIN_WEB_TOOLS : undefined
      )
      return text
    } catch (error) {
      if (signal.aborted) throw error

      const code = (error as { code?: ErrorCode }).code ?? 'MODEL_ERROR'
      send({
        type: 'error',
        error: apiError(code, error instanceof Error ? error.message : '模型调用失败', 'llm')
      })
      if (!text) {
        send({ type: 'text_delta', text: fallback })
        return fallback
      }
      return text
    }
  }

  private buildArgs(
    intent: ToolName,
    input: RunInput,
    context: StepContext
  ): Record<string, unknown> {
    const url = context.url ?? detectUrl(input.message)

    switch (intent) {
      case 'collect_comments':
        return {
          url: url ?? '',
          maxComments: extractCount(input.message),
          includeReplies: true
        }
      case 'fetch_hot':
        return { keyword: extractKeyword(input.message), limit: 10 }
      case 'fetch_global_hot': {
        const msg = input.message
        const category = /时政|外交|关税|选举|政治|White House|geopolitics/i.test(msg)
          ? 'politics'
          : /ai|大模型|llm|openai|claude|gemini|deepseek/i.test(msg) ? 'ai' : /科技|芯片|tech/i.test(msg) ? 'tech' : 'all'
        const kw = extractKeyword(msg).replace(/外网|海外|推特|twitter|全球|外媒|ai大模型|大模型|时政/gi, ' ').trim()
        return { category, ...(kw ? { keyword: kw } : {}), refresh: /刷新|最新/.test(msg), limit: 8 }
      }
      case 'keyword_search': {
        const msg = input.message.trim()
        const wantsDom = /国内|国产|中国/.test(msg)
        const wantsExt = /外网|海外|推特|twitter|\bx\s*平台|\bx\.com/i.test(msg)
        const scope = wantsDom && !wantsExt ? 'domestic' : wantsExt && !wantsDom ? 'overseas' : 'all'
        const timeRange = /24\s*小时|今天|今日|当天|一天内/.test(msg)
          ? '24h'
          : /本周|一周|7\s*天|七天|最近几天/.test(msg) ? '7d' : /近三月|90\s*天|三个月/.test(msg) ? '90d' : '30d'
        return { query: msg.slice(0, 180), scope, timeRange, includeX: scope !== 'domestic', xSort: /最新|刚刚/.test(msg) ? 'live' : 'top' }
      }
      case 'x_bloggers_digest': {
        const msg = input.message
        const digestPreset = /羊毛|优惠|免费/.test(msg)
          ? 'deals'
          : /避坑|封号|风控/.test(msg) ? 'pitfalls' : /发布|新模型/.test(msg) ? 'releases' : 'auto'
        return {
          mode: /following|关注流/i.test(msg) ? 'following' : 'tracked',
          timeRange: /24\s*小时|今天/.test(msg) ? '24h' : /30\s*天|本月/.test(msg) ? '30d' : '7d',
          digestPreset,
          refresh: /刷新|最新/.test(msg)
        }
      }
      case 'evaluate_content': {
        const text =
          context.title?.trim() || input.message.replace(url ?? '', '').trim() || url || ''
        return {
          content: {
            type: url ? 'url' : 'text',
            text: text || '（无正文，仅依据链接）',
            ...(url ? { url, sourceUrls: [url] } : {}),
            ...(context.title ? { title: context.title } : {}),
            ...(context.contentId ? { id: context.contentId } : {})
          },
          claims: []
        }
      }
      case 'export_report':
        return {
          format: 'md',
          ...((context.contentId ?? input.contentId)
            ? { contentId: context.contentId ?? input.contentId }
            : {})
        }
      case 'history_query':
        return { limit: 10 }
      case 'model_config':
        return { action: 'get' }
      case 'analyze_information':
        return { text: input.message.trim() }
      default:
        return {}
    }
  }

  private toolTimeoutMs(name: string): number {
    if (name === 'collect_comments') return COLLECT_TIMEOUT_MS
    if (name === 'keyword_search' || name === 'fetch_global_hot' || name === 'x_bloggers_digest') {
      return SEARCH_TIMEOUT_MS
    }
    return TOOL_TIMEOUT_MS
  }

  private async withTimeout<T>(
    promise: Promise<T>,
    timeoutMs: number,
    signal: AbortSignal,
    toolName: string
  ): Promise<T> {
    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(Object.assign(new Error(`${toolName} 执行超时`), { code: 'NETWORK_TIMEOUT' }))
      }, timeoutMs)
    })

    const aborted = new Promise<never>((_, reject) => {
      signal.addEventListener('abort', () => {
        reject(Object.assign(new Error('已取消'), { code: 'CANCELLED' }))
      })
    })

    try {
      return await Promise.race([promise, timeout, aborted])
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  private ensureSession(title: string): string {
    const id = randomUUID()
    const now = new Date().toISOString()
    this.db
      .prepare('INSERT INTO agent_sessions (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)')
      .run(id, title.slice(0, 60) || '新对话', now, now)
    return id
  }

  /** 同一会话的历史消息，按「system + 历史 + 本轮」拼接；视觉可用时把图片附在本轮。 */
  private buildMessages(sessionId: string, message: string, imageIds?: string[]): LlmMessage[] {
    const history = readHistory(this.db, sessionId)
    const last = history[history.length - 1]
    const images = loadImageParts(this.ctx.dataDir, imageIds ?? [])
    const content: string | LlmContentPart[] =
      images.length > 0 ? [{ type: 'text', text: message }, ...images] : message

    if (last && last.role === 'user') {
      if (typeof content !== 'string') history[history.length - 1] = { role: 'user', content }
      return [{ role: 'system', content: SYSTEM_PROMPT }, ...history]
    }

    return [{ role: 'system', content: SYSTEM_PROMPT }, ...history, { role: 'user', content }]
  }

  private saveMessage(sessionId: string, role: 'user' | 'assistant', content: string): void {
    try {
      this.db
        .prepare(
          `INSERT INTO agent_messages (id, session_id, role, content, created_at)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(randomUUID(), sessionId, role, content.slice(0, 4_000), new Date().toISOString())
    } catch {
      // 历史写入失败不影响本轮回答
    }
  }

  private startRun(runId: string, sessionId: string, inputText: string): void {
    const now = new Date().toISOString()
    this.db
      .prepare(
        `INSERT INTO agent_runs (id, session_id, status, steps_json, tool_calls_json, input_text, started_at)
         VALUES (?, ?, 'running', '[]', '[]', ?, ?)`
      )
      .run(runId, sessionId, inputText.slice(0, 4_000), now)
  }

  private buildToolCtx(
    sessionId: string,
    userMessage: string,
    signal: AbortSignal,
    send?: AgentEventSink
  ): ToolContext {
    const callbacks: Partial<ToolContext> = send
      ? {
          onProgress: (message: string) => send({ type: 'status', stage: 'tool_progress', message }),
          onReview: (review: DiagnosisReview) =>
            send({ type: 'ui_block', block: { type: 'review_card', version: 1, payload: { review }, actions: [] } })
        }
      : {}
    return {
      ...this.ctx,
      signal,
      sessionId,
      recall: (limit: number) => readRecentMessages(this.db, sessionId, limit),
      listFiles: (limit: number) => readSessionFiles(this.db, sessionId, limit),
      isSessionFilesRequest: shouldListSessionFiles(userMessage),
      ...callbacks
    }
  }

  private completeTextRun(
    runId: string,
    sessionId: string,
    text: string,
    events: AgentEvent[],
    send: AgentEventSink
  ): void {
    send({ type: 'status', stage: 'organizing', message: '正在整理结果' })
    if (text.trim()) this.saveMessage(sessionId, 'assistant', text)
    this.finishRun(runId, 'completed', events, send)
  }

  private finishRun(
    runId: string,
    status: 'completed' | 'cancelled' | 'failed',
    events: AgentEvent[],
    send: AgentEventSink
  ): void {
    const now = new Date().toISOString()
    this.db.prepare('UPDATE agent_runs SET status = ?, steps_json = ?, finished_at = ? WHERE id = ?').run(status, serializeEvents(events), now, runId)
    this.db.prepare('UPDATE agent_sessions SET updated_at = ? WHERE id = (SELECT session_id FROM agent_runs WHERE id = ?)').run(now, runId)
    send({ type: 'run_finished', runId, status })
  }
}
