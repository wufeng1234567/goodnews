import { computed, onScopeDispose, ref } from 'vue'
import { streamAgentRun } from '@/api/agent'
import { getAgentSession, recognizeUpload, type UploadedFile } from '@/api/resources'
import type { AgentEvent, AgentStage, ChatMessage, ToolTrace } from '@/types/agent'

let counter = 0
function nextId(): string {
  counter += 1
  return `m-${counter}`
}

export function useAgentChat() {
  const messages = ref<ChatMessage[]>([])
  const running = ref(false)
  const stage = ref<{ stage: AgentStage; message: string } | null>(null)
  const sessionId = ref<string | null>(null)
  let controller: AbortController | null = null

  const hasMessages = computed(() => messages.value.length > 0)

  const elapsed = ref(0)
  let clock: ReturnType<typeof setInterval> | null = null

  function stopClock(): void {
    if (clock !== null) {
      clearInterval(clock)
      clock = null
    }
  }

  function startClock(): void {
    stopClock()
    elapsed.value = 0
    clock = setInterval(() => {
      elapsed.value += 1
    }, 1000)
  }

  onScopeDispose(stopClock)

  function append(
    role: ChatMessage['role'],
    text = '',
    attachments: UploadedFile[] = []
  ): ChatMessage {
    const message: ChatMessage = {
      id: nextId(),
      role,
      text,
      reasoning: '',
      reasoningSecs: null,
      blocks: [],
      parts: [],
      ...(attachments.length > 0 ? { attachments } : {}),
      tools: [],
      error: null
    }
    messages.value.push(message)
    // 必须返回数组中的响应式代理；返回原始对象时，后续 text/reasoning 自增不会触发视图更新
    return messages.value[messages.value.length - 1] as ChatMessage
  }

  function applyEvent(target: ChatMessage, event: AgentEvent): void {
    switch (event.type) {
      case 'run_started':
        sessionId.value = event.sessionId
        break
      case 'status':
        stage.value = { stage: event.stage, message: event.message }
        break
      case 'reasoning_delta':
        target.reasoning += event.text
        break
      case 'reasoning_done':
        target.reasoningSecs = event.secs
        break
      case 'tool_call':
        target.tools.push({
          name: event.toolName,
          ...(event.label ? { label: event.label } : {}),
          args: event.args,
          ok: null,
          summary: ''
        })
        break
      case 'tool_result': {
        const tool = [...target.tools].reverse().find((item) => item.name === event.toolName)
        if (tool) {
          tool.ok = event.ok
          tool.summary = event.summary
          if (event.label) tool.label = event.label
        } else {
          target.tools.push({
            name: event.toolName,
            ...(event.label ? { label: event.label } : {}),
            args: {},
            ok: event.ok,
            summary: event.summary
          })
        }
        break
      }
      case 'text_delta': {
        target.text += event.text
        const parts = (target.parts ??= [])
        const last = parts[parts.length - 1]
        if (last && last.kind === 'text') {
          last.text += event.text
        } else {
          parts.push({ kind: 'text', text: event.text })
        }
        break
      }
      case 'ui_block':
        target.blocks.push(event.block)
        ;(target.parts ??= []).push({ kind: 'block', block: event.block })
        break
      case 'error':
        target.error = event.error
        break
      default:
        break
    }
  }

  async function ensureOcr(attachments: UploadedFile[]): Promise<void> {
    await Promise.all(
      attachments
        .filter((item) => item.kind === 'image' && !item.ocrText)
        .map(async (item) => {
          try {
            const text = await recognizeUpload(item.id)
            if (text) item.ocrText = text
          } catch {
            // 补识别失败不影响发送
          }
        })
    )
  }

  async function send(text: string, attachments: UploadedFile[] = []): Promise<void> {
    const trimmed = text.trim()
    if ((!trimmed && attachments.length === 0) || running.value) return

    append('user', trimmed, attachments)
    const assistant = append('assistant')
    running.value = true
    stage.value = { stage: 'understanding', message: '正在理解问题' }
    startClock()
    controller = new AbortController()

    await ensureOcr(attachments)

    const docBlocks = attachments
      .filter((item) => item.kind === 'document' && item.text)
      .map((item) => `[文档：${item.name}]\n${item.text}`)
      .join('\n\n')

    const ocrBlocks = attachments
      .filter((item) => item.kind === 'image' && item.ocrText)
      .map((item) => `[图片文字：${item.name}]\n${item.ocrText}`)
      .join('\n\n')

    const textBlocks = [docBlocks, ocrBlocks].filter(Boolean).join('\n\n')
    const hasUnreadableImage = attachments.some((item) => item.kind === 'image' && !item.ocrText)

    const attachmentBlock =
      attachments.length > 0
        ? `${textBlocks ? `\n\n${textBlocks}` : ''}\n\n[本条消息附带的文件]\n${attachments
            .map((item, index) => `${index + 1}. ${item.name}：${item.url}`)
            .join('\n')}${hasUnreadableImage ? '\n\n（该图片未提取到 OCR 文字。）' : ''}`
        : ''

    try {
      await streamAgentRun(`${trimmed}${attachmentBlock}`, {
        signal: controller.signal,
        ...(sessionId.value ? { sessionId: sessionId.value } : {}),
        imageIds: attachments.filter((item) => item.kind === 'image').map((item) => item.id),
        webSearch: true,
        onEvent: (event) => applyEvent(assistant, event)
      })
    } catch (error) {
      if (!controller.signal.aborted) {
        assistant.error = {
          code: 'NETWORK_TIMEOUT',
          message: error instanceof Error ? error.message : '连接失败',
          retryable: true,
          suggestion: '请确认后端已启动',
          requestId: 'client'
        }
      }
    } finally {
      running.value = false
      stage.value = null
      stopClock()
      controller = null
    }
  }

  function stop(): void {
    controller?.abort()
    stage.value = { stage: 'cancelled', message: '已停止' }
  }

  function reset(): void {
    messages.value = []
    stage.value = null
    sessionId.value = null
  }

  function addToolTrace(messageId: string, trace: ToolTrace): void {
    const target = messages.value.find((item) => item.id === messageId)
    if (target) target.tools.push(trace)
  }

  async function loadSession(loadId: string): Promise<void> {
    const detail = await getAgentSession(loadId)
    messages.value = []
    sessionId.value = loadId
    stage.value = null

    for (const run of detail.runs) {
      if (run.inputText) append('user', run.inputText)
      const assistant = append('assistant')
      const events = Array.isArray(run.events) ? (run.events as AgentEvent[]) : []
      for (const event of events) {
        // 历史状态不应污染当前运行状态条
        if (event.type === 'run_started' || event.type === 'run_finished') continue
        if (event.type === 'status') continue
        applyEvent(assistant, event)
      }

      if (run.status === 'failed' && !assistant.error) {
        assistant.error = {
          code: 'INTERNAL',
          message: '上次运行失败',
          retryable: true,
          suggestion: '可以点击重试',
          requestId: run.id
        }
      }
    }
  }

  async function retry(messageId: string): Promise<void> {
    const index = messages.value.findIndex((message) => message.id === messageId)
    if (index <= 0) return

    let userText = ''
    for (let i = index - 1; i >= 0; i -= 1) {
      const message = messages.value[i]
      if (message?.role === 'user') {
        userText = message.text
        break
      }
    }
    if (!userText) return
    await send(userText)
  }

  return {
    messages,
    running,
    stage,
    elapsed,
    sessionId,
    hasMessages,
    send,
    stop,
    reset,
    loadSession,
    retry,
    addToolTrace
  }
}
