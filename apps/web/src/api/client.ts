import type { ApiErrorBody } from '@/types/agent'

export class ApiRequestError extends Error {
  readonly code: string
  readonly status: number
  readonly retryable: boolean
  readonly suggestion: string

  constructor(status: number, body: ApiErrorBody | null) {
    super(body?.message ?? `请求失败（HTTP ${status}）`)
    this.name = 'ApiRequestError'
    this.status = status
    this.code = body?.code ?? 'INTERNAL'
    this.retryable = body?.retryable ?? false
    this.suggestion = body?.suggestion ?? ''
  }
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  if (init.body !== undefined && init.body !== null && !headers.has('content-type')) {
    headers.set('content-type', 'application/json')
  }

  const response = await fetch(`/api/v1${path}`, { ...init, headers })

  if (!response.ok) {
    let body: ApiErrorBody | null = null
    try {
      body = (await response.json()) as ApiErrorBody
    } catch {
      body = null
    }
    throw new ApiRequestError(response.status, body)
  }

  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}
