import { randomUUID } from 'node:crypto'
import { ZodError } from 'zod'
import type { ApiError, ErrorCode } from '@goodnews/contracts'
import { ERROR_META } from '@goodnews/contracts'
import type { Db } from '../infra/db/connection.js'
import { TOOL_MAP, type ToolContext, type ToolName } from './tools.js'
import type { AgentEvent, AgentEventSink } from './events.js'

export type RunInput = {
  sessionId?: string
  message: string
  contentId?: string
}

export type AgentRunOptions = {
  runId: string
  sessionId: string
}

const TOOL_TIMEOUT_MS = 60_000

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

function detectUrl(message: string): string | null {
  const match = message.match(/https?:\/\/[^\s"'<>]+/)
  return match?.[0] ?? null
}

function routeIntent(message: string): ToolName | 'chat' {
  const hasUrl = detectUrl(message) !== null
  if (hasUrl && /评价|核查|评估|质量/.test(message)) return 'evaluate_content'
  if (/评论|采集|抓取/.test(message)) return 'collect_comments'
  if (/热点|新闻|搜索|资讯/.test(message)) return 'fetch_hot'
  if (/导出|下载/.test(message)) return 'export_report'
  if (/历史|记录|回放/.test(message)) return 'history_query'
  if (/模型|设置|配置/.test(message)) return 'model_config'
  if (hasUrl) return 'evaluate_content'
  return 'chat'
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
    const sessionId = options?.sessionId ?? this.ensureSession(input.message)
    const controller = new AbortController()
    this.active.set(runId, controller)

    const events: AgentEvent[] = []
    const send: AgentEventSink = (event) => {
      events.push(event)
      emit(event)
    }

    this.startRun(runId, sessionId)

    send({ type: 'run_started', runId, sessionId })
    send({ type: 'status', stage: 'understanding', message: '正在理解问题' })

    try {
      const intent = routeIntent(input.message)
      if (intent === 'chat') {
        send({ type: 'status', stage: 'organizing', message: '正在整理结果' })
        const answer =
          '我可以帮你：采集评论（发我 B 站链接 + “采集评论”）、获取热点（如“热点 人工智能”）、评价内容（发链接或文本 + “评价”）、导出报告、查询历史、修改模型配置。'
        send({ type: 'text_delta', text: answer })
        send({
          type: 'ui_block',
          block: {
            type: 'answer',
            version: 1,
            payload: { text: answer },
            actions: []
          }
        })
        this.finishRun(runId, 'completed', events)
        send({ type: 'run_finished', runId, status: 'completed' })
        return
      }

      send({ type: 'status', stage: 'planning', message: `计划调用 ${intent}` })
      const tool = TOOL_MAP.get(intent)
      if (!tool) {
        throw new Error(`工具未注册：${intent}`)
      }

      const args = this.buildArgs(intent, input)
      send({ type: 'tool_call', toolName: intent, args })
      send({ type: 'status', stage: 'calling_tool', message: `正在调用 ${intent}` })

      const outcome = await this.withTimeout(
        tool.execute(args, this.ctx),
        TOOL_TIMEOUT_MS,
        controller.signal,
        intent
      )

      send({
        type: 'tool_result',
        toolName: intent,
        ok: outcome.ok,
        summary: outcome.summary
      })

      for (const block of outcome.blocks) {
        send({ type: 'ui_block', block })
      }

      send({ type: 'status', stage: 'reporting', message: '正在生成报告' })
      send({ type: 'text_delta', text: outcome.summary })

      if (!outcome.ok && outcome.error) {
        send({ type: 'error', error: outcome.error })
        this.finishRun(runId, 'failed', events)
        send({ type: 'run_finished', runId, status: 'failed' })
        return
      }

      this.finishRun(runId, 'completed', events)
      send({ type: 'run_finished', runId, status: 'completed' })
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

  private buildArgs(intent: ToolName, input: RunInput): Record<string, unknown> {
    const url = detectUrl(input.message)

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
        const text = input.message.replace(url ?? '', '').trim() || (url ?? '')
        return {
          content: {
            type: url ? 'url' : 'text',
            text: text || '（无正文，仅依据链接）',
            ...(url ? { url, sourceUrls: [url] } : {})
          },
          claims: []
        }
      }
      case 'export_report':
        return { format: 'md', ...(input.contentId ? { contentId: input.contentId } : {}) }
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

  private startRun(runId: string, sessionId: string): void {
    const now = new Date().toISOString()
    this.db
      .prepare(
        `INSERT INTO agent_runs (id, session_id, status, steps_json, tool_calls_json, started_at)
         VALUES (?, ?, 'running', '[]', '[]', ?)`
      )
      .run(runId, sessionId, now)
  }

  private finishRun(
    runId: string,
    status: 'completed' | 'cancelled' | 'failed',
    events: AgentEvent[]
  ): void {
    this.db
      .prepare('UPDATE agent_runs SET status = ?, steps_json = ?, finished_at = ? WHERE id = ?')
      .run(status, JSON.stringify(events).slice(0, 500_000), new Date().toISOString(), runId)
  }
}
