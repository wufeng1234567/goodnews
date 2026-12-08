import { onUnmounted, ref } from 'vue'
import { cancelPlatformLogin, getPlatformLogin, type PlatformLoginView } from '@/api/resources'
import {
  clearPlatformAccountCookie,
  createPlatformAccount,
  deletePlatformAccount,
  listPlatformAccounts,
  resetPlatformAccountHealth,
  savePlatformAccountCookie,
  startPlatformAccountLogin,
  updatePlatformAccount,
  verifyAllPlatformAccounts,
  verifyPlatformAccount,
  type PlatformAccountBucketSummary,
  type PlatformAccountRole,
  type PlatformAccountView,
  type PlatformAccountsOverview,
  type SocialAccountPlatform
} from '@/api/platform-accounts'

const POLL_INTERVAL_MS = 1500

const emptyBucket = (): PlatformAccountBucketSummary => ({ total: 0, ready: 0, expired: 0, cooldown: 0 })

function isActiveLoginStatus(status: string): boolean {
  return status === 'pending' || status === 'needs_human'
}

export function usePlatformAccounts(options?: { sourceId?: string }) {
  const accounts = ref<PlatformAccountView[]>([])
  const byPlatform = ref<Record<SocialAccountPlatform, PlatformAccountBucketSummary>>({
    bilibili: emptyBucket(),
    douyin: emptyBucket(),
    xiaohongshu: emptyBucket(),
    taobao: emptyBucket(),
    jd: emptyBucket()
  })
  const summary = ref<PlatformAccountsOverview['summary']>({
    total: 0,
    ready: 0,
    expired: 0,
    cooldown: 0,
    unverified: 0
  })

  const loading = ref(false)
  const busyAccountId = ref<string | null>(null)
  const verifyingId = ref<string | null>(null)
  const verifyingAll = ref(false)
  const error = ref<string | null>(null)
  const notice = ref<string | null>(null)
  const activeLogins = ref<Record<string, PlatformLoginView>>({})
  const timers = new Map<string, ReturnType<typeof setTimeout>>()

  function emitPoolUpdated() {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('goodnews:platform-accounts-updated', {
          detail: { sourceId: options?.sourceId }
        })
      )
    }
  }

  function stopPoll(accountId: string) {
    const t = timers.get(accountId)
    if (t) {
      clearTimeout(t)
      timers.delete(accountId)
    }
  }

  onUnmounted(() => {
    for (const id of timers.keys()) stopPoll(id)
  })

  function applyOverview(overview: PlatformAccountsOverview) {
    accounts.value = overview.items
    byPlatform.value = overview.byPlatform
    summary.value = overview.summary
  }

  async function load() {
    loading.value = true
    error.value = null
    try {
      applyOverview(await listPlatformAccounts())
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '读取平台账号池失败'
    } finally {
      loading.value = false
    }
  }

  function applyLoginView(accountId: string, view: PlatformLoginView) {
    activeLogins.value = { ...activeLogins.value, [accountId]: view }
    if (isActiveLoginStatus(view.status)) return
    stopPoll(accountId)
    if (view.status === 'success') {
      notice.value = view.message
      void load()
      emitPoolUpdated()
    } else if (view.status === 'cancelled') {
      notice.value = view.message || '已取消登录'
    } else {
      error.value = view.message
    }
  }

  function schedulePoll(accountId: string, loginId: string) {
    stopPoll(accountId)
    const timer = setTimeout(async () => {
      try {
        const view = await getPlatformLogin(loginId)
        applyLoginView(accountId, view)
        if (isActiveLoginStatus(view.status)) {
          schedulePoll(accountId, loginId)
        }
      } catch (cause) {
        stopPoll(accountId)
        error.value = cause instanceof Error ? cause.message : '查询登录进度失败'
      }
    }, POLL_INTERVAL_MS)
    timers.set(accountId, timer)
  }

  async function addAccount(input: {
    platform: SocialAccountPlatform
    label?: string
    role?: PlatformAccountRole
    cookie?: string
    xsecToken?: string
    isDefault?: boolean
  }) {
    busyAccountId.value = '__create__'
    error.value = null
    notice.value = null
    try {
      const created = await createPlatformAccount(input)
      await load()
      emitPoolUpdated()
      notice.value = `已添加账号「${created.label}」`
      return created
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '新增账号失败'
      return null
    } finally {
      busyAccountId.value = null
    }
  }

  async function updateMeta(
    id: string,
    patch: { label?: string; role?: PlatformAccountRole; enabled?: boolean; isDefault?: boolean }
  ) {
    busyAccountId.value = id
    error.value = null
    notice.value = null
    try {
      await updatePlatformAccount(id, patch)
      await load()
      emitPoolUpdated()
      notice.value = '账号设置已更新'
      return true
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '更新账号设置失败'
      return false
    } finally {
      busyAccountId.value = null
    }
  }

  async function startLogin(id: string) {
    busyAccountId.value = id
    error.value = null
    notice.value = null
    try {
      const view = await startPlatformAccountLogin(id)
      applyLoginView(id, view)
      if (isActiveLoginStatus(view.status)) schedulePoll(id, view.loginId)
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '启动浏览器登录失败'
    } finally {
      busyAccountId.value = null
    }
  }

  async function cancelLogin(id: string) {
    const cur = activeLogins.value[id]
    if (!cur) return
    stopPoll(id)
    try {
      const view = await cancelPlatformLogin(cur.loginId)
      applyLoginView(id, view)
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '取消登录失败'
    }
  }

  async function saveCookie(id: string, cookie: string, xsecToken?: string) {
    if (!cookie.trim()) {
      error.value = 'Cookie 不能为空'
      return false
    }
    busyAccountId.value = id
    error.value = null
    notice.value = null
    try {
      await savePlatformAccountCookie(id, cookie.trim(), xsecToken?.trim() || undefined)
      await load()
      emitPoolUpdated()
      notice.value = 'Cookie 已加密保存；点击「测试校验」可核验登录态并识别账号信息'
      return true
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '保存 Cookie 失败'
      return false
    } finally {
      busyAccountId.value = null
    }
  }

  async function clearCookie(id: string) {
    busyAccountId.value = id
    error.value = null
    notice.value = null
    try {
      await clearPlatformAccountCookie(id)
      await load()
      emitPoolUpdated()
      notice.value = '已清除该账号的 Cookie'
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '清除 Cookie 失败'
    } finally {
      busyAccountId.value = null
    }
  }

  async function verify(id: string) {
    verifyingId.value = id
    error.value = null
    notice.value = null
    try {
      const updated = await verifyPlatformAccount(id)
      await load()
      emitPoolUpdated()
      if (updated.healthStatus === 'ready') {
        const display = updated.nickname || updated.handle || updated.accountUid || updated.label
        notice.value = `校验通过：${display}`
      } else {
        error.value = updated.lastError ?? '登录态未生效或已失效'
      }
      return updated
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '校验账号失败'
      return null
    } finally {
      verifyingId.value = null
    }
  }

  async function verifyAll(platform?: SocialAccountPlatform) {
    if (verifyingAll.value) return null
    verifyingAll.value = true
    error.value = null
    notice.value = null
    try {
      const overview = await verifyAllPlatformAccounts(platform)
      applyOverview(overview)
      emitPoolUpdated()
      notice.value = `批量校验完成：${overview.summary.ready}/${overview.summary.total} 可用`
      return overview
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '批量校验失败'
      return null
    } finally {
      verifyingAll.value = false
    }
  }

  async function resetHealth(id: string) {
    busyAccountId.value = id
    error.value = null
    notice.value = null
    try {
      await resetPlatformAccountHealth(id)
      await load()
      emitPoolUpdated()
      notice.value = '已重置账号健康状态'
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '重置失败'
    } finally {
      busyAccountId.value = null
    }
  }

  async function remove(id: string) {
    busyAccountId.value = id
    error.value = null
    notice.value = null
    try {
      await deletePlatformAccount(id)
      await load()
      emitPoolUpdated()
      notice.value = '已删除该账号'
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '删除账号失败'
    } finally {
      busyAccountId.value = null
    }
  }

  return {
    accounts,
    byPlatform,
    summary,
    loading,
    busyAccountId,
    verifyingId,
    verifyingAll,
    error,
    notice,
    activeLogins,
    load,
    addAccount,
    updateMeta,
    startLogin,
    cancelLogin,
    saveCookie,
    clearCookie,
    verify,
    verifyAll,
    resetHealth,
    remove
  }
}
