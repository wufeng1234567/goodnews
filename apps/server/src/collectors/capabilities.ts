import type { PlatformAuthMode, PlatformRiskLevel } from '@goodnews/contracts'
import { getDouyinCooldownUntil } from './douyin.js'
import { getJdCooldownUntil } from './jd.js'
import { getTaobaoCooldownUntil } from './taobao.js'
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
    safeDefault: '全免登录（WBI 匿名签名 + buvid3 访客指纹），支持置顶热评与完整 sort=2 楼中楼热评',
    antiBanNotes: [
      '翻页与楼中楼内置 350–650ms 抖动节流，遇 -412/-352 立即停机保数据；匿名访客态父评由平台限前 3–4 条，楼中楼仍可多页展开'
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
    safeDefault: '默认免登录移动分享页 _ROUTER_DATA 详情 + 访客评论；需抓楼中楼时安全切换隔离浏览器同源抓取',
    antiBanNotes: [
      '浏览器辅助模式带 8s 超时哨兵，子楼展开间隔 2.5–4.5s；遇 403/429/验证码立即停机冷却 15 分钟'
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
    safeDefault: '默认免登录仅提正文、标签与公开首屏评论（0 封号风险）；热评深度分析建议走「评价导入」',
    antiBanNotes: [
      '默认绝不启动自动化浏览器或携带主号 Cookie，参考 XHS-Downloader 移除自动滚动',
      '受限评论模式硬封顶 60 条且优先点最热楼中楼，命中 300013/验证码立即熔断停机并冷却 6 小时'
    ],
    cooldownUntil: null
  },
  {
    id: 'taobao',
    available: true,
    reason: 'ok',
    authMode: 'login_guarded',
    riskLevel: 'high',
    supportedTargets: ['淘宝商品 (item.taobao.com)', '天猫商品 (detail.tmall.com)', '淘口令短链 (e.tb.cn)'],
    safeDefault: '默认无 Cookie 仅安全探测商品信息；全量热评与追评建议绑非主力小号或直接粘贴网页/JSON 导入',
    antiBanNotes: [
      '采用独立浏览器隔离目录与 MTOP 签名，严禁破解滑块/x5sec；命中 RGV587/验证码立即零重试停机并冷却 6 小时'
    ],
    cooldownUntil: null
  },
  {
    id: 'jd',
    available: true,
    reason: 'ok',
    authMode: 'login_guarded',
    riskLevel: 'high',
    supportedTargets: ['京东商品 (item.jd.com)', '京东手机页 (item.m.jd.com)', '京享短链 (3.cn)'],
    safeDefault: '支持热评、差评痛点与买家追评/回复联动提取；匿名受限时支持非主力小号受限抓包或零风控粘贴导入',
    antiBanNotes: [
      '翻页严格节流 1.5–3.8s，遇 passport 登录页或 risk_handler 安全验证立即停机并冷却 2 小时'
    ],
    cooldownUntil: null
  }
]

export function platformCapabilityList(): PlatformCapability[] {
  const dyCooldown = getDouyinCooldownUntil()
  const xhsRisk = getXiaohongshuRiskState()
  const tbCooldown = getTaobaoCooldownUntil()
  const jdCooldown = getJdCooldownUntil()

  return PLATFORM_CAPABILITIES.map((item) => ({
    ...item,
    supportedTargets: [...item.supportedTargets],
    antiBanNotes: [...item.antiBanNotes],
    cooldownUntil:
      item.id === 'douyin'
        ? dyCooldown
        : item.id === 'xiaohongshu'
          ? xhsRisk.cooldownUntil
          : item.id === 'taobao'
            ? tbCooldown
            : item.id === 'jd'
              ? jdCooldown
              : null
  }))
}
