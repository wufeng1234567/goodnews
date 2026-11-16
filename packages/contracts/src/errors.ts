import { z } from 'zod'

export const ERROR_CODES = [
  'INVALID_ARGUMENT',
  'NOT_FOUND',
  'FORBIDDEN',
  'PAYLOAD_TOO_LARGE',
  'AUTH_REQUIRED',
  'RATE_LIMITED',
  'NETWORK_TIMEOUT',
  'PLATFORM_BLOCKED',
  'EMPTY_RESULT',
  'MODEL_ERROR',
  'CAPABILITY_UNAVAILABLE',
  'CANCELLED',
  'INTERNAL'
] as const

export const errorCodeSchema = z.enum(ERROR_CODES)
export type ErrorCode = z.infer<typeof errorCodeSchema>

export const apiErrorSchema = z.object({
  code: errorCodeSchema,
  message: z.string().min(1),
  retryable: z.boolean(),
  suggestion: z.string(),
  requestId: z.string(),
  details: z.unknown().optional()
})
export type ApiError = z.infer<typeof apiErrorSchema>

export const ERROR_META: Record<ErrorCode, { retryable: boolean; suggestion: string }> = {
  INVALID_ARGUMENT: { retryable: false, suggestion: '请检查输入参数' },
  NOT_FOUND: { retryable: false, suggestion: '请检查接口路径' },
  FORBIDDEN: { retryable: false, suggestion: '仅允许通过本机地址访问' },
  PAYLOAD_TOO_LARGE: { retryable: false, suggestion: '请求体过大，请减小后重试' },
  AUTH_REQUIRED: { retryable: false, suggestion: '请先导入平台登录态' },
  RATE_LIMITED: { retryable: true, suggestion: '请求过于频繁，稍后自动重试' },
  NETWORK_TIMEOUT: { retryable: true, suggestion: '网络超时，正在重试' },
  PLATFORM_BLOCKED: { retryable: false, suggestion: '平台风控拦截，请切换网络或稍后再试' },
  EMPTY_RESULT: { retryable: false, suggestion: '未获取到数据，请更换关键词或链接' },
  MODEL_ERROR: { retryable: true, suggestion: '模型调用失败，可切换备用模型重试' },
  CAPABILITY_UNAVAILABLE: { retryable: false, suggestion: '当前能力不可用，请查看安装或登录指引' },
  CANCELLED: { retryable: false, suggestion: '任务已取消' },
  INTERNAL: { retryable: false, suggestion: '内部错误，请查看服务日志' }
}
