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
