export const SOCIAL_ACCOUNT_PLATFORMS = ['bilibili', 'douyin', 'xiaohongshu', 'taobao', 'jd'] as const
export type SocialAccountPlatform = (typeof SOCIAL_ACCOUNT_PLATFORMS)[number]

export type PlatformAccountRole = 'main' | 'worker'
export type PlatformAccountHealthStatus = 'ready' | 'cooldown' | 'expired' | 'unknown'

export type PlatformAccountView = {
  id: string
  platform: SocialAccountPlatform
  label: string
  role: PlatformAccountRole
  enabled: boolean
  isDefault: boolean
  nickname: string | null
  handle: string | null
  accountUid: string | null
  avatarUrl: string | null
  loginMeta: Record<string, string | number | boolean>
  hasCookie: boolean
  cookieMasked: string | null
  cookieKeys: string[]
  hasXsecToken: boolean
  hasProfileDir: boolean
  profileDirName: string
  healthStatus: PlatformAccountHealthStatus
  cooldownUntil: string | null
  requestsToday: number
  lastLoginAt: string | null
  lastUsedAt: string | null
  lastCheckedAt: string | null
  lastError: string | null
  busy: boolean
  createdAt: string
  updatedAt: string
}

export type PlatformAccountBucketSummary = {
  total: number
  ready: number
  expired: number
  cooldown: number
}

export type PlatformAccountsOverview = {
  items: PlatformAccountView[]
  byPlatform: Record<SocialAccountPlatform, PlatformAccountBucketSummary>
  summary: {
    total: number
    ready: number
    expired: number
    cooldown: number
    unverified: number
  }
}
