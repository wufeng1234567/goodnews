export type PostSseHandlers<T> = {
  onEvent: (event: T) => void
  signal?: AbortSignal
  errorMessage?: string
}

/** 通用 POST + ReadableStream SSE 读取器，复用全局热点与信息核查流式接口。 */
export async function readPostSse<T>(
  path: string,
  body: unknown,
  handlers: PostSseHandlers<T>
): Promise<void> {
  const response = await fetch(`/api/v1${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    ...(handlers.signal ? { signal: handlers.signal } : {})
  })

  if (!response.ok || !response.body) {
    throw new Error(`${handlers.errorMessage ?? '流式服务不可用'}（HTTP ${response.status}）`)
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  while (true) {
    const { done, value } = await reader.read()
    if (done) break

    buffer += decoder.decode(value, { stream: true })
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
        handlers.onEvent(JSON.parse(dataLines.join('\n')) as T)
      } catch {
        // 忽略心跳注释或非 JSON 事件块
      }
    }
  }
}
