import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { PlatformAutoAuthInput } from '@/api/global-hot'
import type {
  PlatformAccountRole,
  PlatformAccountView,
  SocialAccountPlatform
} from '@/api/platform-accounts'
import type { PlatformLoginView } from '@/api/resources'
import type { XAccountView, XAccountSearchStatus, XSchedulerConfig } from '@/api/x-accounts'
import { usePlatformAccounts } from './usePlatformAccounts'
import { useXAccounts } from './useXAccounts'

export type AccountPoolPlatform = SocialAccountPlatform | 'x'
export type AccountPoolRouteTab = 'all' | AccountPoolPlatform
export type UnifiedHealthStatus = 'ready' | 'cooldown' | 'expired' | 'suspended' | 'unknown'

export const ACCOUNT_PLATFORMS: ReadonlyArray<{
  id: AccountPoolPlatform
  label: string
  shortLabel: string
}> = [
  { id: 'jd', label: '京东', shortLabel: '京东' },
  { id: 'taobao', label: '淘宝 / 天猫', shortLabel: '淘宝天猫' },
  { id: 'xiaohongshu', label: '小红书', shortLabel: '小红书' },
  { id: 'douyin', label: '抖音', shortLabel: '抖音' },
  { id: 'bilibili', label: 'B站', shortLabel: 'B站' },
  { id: 'x', label: 'X (Twitter)', shortLabel: 'X' }
]

export const ACCOUNT_PLATFORM_TABS: ReadonlyArray<{
  id: AccountPoolRouteTab
  label: string
}> = [{ id: 'all', label: '全部' }, ...ACCOUNT_PLATFORMS.map((p) => ({ id: p.id, label: p.shortLabel }))]

export const PLATFORM_LABEL_MAP: Record<AccountPoolPlatform, string> = {
  jd: '京东',
  taobao: '淘宝 / 天猫',
  xiaohongshu: '小红书',
  douyin: '抖音',
  bilibili: 'B站',
  x: 'X (Twitter)'
}

export const PLATFORM_SHORT_LABEL_MAP: Record<AccountPoolPlatform, string> = {
  jd: '京东',
  taobao: '淘宝天猫',
  xiaohongshu: '小红书',
  douyin: '抖音',
  bilibili: 'B站',
  x: 'X'
}

export type UnifiedAccountItem = {
  id: string
  platform: AccountPoolPlatform
  label: string
  role: PlatformAccountRole
  enabled: boolean
  isDefault: boolean
  primaryName: string | null
  secondaryName: string | null
  uid: string | null
  email: string | null
  avatarUrl: string | null
  hasCookie: boolean
  cookieMasked: string | null
  cookieKeys: string[]
  profileDirName: string | null
  metaTags: string[]
  healthStatus: UnifiedHealthStatus
  searchStatus: XAccountSearchStatus | null
  cooldownUntil: string | null
  requestsToday: number
  lastLoginAt: string | null
  lastCheckedAt: string | null
  lastError: string | null
  hasAutoAuth: boolean
  autoEmailMasked: string | null
  hasAutoPin: boolean
}

export type PlatformBucketCounts = {
  total: number
  ready: number
  cooldown: number
  expired: number
  suspended: number
}

const emptyBucket = (): PlatformBucketCounts => ({
  total: 0,
  ready: 0,
  cooldown: 0,
  expired: 0,
  suspended: 0
})

export function isAccountPoolPlatform(val: unknown): val is AccountPoolPlatform {
  return (
    typeof val === 'string' &&
    ACCOUNT_PLATFORMS.some((item) => item.id === val)
  )
}

export function isAccountPoolRouteTab(val: unknown): val is AccountPoolRouteTab {
  return val === 'all' || isAccountPoolPlatform(val)
}

export function formatUnifiedHealthLabel(
  acc: Pick<UnifiedAccountItem, 'hasCookie' | 'healthStatus'>,
  compact = false
): string {
  if (!acc.hasCookie) return '未登录'
  if (acc.healthStatus === 'suspended') return '已冻结'
  if (acc.healthStatus === 'cooldown') return compact ? '冷却' : '冷却中'
  if (acc.healthStatus === 'expired') return compact ? '失效' : '已失效'
  if (acc.healthStatus === 'unknown') return '待校验'
  return '可用'
}

export function cooldownRemainText(until: string | null): string {
  if (!until) return ''
  const mins = Math.max(1, Math.ceil((Date.parse(until) - Date.now()) / 60_000))
  return `剩余约 ${mins} 分钟`
}

export function formatShortTime(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function avatarInitial(acc: Pick<UnifiedAccountItem, 'primaryName' | 'secondaryName' | 'label' | 'platform'>): string {
  const raw = (acc.primaryName || acc.secondaryName || acc.label || PLATFORM_SHORT_LABEL_MAP[acc.platform]).replace(/^@/, '').trim()
  return (raw[0] || 'U').toUpperCase()
}

function buildSocialMetaTags(acc: PlatformAccountView): string[] {
  const m = acc.loginMeta
  const tags: string[] = []
  if (typeof m.level === 'number') tags.push(`LV${m.level}`)
  if (typeof m.levelName === 'string' && m.levelName) tags.push(m.levelName)
  if (typeof m.vipLabel === 'string' && m.vipLabel) tags.push(m.vipLabel)
  else if (m.isVip === true) tags.push('大会员')
  if (m.isPlus === true) tags.push('PLUS会员')
  if (typeof m.redId === 'string' && m.redId) tags.push(`红书号:${m.redId}`)
  if (typeof m.mobile === 'string' && m.mobile) tags.push(`手机:${m.mobile}`)
  if (m.hasMtopToken === true) tags.push('MTOP签名')
  return tags
}

function normalizeSocialAccount(acc: PlatformAccountView): UnifiedAccountItem {
  const primaryName = acc.nickname || acc.handle || null
  const secondaryName = acc.nickname && acc.handle && acc.handle !== acc.nickname ? acc.handle : null
  const uid = acc.accountUid ?? (!acc.nickname ? null : acc.handle) ?? null
  return {
    id: acc.id,
    platform: acc.platform,
    label: acc.label,
    role: acc.role,
    enabled: acc.enabled,
    isDefault: acc.isDefault,
    primaryName,
    secondaryName,
    uid,
    email: null,
    avatarUrl: acc.avatarUrl,
    hasCookie: acc.hasCookie,
    cookieMasked: acc.cookieMasked,
    cookieKeys: acc.cookieKeys,
    profileDirName: acc.profileDirName,
    metaTags: buildSocialMetaTags(acc),
    healthStatus: acc.healthStatus,
    searchStatus: null,
    cooldownUntil: acc.cooldownUntil,
    requestsToday: acc.requestsToday,
    lastLoginAt: acc.lastLoginAt,
    lastCheckedAt: acc.lastCheckedAt,
    lastError: acc.lastError,
    hasAutoAuth: false,
    autoEmailMasked: null,
    hasAutoPin: false
  }
}

function normalizeXAccount(acc: XAccountView): UnifiedAccountItem {
  return {
    id: acc.id,
    platform: 'x',
    label: acc.label,
    role: acc.role,
    enabled: acc.enabled,
    isDefault: acc.isDefault,
    primaryName: acc.handle ? `@${acc.handle}` : null,
    secondaryName: acc.displayName || null,
    uid: acc.xUserId ?? null,
    email: acc.email ?? null,
    avatarUrl: acc.avatarUrl,
    hasCookie: acc.hasCookie,
    cookieMasked: acc.cookieMasked,
    cookieKeys: [],
    profileDirName: null,
    metaTags: [],
    healthStatus: acc.healthStatus,
    searchStatus: acc.searchStatus,
    cooldownUntil: acc.cooldownUntil,
    requestsToday: acc.requestsToday,
    lastLoginAt: null,
    lastCheckedAt: acc.lastCheckedAt,
    lastError: acc.lastError,
    hasAutoAuth: acc.hasAutoAuth,
    autoEmailMasked: acc.autoEmailMasked,
    hasAutoPin: acc.hasAutoPin
  }
}

export function isAccountReady(acc: Pick<UnifiedAccountItem, 'enabled' | 'hasCookie' | 'healthStatus'>): boolean {
  return acc.enabled && acc.hasCookie && acc.healthStatus === 'ready'
}

export function useUnifiedAccounts(options?: { onXMutated?: () => void }) {
  const sourceId = `unified-${Math.random().toString(36).slice(2, 9)}`
  const pool = usePlatformAccounts({ sourceId })
  const xPool = useXAccounts({ sourceId })

  const error = ref<string | null>(null)
  const notice = ref<string | null>(null)
  let cookieRefreshTimer: ReturnType<typeof setTimeout> | null = null

  function clearFeedback() {
    error.value = null
    notice.value = null
    pool.error.value = null
    pool.notice.value = null
    xPool.error.value = null
    xPool.notice.value = null
  }

  watch(
    () => [pool.error.value, pool.notice.value] as const,
    ([err, msg]) => {
      if (err) {
        error.value = err
        notice.value = null
      } else if (msg) {
        notice.value = msg
        error.value = null
      }
    }
  )

  watch(
    () => [xPool.error.value, xPool.notice.value] as const,
    ([err, msg]) => {
      if (err) {
        error.value = err
        notice.value = null
      } else if (msg) {
        notice.value = msg
        error.value = null
      }
    }
  )

  const accounts = computed<UnifiedAccountItem[]>(() => {
    const grouped = new Map<AccountPoolPlatform, UnifiedAccountItem[]>()
    for (const p of ACCOUNT_PLATFORMS) grouped.set(p.id, [])
    for (const acc of pool.accounts.value) {
      grouped.get(acc.platform)?.push(normalizeSocialAccount(acc))
    }
    const xList = grouped.get('x')
    if (xList) {
      for (const acc of xPool.accounts.value) xList.push(normalizeXAccount(acc))
    }
    return ACCOUNT_PLATFORMS.flatMap((p) => grouped.get(p.id) ?? [])
  })

  const byPlatform = computed<Record<AccountPoolPlatform, PlatformBucketCounts>>(() => {
    const map: Record<AccountPoolPlatform, PlatformBucketCounts> = {
      jd: emptyBucket(),
      taobao: emptyBucket(),
      xiaohongshu: emptyBucket(),
      douyin: emptyBucket(),
      bilibili: emptyBucket(),
      x: emptyBucket()
    }
    for (const acc of accounts.value) {
      const bucket = map[acc.platform]
      bucket.total += 1
      if (isAccountReady(acc)) bucket.ready += 1
      if (acc.healthStatus === 'cooldown') bucket.cooldown += 1
      if (acc.healthStatus === 'expired') bucket.expired += 1
      if (acc.healthStatus === 'suspended') bucket.suspended += 1
    }
    return map
  })

  const summary = computed<PlatformBucketCounts>(() => {
    const out = emptyBucket()
    for (const p of ACCOUNT_PLATFORMS) {
      const b = byPlatform.value[p.id]
      out.total += b.total
      out.ready += b.ready
      out.cooldown += b.cooldown
      out.expired += b.expired
      out.suspended += b.suspended
    }
    return out
  })

  const loading = computed(() => pool.loading.value || xPool.loading.value)
  const busyAccountId = computed(() => pool.busyAccountId.value ?? xPool.busyAccountId.value)
  const verifyingId = computed(() => pool.verifyingId.value ?? xPool.verifyingId.value)
  const verifyingAll = computed(() => pool.verifyingAll.value || xPool.verifyingAll.value)

  function getActiveLogin(platform: AccountPoolPlatform, id: string): PlatformLoginView | null {
    return platform === 'x' ? (xPool.activeLogins.value[id] ?? null) : (pool.activeLogins.value[id] ?? null)
  }

  function isLoginRunning(platform: AccountPoolPlatform, id: string): boolean {
    const s = getActiveLogin(platform, id)?.status
    return s === 'pending' || s === 'needs_human'
  }

  async function load() {
    await Promise.all([pool.load(), xPool.load()])
  }

  async function addAccount(input: {
    platform: AccountPoolPlatform
    label?: string
    role?: PlatformAccountRole
    email?: string | null
    cookie?: string
    xsecToken?: string
    isDefault?: boolean
  }): Promise<{ id: string; platform: AccountPoolPlatform; hasCookie: boolean } | null> {
    clearFeedback()
    if (input.platform === 'x') {
      const created = await xPool.addAccount({
        ...(input.label ? { label: input.label } : {}),
        ...(input.role ? { role: input.role } : {}),
        ...(input.email !== undefined ? { email: input.email } : {}),
        ...(input.cookie ? { cookie: input.cookie } : {}),
        ...(input.isDefault !== undefined ? { isDefault: input.isDefault } : {})
      })
      return created ? { id: created.id, platform: 'x', hasCookie: created.hasCookie } : null
    }
    const created = await pool.addAccount({
      platform: input.platform,
      ...(input.label ? { label: input.label } : {}),
      ...(input.role ? { role: input.role } : {}),
      ...(input.cookie ? { cookie: input.cookie } : {}),
      ...(input.xsecToken ? { xsecToken: input.xsecToken } : {}),
      ...(input.isDefault !== undefined ? { isDefault: input.isDefault } : {})
    })
    return created ? { id: created.id, platform: created.platform, hasCookie: created.hasCookie } : null
  }

  async function updateMeta(
    platform: AccountPoolPlatform,
    id: string,
    patch: { label?: string; role?: PlatformAccountRole; email?: string | null; enabled?: boolean; isDefault?: boolean }
  ): Promise<boolean> {
    clearFeedback()
    if (platform === 'x') return xPool.updateMeta(id, patch)
    return pool.updateMeta(id, {
      ...(patch.label !== undefined ? { label: patch.label } : {}),
      ...(patch.role !== undefined ? { role: patch.role } : {}),
      ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
      ...(patch.isDefault !== undefined ? { isDefault: patch.isDefault } : {})
    })
  }

  async function startLogin(platform: AccountPoolPlatform, id: string) {
    clearFeedback()
    if (platform === 'x') {
      await xPool.startLogin(id)
      return
    }
    await pool.startLogin(id)
  }

  async function resumeLogin(platform: AccountPoolPlatform, id: string) {
    clearFeedback()
    if (platform === 'x') {
      await xPool.resumeLogin(id)
    }
  }

  async function cancelLogin(platform: AccountPoolPlatform, id: string) {
    if (platform === 'x') {
      await xPool.cancelLogin(id)
      return
    }
    await pool.cancelLogin(id)
  }

  async function saveCookie(
    platform: AccountPoolPlatform,
    id: string,
    payload: { cookie: string; authToken?: string; ct0?: string; xsecToken?: string }
  ): Promise<boolean> {
    clearFeedback()
    if (platform === 'x') {
      let cookie = payload.cookie.trim()
      if (!cookie && payload.authToken?.trim() && payload.ct0?.trim()) {
        cookie = `auth_token=${payload.authToken.trim()}; ct0=${payload.ct0.trim()}`
      }
      const ok = await xPool.saveCookie(id, cookie)
      if (!ok) return false
      const xAcc = xPool.accounts.value.find((a) => a.id === id)
      if (xAcc && (!xAcc.handle || !xAcc.email)) {
        if (cookieRefreshTimer) clearTimeout(cookieRefreshTimer)
        cookieRefreshTimer = setTimeout(() => {
          cookieRefreshTimer = null
          void xPool.load()
        }, 1200)
      }
      return true
    }
    return pool.saveCookie(id, payload.cookie, payload.xsecToken)
  }

  async function clearCookie(platform: AccountPoolPlatform, id: string) {
    if (platform === 'x') return
    clearFeedback()
    await pool.clearCookie(id)
  }

  async function saveAutoAuth(id: string, input: PlatformAutoAuthInput) {
    clearFeedback()
    return xPool.saveAutoAuth(id, input)
  }

  async function clearAutoAuth(id: string) {
    clearFeedback()
    return xPool.clearAutoAuth(id)
  }

  async function verify(platform: AccountPoolPlatform, id: string) {
    clearFeedback()
    if (platform === 'x') {
      await xPool.verify(id)
      return
    }
    await pool.verify(id)
  }

  async function verifyAll(tab?: AccountPoolRouteTab) {
    clearFeedback()
    if (tab === 'x') {
      await xPool.verifyAll(false)
      return
    }
    if (tab && tab !== 'all') {
      await pool.verifyAll(tab)
      return
    }
    const [socialRes, xRes] = await Promise.all([pool.verifyAll(), xPool.verifyAll(false)])
    const readyCount = (socialRes?.summary.ready ?? 0) + (xRes?.summary.ready ?? 0)
    const totalCount = (socialRes?.summary.total ?? 0) + (xRes?.summary.total ?? 0)
    if (!error.value && totalCount > 0) {
      notice.value = `批量校验完成：总计 ${readyCount}/${totalCount} 可用`
    }
  }

  async function resetHealth(platform: AccountPoolPlatform, id: string) {
    clearFeedback()
    if (platform === 'x') {
      await xPool.resetHealth(id)
      return
    }
    await pool.resetHealth(id)
  }

  async function remove(platform: AccountPoolPlatform, id: string) {
    clearFeedback()
    if (platform === 'x') {
      await xPool.remove(id)
      return
    }
    await pool.remove(id)
  }

  function saveScheduler(patch: Partial<XSchedulerConfig>) {
    clearFeedback()
    return xPool.saveScheduler(patch)
  }

  function onExternalSocialUpdated(event: Event) {
    const detail = (event as CustomEvent<{ sourceId?: string }>).detail
    if (detail?.sourceId === sourceId) return
    void pool.load()
  }

  function onExternalXUpdated(event: Event) {
    const detail = (event as CustomEvent<{ sourceId?: string }>).detail
    if (detail?.sourceId !== sourceId) {
      void xPool.load()
    }
    options?.onXMutated?.()
  }

  onMounted(() => {
    window.addEventListener('goodnews:platform-accounts-updated', onExternalSocialUpdated)
    window.addEventListener('goodnews:x-accounts-updated', onExternalXUpdated)
  })

  onBeforeUnmount(() => {
    window.removeEventListener('goodnews:platform-accounts-updated', onExternalSocialUpdated)
    window.removeEventListener('goodnews:x-accounts-updated', onExternalXUpdated)
    if (cookieRefreshTimer) clearTimeout(cookieRefreshTimer)
  })

  return {
    accounts,
    byPlatform,
    summary,
    xSummary: xPool.summary,
    scheduler: xPool.scheduler,
    savingScheduler: xPool.savingScheduler,
    loading,
    busyAccountId,
    verifyingId,
    verifyingAll,
    error,
    notice,
    getActiveLogin,
    isLoginRunning,
    load,
    addAccount,
    updateMeta,
    startLogin,
    resumeLogin,
    cancelLogin,
    saveCookie,
    clearCookie,
    saveAutoAuth,
    clearAutoAuth,
    verify,
    verifyAll,
    resetHealth,
    remove,
    saveScheduler
  }
}
