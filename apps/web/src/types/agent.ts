import type { UploadedFile } from '@/api/resources'

export type UiBlockType =
  | 'answer'
  | 'tool_status'
  | 'comment_table'
  | 'hot_list'
  | 'search_report'
  | 'blogger_digest'
  | 'evaluation_card'
  | 'diagnosis_card'
  | 'review_card'
  | 'wiki_card'
  | 'export_card'
  | 'source_list'
  | 'confirm'
  | 'error'
  | 'progress'

export type UiBlock = {
  type: UiBlockType
  version: 1
  payload: Record<string, unknown>
  actions: Array<{ id: string; label: string }>
}

export type AgentStage =
  | 'understanding'
  | 'thinking'
  | 'planning'
  | 'calling_tool'
  | 'tool_progress'
  | 'organizing'
  | 'reporting'
  | 'done'
  | 'failed'
  | 'cancelled'

export type ApiErrorBody = {
  code: string
  message: string
  retryable: boolean
  suggestion: string
  requestId: string
  details?: unknown
}

export type AgentEvent =
  | { type: 'run_started'; runId: string; sessionId: string }
  | { type: 'status'; stage: AgentStage; message: string }
  | { type: 'tool_call'; toolName: string; label?: string; args: Record<string, unknown> }
  | { type: 'tool_result'; toolName: string; label?: string; ok: boolean; summary: string }
  | { type: 'reasoning_delta'; text: string }
  | { type: 'reasoning_done'; secs: number }
  | { type: 'text_delta'; text: string }
  | { type: 'ui_block'; block: UiBlock }
  | { type: 'run_finished'; runId: string; status: 'completed' | 'cancelled' | 'failed' }
  | { type: 'error'; error: ApiErrorBody }

export type ToolTrace = {
  name: string
  label?: string
  args: Record<string, unknown>
  ok: boolean | null
  summary: string
}

export type ChatMessagePart =
  | { kind: 'text'; text: string }
  | { kind: 'block'; block: UiBlock }

export type ChatMessage = {
  id: string
  role: 'user' | 'assistant'
  text: string
  reasoning: string
  reasoningSecs: number | null
  blocks: UiBlock[]
  /** 按事件到达顺序排列的文本片段与卡片，保证渲染顺序与模型输出一致。 */
  parts?: ChatMessagePart[]
  attachments?: UploadedFile[]
  tools: ToolTrace[]
  error: ApiErrorBody | null
}
