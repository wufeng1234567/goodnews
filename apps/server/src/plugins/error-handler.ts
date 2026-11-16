import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { ZodError } from 'zod'
import type { ApiError, ErrorCode } from '@goodnews/contracts'
import { ERROR_META } from '@goodnews/contracts'

function buildError(
  code: ErrorCode,
  message: string,
  requestId: string,
  details?: unknown
): ApiError {
  const meta = ERROR_META[code]
  return {
    code,
    message,
    retryable: meta.retryable,
    suggestion: meta.suggestion,
    requestId,
    ...(details === undefined ? {} : { details })
  }
}

function codeForStatus(statusCode: number): ErrorCode {
  if (statusCode === 404) return 'NOT_FOUND'
  if (statusCode === 403) return 'FORBIDDEN'
  if (statusCode === 413) return 'PAYLOAD_TOO_LARGE'
  if (statusCode === 429) return 'RATE_LIMITED'
  return 'INVALID_ARGUMENT'
}

export type ErrorHandlerOptions = {
  spaFallback?: boolean
}

export function registerErrorHandler(
  app: FastifyInstance,
  options: ErrorHandlerOptions = {}
): void {
  app.setNotFoundHandler((request: FastifyRequest, reply: FastifyReply) => {
    if (options.spaFallback && request.method === 'GET' && !request.url.startsWith('/api/')) {
      return reply.type('text/html').sendFile('index.html')
    }
    reply.code(404).send(buildError('NOT_FOUND', '接口不存在', request.id))
  })

  app.setErrorHandler((error: FastifyError, request: FastifyRequest, reply: FastifyReply) => {
    if (error instanceof ZodError) {
      reply.code(400).send(
        buildError(
          'INVALID_ARGUMENT',
          '请求参数校验失败',
          request.id,
          error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message }))
        )
      )
      return
    }

    const businessCode = (error as { code?: string }).code
    if (businessCode && businessCode in ERROR_META) {
      const code = businessCode as ErrorCode
      const statusMap: Record<string, number> = {
        AUTH_REQUIRED: 401,
        CAPABILITY_UNAVAILABLE: 409,
        RATE_LIMITED: 429,
        PLATFORM_BLOCKED: 423,
        EMPTY_RESULT: 422,
        MODEL_ERROR: 502,
        CANCELLED: 409,
        FORBIDDEN: 403,
        NOT_FOUND: 404,
        PAYLOAD_TOO_LARGE: 413
      }
      const status = statusMap[code] ?? 400
      request.log.warn({ err: error, code }, 'business error')
      reply.code(status).send(buildError(code, error.message, request.id))
      return
    }

    const statusCode = error.statusCode ?? 500
    if (statusCode >= 500) {
      request.log.error({ err: error }, 'request failed')
      reply.code(500).send(buildError('INTERNAL', '内部错误', request.id))
      return
    }

    request.log.warn({ err: error, statusCode }, 'request rejected')
    const code = codeForStatus(statusCode)
    const message = code === 'INVALID_ARGUMENT' ? error.message : ERROR_META[code].suggestion
    reply.code(statusCode).send(buildError(code, message, request.id))
  })
}
