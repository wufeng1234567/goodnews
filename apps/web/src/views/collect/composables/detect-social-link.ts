export type SocialLinkPlatform = 'bilibili' | 'douyin' | 'xiaohongshu'

export const SOCIAL_PLATFORM_LABELS: Record<SocialLinkPlatform, string> = {
  bilibili: 'Bilibili',
  douyin: '抖音',
  xiaohongshu: '小红书'
}

const BILIBILI_RE =
  /(?:https?:\/\/)?(?:www\.|m\.|space\.)?(?:bilibili\.com\/(?:video|bangumi|opus|\d+)|b23\.tv\/)/i
const BILIBILI_SPACE_RE = /(?:https?:\/\/)?space\.bilibili\.com\/(\d+)/i
const BILIBILI_BV_RE = /\bBV1[0-9A-Za-z]{10}\b/
const DOUYIN_RE = /(?:https?:\/\/)?(?:www\.|m\.|v\.)?(?:douyin\.com|iesdouyin\.com)\//i
const XHS_RE = /(?:https?:\/\/)?(?:www\.|m\.)?(?:xiaohongshu\.com|rednote\.com|xhslink\.(?:com|cn))\//i

/** 识别输入是否为 Bilibili / 抖音 / 小红书链接或分享文案。 */
export function detectSocialPlatform(input: string): SocialLinkPlatform | null {
  const trimmed = input.trim()
  if (!trimmed) return null
  if (BILIBILI_RE.test(trimmed) || BILIBILI_BV_RE.test(trimmed)) return 'bilibili'
  if (DOUYIN_RE.test(trimmed)) return 'douyin'
  if (XHS_RE.test(trimmed)) return 'xiaohongshu'
  return null
}

/** 识别 B 站 UP 主主页链接并提取 mid。 */
export function detectBilibiliCreatorSpace(input: string): string | null {
  const match = input.trim().match(BILIBILI_SPACE_RE)
  return match?.[1] ?? null
}
