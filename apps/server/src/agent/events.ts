import type { ApiError } from '@goodnews/contracts'

export const UI_BLOCK_TYPES = [
  'answer',
  'tool_status',
  'comment_table',
  'hot_list',
  'search_report',
  'blogger_digest',
  'evaluation_card',
  'diagnosis_card',
  'review_card',
  'wiki_card',
  'export_card',
  'source_list',
  'confirm',
  'error',
  'progress'
] as const
export type UiBlockType = (typeof UI_BLOCK_TYPES)[number]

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
  | { type: 'error'; error: ApiError }

export type AgentEventSink = (event: AgentEvent) => void
