import { randomUUID } from 'node:crypto'
import { ZodError } from 'zod'
import type { ApiError, ErrorCode } from '@goodnews/contracts'
import { ERROR_META } from '@goodnews/contracts'
import type { Db } from '../infra/db/connection.js'
import { TOOL_MAP, type ToolContext, type ToolName } from './tools.js'
import type { AgentEvent, AgentEventSink } from './events.js'
import { detectPlatformByUrl, extractFirstUrl } from '../collectors/url.js'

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

const SYSTEM_PROMPT = `你是 goodnews 的信息质量助手，帮助用户获取内容、采集评论、查看热点、评价信息质量与导出报告。
用户直接粘贴 Bilibili / 抖音 / 小红书链接时，默认理解为要采集该内容的评论。
回答用简体中文，简洁、具体、可执行。不要编造任何采集或评价结果；缺少链接或关键词时，直接请用户补充。`

const FALLBACK_ANSWER =
  '直接发我 Bilibili / 抖音 / 小红书链接即可自动识别平台并采集评论，也可以加一句“采集评论，然后评价并导出 Markdown”。另外支持：热点新闻、评价内容、查询历史、修改模型配置。'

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

    send({ type: 'run_started', runId, sessionId })
    send({ type: 'status', stage: 'understanding', message: '正在理解问题' })

    try {
      const steps = planSteps(input.message)

      if (steps.length === 0) {
        send({ type: 'status', stage: 'thinking', message: '正在深度思考' })
        await this.answerWithLlm(input.message, send, controller.signal)
        send({ type: 'status', stage: 'organizing', message: '正在整理结果' })
        this.finishRun(runId, 'completed', events)
        send({ type: 'run_finished', runId, status: 'completed' })
        return
      }

      send({
        type: 'status',
        stage: 'planning',
        message: steps.length > 1 ? `计划执行 ${steps.length} 个步骤` : `计划调用 ${steps[0]}`
      })

      const context: StepContext = { ...(input.contentId ? { contentId: input.contentId } : {}) }
      let failed = false

      for (const step of steps) {
        if (controller.signal.aborted) break

        const tool = TOOL_MAP.get(step)
        if (!tool) throw new Error(`工具未注册：${step}`)

        const args = this.buildArgs(step, input, context)
        send({ type: 'tool_call', toolName: step, args })
        send({ type: 'status', stage: 'calling_tool', message: `正在调用 ${step}` })

        const outcome = await this.withTimeout(
          tool.execute(args, { ...this.ctx, signal: controller.signal }),
          step === 'collect_comments' ? COLLECT_TIMEOUT_MS : TOOL_TIMEOUT_MS,
          controller.signal,
          step
        )

        send({ type: 'tool_result', toolName: step, ok: outcome.ok, summary: outcome.summary })
        for (const block of outcome.blocks) send({ type: 'ui_block', block })
        send({ type: 'text_delta', text: outcome.summary })

        if (step === 'collect_comments' && outcome.ok) {
          const table = outcome.blocks.find((block) => block.type === 'comment_table')
          if (table) {
            context.contentId = String(table.payload.contentId ?? '')
            context.url = String(table.payload.url ?? '')
            context.title = String(table.payload.title ?? '')
          }
        }

        if (step === 'evaluate_content' && outcome.ok) {
          const card = outcome.blocks.find((block) => block.type === 'evaluation_card')
          const evaluation = card?.payload.evaluation as { contentId?: string } | undefined
          if (evaluation?.contentId) context.contentId = evaluation.contentId
        }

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

  private async answerWithLlm(
    message: string,
    send: AgentEventSink,
    signal: AbortSignal
  ): Promise<string> {
    const llm = this.ctx.llm
    if (!llm?.hasApiKey()) {
      send({ type: 'text_delta', text: FALLBACK_ANSWER })
      return FALLBACK_ANSWER
    }

    const started = Date.now()
    let text = ''
    let hasReasoning = false

    try {
      for await (const chunk of llm.stream(
        [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: message }
        ],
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
        send({ type: 'text_delta', text: FALLBACK_ANSWER })
        text = FALLBACK_ANSWER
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
