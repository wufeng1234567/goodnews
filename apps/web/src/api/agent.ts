import type { AgentEvent } from '@/types/agent'

export type StreamHandlers = {
  onEvent: (event: AgentEvent) => void
  signal?: AbortSignal
  sessionId?: string
  /** 本条消息附带的图片上传 id，供支持视觉的模型直接读取。 */
  imageIds?: string[]
  /** 是否允许本次运行使用联网搜索与网页直读工具。 */
  webSearch?: boolean
}

export async function streamAgentRun(message: string, handlers: StreamHandlers): Promise<void> {
  const response = await fetch('/api/v1/agent/runs', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      message,
      ...(handlers.sessionId ? { sessionId: handlers.sessionId } : {}),
      ...(handlers.imageIds && handlers.imageIds.length > 0
        ? { imageIds: handlers.imageIds }
        : {}),
      ...(handlers.webSearch !== undefined ? { webSearch: handlers.webSearch } : {})
    }),
    signal: handlers.signal
  })

  if (!response.ok || !response.body) {
    throw new Error(`Agent 服务不可用（HTTP ${response.status}）`)
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  while (true) {
    const { done, value } = await reader.read()
    if (done) break

    buffer += decoder.decode(value, { stream: true })

    // SSE 分隔符可能是 \n\n，也可能被中间层规范化为 \r\n\r\n
    let match = buffer.match(/\r?\n\r?\n/)
    while (match && match.index !== undefined) {
      const chunk = buffer.slice(0, match.index)
      buffer = buffer.slice(match.index + match[0].length)
      match = buffer.match(/\r?\n\r?\n/)

      const dataLines = chunk
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trim())

      if (dataLines.length === 0) continue

      try {
        handlers.onEvent(JSON.parse(dataLines.join('\n')) as AgentEvent)
      } catch {
        // 忽略无法解析的心跳/注释
      }
    }
  }
}
