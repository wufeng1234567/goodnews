import type { InjectionKey, Ref } from 'vue'
import type { CollectRecordDetail, CommentAuthorMeta, CommentInsightsResult } from '@/api/resources'

export type CollectRecordContext = {
  recordId: Ref<string>
  detail: Ref<CollectRecordDetail | null>
  loading: Ref<boolean>
  error: Ref<string | null>
  refresh: (silent?: boolean) => Promise<void>
  setCachedInsights: (res: CommentInsightsResult) => void
  recollecting: Ref<boolean>
  recollectProgress: Ref<string | null>
  recollectError: Ref<string | null>
  recollect: () => Promise<void>
  stopRecollect: () => Promise<void>
}

export const COLLECT_RECORD_CTX_KEY: InjectionKey<CollectRecordContext> = Symbol('collect-record-ctx')

export const COLLECT_PLATFORM_LABEL: Record<string, string> = {
  bilibili: 'B站',
  douyin: '抖音',
  xiaohongshu: '小红书',
  taobao: '淘宝/天猫',
  jd: '京东'
}

export const COLLECT_WARNING_TEXT: Record<string, string> = {
  douyin_detail_unavailable: '抖音详情接口未启用，标题为分享页尽力获取结果',
  douyin_replies_need_login: '抖音楼中楼需要登录态，本次仅采集一级评论',
  douyin_replies_failed: '部分抖音楼中楼采集失败',
  douyin_guest_mode: '抖音免登录访客模式：详情来自移动分享页，评论受匿名限制（安全无封号风险）',
  douyin_browser_assisted: '已通过本机隔离浏览器安全补齐抖音父热评与高赞楼中楼',
  douyin_rate_limited: '抖音触发频控保护（已自动进入 15 分钟冷却）',
  bilibili_rate_limited: 'B 站接口频控限流（-412/-352），已自动停机保留已采数据',
  bilibili_wbi_fallback: 'WBI 签名未就绪，已回退 classic 评论接口',
  bilibili_guest_top_preview: 'B站匿名访客仅返回前 3–4 条置顶/父热评（楼中楼热评已完整展开）；设置页登录可解锁多页父评',
  xiaohongshu_detail_unavailable: '未捕获到小红书笔记详情，标题为占位',
  xiaohongshu_zero_login_note_only: '免登录安全模式：仅提取笔记正文、标签与公开互动，零封号风险；如需分析评论请用「评价文本导入」',
  xiaohongshu_risk_cooldown: '小红书触发风控冷却（6小时内自动禁用评论抓包，保护账号）',
  xiaohongshu_sub_comments_blocked: '小红书子评论接口触发风控（错误码 300013），本次仅保留已加载的楼中楼，请稍后降低频率重试',
  xiaohongshu_replies_partial: '小红书部分楼中楼未展开（页面未加载完）',
  xiaohongshu_truncated: '已达到评论数量上限',
  xiaohongshu_comments_empty: '未捕获到评论，可能该笔记已关闭评论',
  taobao_auth_or_paste_required: '未绑定淘宝/天猫小号：默认安全探测不发全量评接口，可在设置页小号登录或改用零风控「评价文本导入」',
  taobao_risk_cooldown: '淘宝/天猫触发风控验证，已立即熔断保护并进入 6 小时冷却；请直接粘贴页面评价或 Network JSON 分析',
  jd_auth_or_paste_required: '京东匿名态受限未拉取全量评价，可在设置页登录小号、勾选小号低频取评，或改用零风控「评价文本导入」',
  jd_risk_cooldown: '京东触发频率/安全限制，已熔断冷却 2 小时保护账号',
  jd_comments_empty: '未捕获到京东文字评价（请确认登录状态或改用「评价文本导入」）',
  jd_dom_fallback: '京东接口未直接返回评价，已回退从页面可见评价提取'
}

export function formatPlatformLabel(platform: string | undefined): string {
  if (!platform) return '其他'
  return COLLECT_PLATFORM_LABEL[platform] ?? platform
}

export function formatCollectWarning(key: string): string {
  if (key.startsWith('jd_default_good:')) {
    const note = key.slice('jd_default_good:'.length).trim()
    return note ? `另含系统默认好评：${note}（无文字正文）` : '另含系统默认好评（无文字正文）'
  }
  return COLLECT_WARNING_TEXT[key] ?? key
}

export function formatShortTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function formatCompactCount(n: number): string {
  if (n >= 10000) return `${(n / 10000).toFixed(1).replace(/\.0$/, '')}万`
  return String(n)
}

export function formatAuthorMetaBadges(meta: CommentAuthorMeta | undefined | null): string[] {
  if (!meta) return []
  const badges: string[] = []
  if (meta.isUp) badges.push('UP主')
  if (meta.isAuthor) badges.push('作者')
  if (meta.isSellerReply) badges.push('商家')
  if (meta.isAppend) badges.push('追评')
  if (typeof meta.level === 'number') badges.push(`LV${meta.level}`)
  if (typeof meta.vipLabel === 'string' && meta.vipLabel) badges.push(meta.vipLabel)
  if (typeof meta.userLevel === 'string' && meta.userLevel) badges.push(meta.userLevel)
  if (meta.isPlus) badges.push('PLUS')
  if (typeof meta.sku === 'string' && meta.sku) badges.push(meta.sku)
  if (typeof meta.label === 'string' && meta.label && !meta.isAuthor) badges.push(meta.label)
  if (typeof meta.uniqueId === 'string' && meta.uniqueId) badges.push(`@${meta.uniqueId}`)
  return badges
}

export async function copyPlainText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}
