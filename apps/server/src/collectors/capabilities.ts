import type { Platform } from './types.js'

export type PlatformCapability = {
  id: Platform
  available: boolean
  reason: 'ok' | 'not_configured' | 'not_logged_in'
}

/**
 * 统一能力矩阵：路由、前端与 Agent 共用同一份判定，避免三处硬编码漂移。
 * - Bilibili：详情、一级评论、楼中楼均可匿名使用（Cookie 可提高深翻页通过率）
 * - 抖音：详情需要 secsdk 签名，当前仅一级评论与楼中楼（楼中楼需登录态）
 * - 小红书：详情与评论均通过页面 API 捕获，必须已登录并提供带 xsec_token 的链接
 */
export const PLATFORM_CAPABILITIES: PlatformCapability[] = [
  { id: 'bilibili', available: true, reason: 'ok' },
  { id: 'douyin', available: true, reason: 'ok' },
  { id: 'xiaohongshu', available: true, reason: 'not_logged_in' }
]

export function platformCapabilityList(): PlatformCapability[] {
  return PLATFORM_CAPABILITIES.map((item) => ({ ...item }))
}