import { apiFetch } from './client'
import type { PlatformAutoAuthInput } from './global-hot'
import type { PlatformLoginView } from './resources'

export type XAccountRole = 'main' | 'worker'

export type XAccountHealthStatus = 'ready' | 'cooldown' | 'expired' | 'suspended' | 'unknown'

export type XAccountSearchStatus = 'ok' | 'restricted' | 'unknown'

export type XAccountView = {
  id: string
  label: string
  role: XAccountRole
  enabled: boolean
  isDefault: boolean
  handle: string | null
  displayName: string | null
  xUserId: string | null
  avatarUrl: string | null
  email: string | null
  hasCookie: boolean
  cookieMasked: string | null
  hasAutoAuth: boolean
  autoEmailMasked: string | null
  hasAutoPin: boolean
  healthStatus: XAccountHealthStatus
  searchStatus: XAccountSearchStatus
  cooldownUntil: string | null
  consecutive429: number
  requestsToday: number
  lastUsedAt: string | null
  lastCheckedAt: string | null
  lastError: string | null
  busy: boolean
  createdAt: string
  updatedAt: string
}

export type XSchedulerConfig = {
  maxConcurrent: number
  allowMainFallback: boolean
  cooldownBaseMinutes: number
}

export type XAccountsOverview = {
  items: XAccountView[]
  scheduler: XSchedulerConfig
  summary: {
    total: number
    ready: number
    workersReady: number
    searchOk: number
    cooldown: number
    expired: number
    suspended: number
  }
}

export function listXAccounts(): Promise<XAccountsOverview> {
  return apiFetch<XAccountsOverview>('/x/accounts')
}

export function createXAccount(input: {
  label?: string
  role?: XAccountRole
  email?: string | null
  cookie?: string
  autoAuth?: PlatformAutoAuthInput
  isDefault?: boolean
}): Promise<XAccountView> {
  return apiFetch<XAccountView>('/x/accounts', {
    method: 'POST',
    body: JSON.stringify(input)
  })
}

export function updateXAccount(
  id: string,
  input: {
    label?: string
    role?: XAccountRole
    email?: string | null
    enabled?: boolean
    isDefault?: boolean
  }
): Promise<XAccountView> {
  return apiFetch<XAccountView>(`/x/accounts/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(input)
  })
}

export function saveXAccountCookie(id: string, cookie: string): Promise<XAccountView> {
  return apiFetch<XAccountView>(`/x/accounts/${encodeURIComponent(id)}/cookie`, {
    method: 'PUT',
    body: JSON.stringify({ cookie })
  })
}

export function saveXAccountAutoAuth(
  id: string,
  input: PlatformAutoAuthInput
): Promise<XAccountView> {
  return apiFetch<XAccountView>(`/x/accounts/${encodeURIComponent(id)}/auto-auth`, {
    method: 'PUT',
    body: JSON.stringify(input)
  })
}

export function clearXAccountAutoAuth(id: string): Promise<XAccountView> {
  return apiFetch<XAccountView>(`/x/accounts/${encodeURIComponent(id)}/auto-auth`, {
    method: 'DELETE'
  })
}

export function startXAccountLogin(id: string): Promise<PlatformLoginView> {
  return apiFetch<PlatformLoginView>(`/x/accounts/${encodeURIComponent(id)}/login`, {
    method: 'POST',
    body: '{}'
  })
}

export function verifyXAccount(id: string): Promise<XAccountView> {
  return apiFetch<XAccountView>(`/x/accounts/${encodeURIComponent(id)}/verify`, {
    method: 'POST',
    body: '{}'
  })
}

export function verifyAllXAccounts(): Promise<XAccountsOverview> {
  return apiFetch<XAccountsOverview>('/x/accounts/verify-all', {
    method: 'POST',
    body: '{}'
  })
}

export function resetXAccountHealth(id: string): Promise<XAccountView> {
  return apiFetch<XAccountView>(`/x/accounts/${encodeURIComponent(id)}/reset-health`, {
    method: 'POST',
    body: '{}'
  })
}

export function deleteXAccount(id: string): Promise<{ id: string; removed: boolean }> {
  return apiFetch<{ id: string; removed: boolean }>(`/x/accounts/${encodeURIComponent(id)}`, {
    method: 'DELETE'
  })
}

export function updateXScheduler(
  patch: Partial<XSchedulerConfig>
): Promise<XSchedulerConfig> {
  return apiFetch<XSchedulerConfig>('/x/scheduler', {
    method: 'PUT',
    body: JSON.stringify(patch)
  })
}
