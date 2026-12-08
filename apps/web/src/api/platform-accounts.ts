import { apiFetch } from './client'
import type { PlatformLoginView } from './resources'

export type SocialAccountPlatform = 'bilibili' | 'douyin' | 'xiaohongshu' | 'taobao' | 'jd'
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

export function listPlatformAccounts(platform?: SocialAccountPlatform): Promise<PlatformAccountsOverview> {
  const qs = platform ? `?platform=${encodeURIComponent(platform)}` : ''
  return apiFetch<PlatformAccountsOverview>(`/platform-accounts${qs}`)
}

export function createPlatformAccount(input: {
  platform: SocialAccountPlatform
  label?: string
  role?: PlatformAccountRole
  cookie?: string
  xsecToken?: string
  isDefault?: boolean
}): Promise<PlatformAccountView> {
  return apiFetch<PlatformAccountView>('/platform-accounts', {
    method: 'POST',
    body: JSON.stringify(input)
  })
}

export function updatePlatformAccount(
  id: string,
  input: {
    label?: string
    role?: PlatformAccountRole
    enabled?: boolean
    isDefault?: boolean
  }
): Promise<PlatformAccountView> {
  return apiFetch<PlatformAccountView>(`/platform-accounts/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(input)
  })
}

export function savePlatformAccountCookie(
  id: string,
  cookie: string,
  xsecToken?: string
): Promise<PlatformAccountView> {
  return apiFetch<PlatformAccountView>(`/platform-accounts/${encodeURIComponent(id)}/cookie`, {
    method: 'PUT',
    body: JSON.stringify({ cookie, ...(xsecToken ? { xsecToken } : {}) })
  })
}

export function clearPlatformAccountCookie(id: string): Promise<PlatformAccountView> {
  return apiFetch<PlatformAccountView>(`/platform-accounts/${encodeURIComponent(id)}/cookie`, {
    method: 'DELETE'
  })
}

export function startPlatformAccountLogin(id: string): Promise<PlatformLoginView> {
  return apiFetch<PlatformLoginView>(`/platform-accounts/${encodeURIComponent(id)}/login`, {
    method: 'POST',
    body: '{}'
  })
}

export function verifyPlatformAccount(id: string): Promise<PlatformAccountView> {
  return apiFetch<PlatformAccountView>(`/platform-accounts/${encodeURIComponent(id)}/verify`, {
    method: 'POST',
    body: '{}'
  })
}

export function verifyAllPlatformAccounts(platform?: SocialAccountPlatform): Promise<PlatformAccountsOverview> {
  const qs = platform ? `?platform=${encodeURIComponent(platform)}` : ''
  return apiFetch<PlatformAccountsOverview>(`/platform-accounts/verify-all${qs}`, {
    method: 'POST',
    body: '{}'
  })
}

export function resetPlatformAccountHealth(id: string): Promise<PlatformAccountView> {
  return apiFetch<PlatformAccountView>(`/platform-accounts/${encodeURIComponent(id)}/reset-health`, {
    method: 'POST',
    body: '{}'
  })
}

export function deletePlatformAccount(id: string): Promise<{ id: string; removed: boolean }> {
  return apiFetch<{ id: string; removed: boolean }>(`/platform-accounts/${encodeURIComponent(id)}`, {
    method: 'DELETE'
  })
}
