import type { PlatformAuthMode, PlatformRiskLevel } from '@goodnews/contracts'
import { getDouyinCooldownUntil } from './douyin.js'
import type { Platform } from './types.js'
import { getXiaohongshuRiskState } from './xiaohongshu-public.js'

export type PlatformCapability = {
  id: Platform
  available: boolean
  reason: 'ok' | 'not_configured' | 'not_logged_in'
  authMode: PlatformAuthMode
  riskLevel: PlatformRiskLevel
  supportedTargets: string[]
  safeDefault: string
  antiBanNotes: string[]
  cooldownUntil: string | null
}

/**
 * 统一能力矩阵：路由、前端与 Agent 共用同一份判定，明确各平台免登录边界与防风控保护策略。
 */
export const PLATFORM_CAPABILITIES: PlatformCapability[] = [
  {
    id: 'bilibili',
    available: true,
    reason: 'ok',
    authMode: 'guest_free',
    riskLevel: 'low',
    supportedTargets: ['视频链接 (BV/av/b23.tv)', 'UP主主页 (space.bilibili.com)'],
    safeDefault: '全免登录（WBI 匿名签名 + buvid3 访客指纹），支持视频评论、楼中楼与 UP 主投稿列表',
    antiBanNotes: [
      '翻页与楼中楼内置 350–650ms 抖动节流，遇 -412/-352 立即停止请求保已采数据'
    ],
    cooldownUntil: null
  },
  {
    id: 'douyin',
    available: true,
    reason: 'ok',
    authMode: 'guest_first',
    riskLevel: 'low',
    supportedTargets: ['分享短链 (v.douyin.com)', '视频链接 (douyin.com/video)'],
    safeDefault: '默认免登录访客态（移动分享页 _ROUTER_DATA 详情 + 匿名一级评论，零主号风险）',
    antiBanNotes: [
      '详情优先走无 Cookie 移动分享页；翻页 550–950ms 节流，遇 403/429 自动进入 15 分钟冷却'
    ],
    cooldownUntil: null
  },
  {
    id: 'xiaohongshu',
    available: true,
    reason: 'ok',
    authMode: 'login_guarded',
    riskLevel: 'high',
    supportedTargets: ['笔记链接 (explore/discovery/xhslink/rednote)'],
    safeDefault: '默认免登录仅提正文与图文（0 封号风险）；评论分析强烈建议走「评价文本导入」',
    antiBanNotes: [
      '默认绝不启动自动化浏览器或携带主号 Cookie，参考 XHS-Downloader 移除自动滚动',
      '受限评论模式硬封顶 60 条、最多 6 轮慢速翻页，命中 300013/验证码立即熔断停机并冷却 6 小时'
    ],
    cooldownUntil: null
  }
]

export function platformCapabilityList(): PlatformCapability[] {
  const dyCooldown = getDouyinCooldownUntil()
  const xhsRisk = getXiaohongshuRiskState()

  return PLATFORM_CAPABILITIES.map((item) => ({
    ...item,
    supportedTargets: [...item.supportedTargets],
    antiBanNotes: [...item.antiBanNotes],
    cooldownUntil:
      item.id === 'douyin'
        ? dyCooldown
        : item.id === 'xiaohongshu'
          ? xhsRisk.cooldownUntil
          : null
  }))
}
