import { randomUUID } from 'node:crypto'
import { ZodError } from 'zod'
import type { ApiError, DiagnosisReview, ErrorCode } from '@goodnews/contracts'
import { ERROR_META } from '@goodnews/contracts'
import type { Db } from '../infra/db/connection.js'
import { TOOL_MAP, toLlmTools, type ToolContext, type ToolName, type ToolOutcome } from './tools.js'
import type { LlmMessage, LlmToolCall, LlmToolDefinition } from '../services/llm/client.js'
import type { AgentEvent, AgentEventSink } from './events.js'
import { detectPlatformByUrl, extractFirstUrl } from '../collectors/url.js'
import { getPrompt } from '../services/llm/prompts/index.js'
import { readSessionFiles, shouldListSessionFiles } from './session-files.js'

export type RunInput = {
  sessionId?: string
  message: string
  contentId?: string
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
const COLLECT_TIMEOUT_MS = 180_000
const TOOL_RESULT_MAX_CHARS = 12_000

const SYSTEM_PROMPT = getPrompt('agent.system').body

const FALLBACK_ANSWER_ZH =
  '直接发我 Bilibili / 抖音 / 小红书链接即可自动识别平台并采集评论，也可以加一句“采集评论，然后评价并导出 Markdown”。另外支持：热点新闻、评价内容、查询历史、修改模型配置。'

const FALLBACK_ANSWER_EN =
  'Send me a Bilibili / Douyin / Xiaohongshu link and I will detect the platform and collect the comments. You can also add "collect the comments, then evaluate and export as Markdown". Also supported: hot news, content evaluation, history query and model configuration.'

/** 无 Key 或模型失败时的固定话术：跟随提问语言，避免英文提问拿到中文提示。 */
export function fallbackAnswer(message: string): string {
  return /[\u4e00-\u9fff]/.test(message) ? FALLBACK_ANSWER_ZH : FALLBACK_ANSWER_EN
}

function apiError(code: ErrorCode, message: string, requestId: string): ApiError {
  const meta = ERROR_META[code]
  return {
    code,
    message,
    retryable: meta.retryable,
    suggestion: meta.suggestion,
    requestId
  }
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

function detectUrl(message: string): string | null {
  return extractFirstUrl(message)
}

function extractKeyword(message: string): string {
  const cleaned = message
    .replace(/帮我|请|一下|看看|查查|热点|新闻|搜索|资讯|关于|的/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return cleaned.length > 0 ? cleaned.slice(0, 60) : message.slice(0, 60)
}

function extractCount(message: string): number {
  const match = message.match(/(\d+)\s*条/)
  if (!match?.[1]) return 20
  return Math.min(Math.max(Number(match[1]), 1), 5_000)
}

/**
 * 多步规划：采集 → 评价 → 导出。
 * 只要出现本服务支持的平台链接，默认先采集（与手动采集页行为一致）；
 * 再根据“评价/导出”意图继续追加步骤，其余情况保持单步。
 */
export function planSteps(message: string): ToolName[] {
  const url = detectUrl(message)
  const supportedUrl = Boolean(url && detectPlatformByUrl(url))
  const wantsCollect = /评论|采集|抓取/.test(message)
  const wantsEvaluate = /评价|核查|评估/.test(message)
  const wantsExport = /导出|下载/.test(message)

  if (supportedUrl) {
    const steps: ToolName[] = ['collect_comments']
    if (wantsEvaluate) steps.push('evaluate_content')
    if (wantsExport) steps.push('export_report')
    return steps
  }

  if (url && wantsCollect) {
    const steps: ToolName[] = ['collect_comments']
    if (wantsEvaluate) steps.push('evaluate_content')
    if (wantsExport) steps.push('export_report')
    return steps
  }

  if (url && wantsEvaluate) {
    const steps: ToolName[] = ['evaluate_content']
    if (wantsExport) steps.push('export_report')
    return steps
  }

  if (wantsCollect) return ['collect_comments']
  if (wantsEvaluate) return ['evaluate_content']
  if (/分析|核实|查出处|出处|来源|可信|是真的吗/.test(message)) return ['analyze_information']
  if (/热点|新闻|搜索|资讯/.test(message)) return ['fetch_hot']
  if (wantsExport) return ['export_report']
  if (/历史|记录|回放/.test(message)) return ['history_query']
  if (/模型|设置|配置/.test(message)) return ['model_config']
  return []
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
        assistantText = llmPlan.text
        send({ type: 'status', stage: 'organizing', message: '正在整理结果' })
        if (assistantText.trim()) this.saveMessage(sessionId, 'assistant', assistantText)
        this.finishRun(runId, 'completed', events)
        send({ type: 'run_finished', runId, status: 'completed' })
        return
      }

      const steps = planSteps(input.message)

      if (steps.length === 0) {
        send({ type: 'status', stage: 'thinking', message: '正在深度思考' })
        assistantText = await this.answerWithLlm(input.message, sessionId, send, controller.signal)
        send({ type: 'status', stage: 'organizing', message: '正在整理结果' })
        if (assistantText.trim()) this.saveMessage(sessionId, 'assistant', assistantText)
        this.finishRun(runId, 'completed', events)
        send({ type: 'run_finished', runId, status: 'completed' })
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
          tool.execute(args, {
            ...this.ctx,
            signal: controller.signal,
            sessionId,
            recall: (limit: number) => this.loadRecentMessages(sessionId, limit),
            listFiles: (limit: number) => readSessionFiles(this.db, sessionId, limit),
            isSessionFilesRequest: shouldListSessionFiles(input.message)
          }),
          step === 'collect_comments' ? COLLECT_TIMEOUT_MS : TOOL_TIMEOUT_MS,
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
        this.finishRun(runId, 'cancelled', events)
        send({ type: 'run_finished', runId, status: 'cancelled' })
        return
      }

      if (!failed) {
        send({ type: 'status', stage: 'reporting', message: '正在生成报告' })
        if (assistantText.trim()) this.saveMessage(sessionId, 'assistant', assistantText)
      }
      this.finishRun(runId, failed ? 'failed' : 'completed', events)
      send({ type: 'run_finished', runId, status: failed ? 'failed' : 'completed' })
    } catch (error) {
      if (controller.signal.aborted) {
        this.finishRun(runId, 'cancelled', events)
        send({ type: 'run_finished', runId, status: 'cancelled' })
        return
      }

      if (error instanceof ZodError) {
        const message = `参数不完整或格式不正确：${error.issues
          .map((issue) => `${issue.path.join('.') || '参数'} ${issue.message}`)
          .join('；')}`
        send({ type: 'error', error: apiError('INVALID_ARGUMENT', message, runId) })
        this.finishRun(runId, 'failed', events)
        send({ type: 'run_finished', runId, status: 'failed' })
        return
      }

      const code = (error as { code?: ErrorCode }).code ?? 'INTERNAL'
      send({
        type: 'error',
        error: apiError(code, error instanceof Error ? error.message : '运行失败', runId)
      })
      this.finishRun(runId, 'failed', events)
      send({ type: 'run_finished', runId, status: 'failed' })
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

    const tools = toLlmTools()
    const messages = this.buildMessages(sessionId, input.message)
    let executed = 0
    let lastText = ''

    for (let round = 0; round < 3; round += 1) {
      if (signal.aborted) return { mode: 'handled', text: lastText }

      send({ type: 'status', stage: 'planning', message: '正在规划调用' })

      let turn: { text: string; toolCalls: LlmToolCall[] }
      try {
        turn = await this.streamAssistant(messages, tools, send, signal)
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

    return { mode: 'handled', text: lastText }
  }

  private async streamAssistant(
    messages: LlmMessage[],
    tools: LlmToolDefinition[],
    send: AgentEventSink,
    signal: AbortSignal
  ): Promise<{ text: string; toolCalls: LlmToolCall[] }> {
    const llm = this.ctx.llm
    if (!llm) return { text: '', toolCalls: [] }

    const started = Date.now()
    let text = ''
    let hasReasoning = false
    let toolCalls: LlmToolCall[] = []

    try {
      for await (const chunk of llm.stream(messages, signal, { tools })) {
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
        tool.execute(args, {
          ...this.ctx,
          signal,
          sessionId,
          recall: (limit: number) => this.loadRecentMessages(sessionId, limit),
          listFiles: (limit: number) => readSessionFiles(this.db, sessionId, limit),
          isSessionFilesRequest: shouldListSessionFiles(userMessage),
          onProgress: (message: string) =>
            send({ type: 'status', stage: 'tool_progress', message }),
          onReview: (review: DiagnosisReview) =>
            send({
              type: 'ui_block',
              block: { type: 'review_card', version: 1, payload: { review }, actions: [] }
            })
        }),
        call.name === 'collect_comments' ? COLLECT_TIMEOUT_MS : TOOL_TIMEOUT_MS,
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

      return this.serializeToolResult(outcome)
    } catch (error) {
      if (signal.aborted) throw error
      const message = error instanceof Error ? error.message : '工具执行失败'
      send({ type: 'tool_result', toolName: call.name, label: tool.label, ok: false, summary: message })
      return JSON.stringify({ ok: false, error: message })
    }
  }

  /** 回传给模型的工具结果：带 blocks 明细，超长时只保留摘要，避免撑爆上下文。 */
  private serializeToolResult(outcome: ToolOutcome): string {
    const payload = {
      ok: outcome.ok,
      summary: outcome.summary,
      blocks: outcome.blocks.map((block) => ({ type: block.type, payload: block.payload }))
    }
    const json = JSON.stringify(payload)
    if (json.length <= TOOL_RESULT_MAX_CHARS) return json

    return JSON.stringify({
      ok: outcome.ok,
      summary: outcome.summary,
      note: '结果较大，明细已在界面上展示，请以界面卡片为准'
    })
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
    signal: AbortSignal
  ): Promise<string> {
    const llm = this.ctx.llm
    const fallback = fallbackAnswer(message)
    if (!llm?.hasApiKey()) {
      send({ type: 'text_delta', text: fallback })
      return fallback
    }

    const started = Date.now()
    let text = ''
    let hasReasoning = false

    try {
      for await (const chunk of llm.stream(
        this.buildMessages(sessionId, message),
        signal
      )) {
        if (chunk.reasoning) {
          hasReasoning = true
          send({ type: 'reasoning_delta', text: chunk.reasoning })
        }
        if (chunk.content) {
          text += chunk.content
          send({ type: 'text_delta', text: chunk.content })
        }
      }
    } catch (error) {
      if (signal.aborted) throw error

      const code = (error as { code?: ErrorCode }).code ?? 'MODEL_ERROR'
      send({
        type: 'error',
        error: apiError(code, error instanceof Error ? error.message : '模型调用失败', 'llm')
      })
      if (!text) {
        send({ type: 'text_delta', text: fallback })
        text = fallback
      }
    } finally {
      if (hasReasoning) {
        send({
          type: 'reasoning_done',
          secs: Math.max(1, Math.round((Date.now() - started) / 1000))
        })
      }
    }

    return text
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

  /** 同一会话的历史消息，按「system + 历史 + 本轮」拼接。 */
  private buildMessages(sessionId: string, message: string): LlmMessage[] {
    const history = this.loadHistory(sessionId)
    const last = history[history.length - 1]
    const tail: LlmMessage[] =
      last && last.role === 'user' ? [] : [{ role: 'user', content: message }]

    return [{ role: 'system', content: SYSTEM_PROMPT }, ...history, ...tail]
  }

  private loadHistory(sessionId: string, limit = 20): LlmMessage[] {
    return this.loadRecentMessages(sessionId, limit).map((row) => ({
      role: row.role === 'assistant' ? 'assistant' : 'user',
      content: row.content.slice(0, 2_000)
    }))
  }

  private loadRecentMessages(
    sessionId: string,
    limit: number
  ): Array<{ role: string; content: string; createdAt: string }> {
    try {
      const rows = this.db
        .prepare(
          `SELECT role, content, created_at AS createdAt FROM agent_messages
           WHERE session_id = ? ORDER BY rowid DESC LIMIT ?`
        )
        .all(sessionId, limit) as Array<{ role: string; content: string; createdAt: string }>

      return rows.reverse()
    } catch {
      return []
    }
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

  private finishRun(
    runId: string,
    status: 'completed' | 'cancelled' | 'failed',
    events: AgentEvent[]
  ): void {
    this.db
      .prepare('UPDATE agent_runs SET status = ?, steps_json = ?, finished_at = ? WHERE id = ?')
      .run(status, serializeEvents(events), new Date().toISOString(), runId)

    this.db
      .prepare(
        'UPDATE agent_sessions SET updated_at = ? WHERE id = (SELECT session_id FROM agent_runs WHERE id = ?)'
      )
      .run(new Date().toISOString(), runId)
  }
}
