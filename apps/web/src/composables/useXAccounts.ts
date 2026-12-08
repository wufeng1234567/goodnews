import { computed, onUnmounted, ref } from 'vue'
import { resumePlatformLogin, type PlatformAutoAuthInput } from '@/api/global-hot'
import { cancelPlatformLogin, getPlatformLogin, type PlatformLoginView } from '@/api/resources'
import {
  clearXAccountAutoAuth,
  createXAccount,
  deleteXAccount,
  listXAccounts,
  resetXAccountHealth,
  saveXAccountAutoAuth,
  saveXAccountCookie,
  startXAccountLogin,
  updateXAccount,
  updateXScheduler,
  verifyAllXAccounts,
  verifyXAccount,
  type XAccountRole,
  type XAccountView,
  type XAccountsOverview,
  type XSchedulerConfig
} from '@/api/x-accounts'

const POLL_INTERVAL_MS = 1500

function isActiveLoginStatus(status: string): boolean {
  return status === 'pending' || status === 'needs_human'
}

export function useXAccounts(options?: { sourceId?: string }) {
  function emitXAccountsUpdated() {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('goodnews:x-accounts-updated', {
          detail: { sourceId: options?.sourceId }
        })
      )
    }
  }
  const accounts = ref<XAccountView[]>([])
  const scheduler = ref<XSchedulerConfig>({
    maxConcurrent: 2,
    allowMainFallback: true,
    cooldownBaseMinutes: 15
  })
  const summary = ref<XAccountsOverview['summary']>({
    total: 0,
    ready: 0,
    workersReady: 0,
    searchOk: 0,
    cooldown: 0,
    expired: 0,
    suspended: 0
  })

  const loading = ref(false)
  const busyAccountId = ref<string | null>(null)
  const verifyingId = ref<string | null>(null)
  const verifyingAll = ref(false)
  const savingScheduler = ref(false)
  const error = ref<string | null>(null)
  const notice = ref<string | null>(null)
  // 单次会话仅自动补全一次缺失 handle/email，防止异常账号反复触发外网请求
  let autoVerifiedOnce = false

  const activeLogins = ref<Record<string, PlatformLoginView>>({})
  const timers = new Map<string, ReturnType<typeof setTimeout>>()

  function stopPoll(accountId: string) {
    const t = timers.get(accountId)
    if (t) {
      clearTimeout(t)
      timers.delete(accountId)
    }
  }

  onUnmounted(() => {
    for (const accountId of timers.keys()) {
      stopPoll(accountId)
    }
  })

  function applyOverview(overview: XAccountsOverview) {
    accounts.value = overview.items
    scheduler.value = overview.scheduler
    summary.value = overview.summary
  }

  async function verifyAll(silent = false): Promise<XAccountsOverview | null> {
    if (verifyingAll.value) return null
    verifyingAll.value = true
    if (!silent) {
      error.value = null
      notice.value = null
    }
    try {
      const overview = await verifyAllXAccounts()
      applyOverview(overview)
      if (!silent) {
        const restricted = overview.items.filter(
          (a) => a.hasCookie && a.healthStatus !== 'suspended' && a.searchStatus === 'restricted'
        ).length
        const extras: string[] = []
        if (overview.summary.suspended > 0) extras.push(`${overview.summary.suspended} 个已冻结`)
        if (restricted > 0) extras.push(`${restricted} 个搜索受限`)
        notice.value =
          extras.length > 0
            ? `批量校验完成：${overview.summary.ready}/${overview.summary.total} 可用，${extras.join('，')}`
            : `批量校验完成：${overview.summary.ready}/${overview.summary.total} 可用`
        emitXAccountsUpdated()
      }
      return overview
    } catch (cause) {
      if (!silent) {
        error.value = cause instanceof Error ? cause.message : '批量校验账号失败'
      }
      return null
    } finally {
      verifyingAll.value = false
    }
  }

  async function load() {
    let shouldAutoVerify = false
    loading.value = true
    error.value = null
    try {
      const overview = await listXAccounts()
      applyOverview(overview)
      if (
        !autoVerifiedOnce &&
        overview.items.some((acc) => acc.hasCookie && (!acc.handle || !acc.email))
      ) {
        autoVerifiedOnce = true
        shouldAutoVerify = true
      }
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '读取 X 账号列表失败'
    } finally {
      loading.value = false
    }
    if (shouldAutoVerify) {
      void verifyAll(true)
    }
  }

  function applyLoginView(accountId: string, view: PlatformLoginView) {
    activeLogins.value = { ...activeLogins.value, [accountId]: view }
    if (isActiveLoginStatus(view.status)) return

    stopPoll(accountId)
    if (view.status === 'success') {
      notice.value = view.message
      void load()
      emitXAccountsUpdated()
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
        error.value = cause instanceof Error ? cause.message : '查询 X 登录进度失败'
      }
    }, POLL_INTERVAL_MS)
    timers.set(accountId, timer)
  }

  async function addAccount(input: {
    label?: string
    role?: XAccountRole
    email?: string | null
    cookie?: string
    isDefault?: boolean
  }) {
    busyAccountId.value = '__create__'
    error.value = null
    notice.value = null
    try {
      const created = await createXAccount(input)
      await load()
      emitXAccountsUpdated()
      notice.value = `已添加 X 账号「${created.label}」`
      return created
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '新增 X 账号失败'
      return null
    } finally {
      busyAccountId.value = null
    }
  }

  async function updateMeta(
    id: string,
    patch: {
      label?: string
      role?: XAccountRole
      email?: string | null
      enabled?: boolean
      isDefault?: boolean
    }
  ) {
    busyAccountId.value = id
    error.value = null
    notice.value = null
    try {
      await updateXAccount(id, patch)
      await load()
      emitXAccountsUpdated()
      notice.value = '账号配置已更新'
      return true
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '更新账号配置失败'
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
      const view = await startXAccountLogin(id)
      applyLoginView(id, view)
      if (isActiveLoginStatus(view.status)) {
        schedulePoll(id, view.loginId)
      }
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '启动 X 登录失败'
    } finally {
      busyAccountId.value = null
    }
  }

  async function resumeLogin(id: string) {
    const cur = activeLogins.value[id]
    if (!cur) return
    busyAccountId.value = id
    error.value = null
    try {
      const view = await resumePlatformLogin(cur.loginId)
      applyLoginView(id, view)
      if (isActiveLoginStatus(view.status)) schedulePoll(id, cur.loginId)
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '复检 X 登录失败'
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
      error.value = cause instanceof Error ? cause.message : '取消 X 登录失败'
    }
  }

  async function saveCookie(id: string, cookie: string) {
    if (!cookie.trim()) {
      error.value = 'Cookie 不能为空'
      return false
    }
    busyAccountId.value = id
    error.value = null
    notice.value = null
    try {
      await saveXAccountCookie(id, cookie.trim())
      await load()
      emitXAccountsUpdated()
      notice.value = 'Cookie 已加密保存；点击「校验」可立即识别账号 @handle'
      return true
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '保存 X Cookie 失败'
      return false
    } finally {
      busyAccountId.value = null
    }
  }

  async function saveAutoAuth(id: string, input: PlatformAutoAuthInput) {
    busyAccountId.value = id
    error.value = null
    notice.value = null
    try {
      await saveXAccountAutoAuth(id, input)
      await load()
      emitXAccountsUpdated()
      notice.value = '自动登录凭据已加密保存'
      return true
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '保存自动凭据失败'
      return false
    } finally {
      busyAccountId.value = null
    }
  }

  async function clearAutoAuth(id: string) {
    busyAccountId.value = id
    error.value = null
    notice.value = null
    try {
      await clearXAccountAutoAuth(id)
      await load()
      emitXAccountsUpdated()
      notice.value = '已清除自动登录凭据'
      return true
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '清除自动凭据失败'
      return false
    } finally {
      busyAccountId.value = null
    }
  }

  async function verify(id: string) {
    verifyingId.value = id
    error.value = null
    notice.value = null
    try {
      const updated = await verifyXAccount(id)
      await load()
      emitXAccountsUpdated()
      if (updated.healthStatus === 'ready') {
        notice.value = `校验通过：${updated.handle ? `@${updated.handle}` : updated.label}`
      } else {
        error.value = updated.lastError ?? '账号状态异常'
      }
      return updated
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '校验账号失败'
      return null
    } finally {
      verifyingId.value = null
    }
  }

  async function resetHealth(id: string) {
    busyAccountId.value = id
    error.value = null
    notice.value = null
    try {
      await resetXAccountHealth(id)
      await load()
      emitXAccountsUpdated()
      notice.value = '已重置账号冷却/健康状态'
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
      await deleteXAccount(id)
      await load()
      emitXAccountsUpdated()
      notice.value = '已移除该 X 账号'
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '删除账号失败'
    } finally {
      busyAccountId.value = null
    }
  }

  async function saveScheduler(patch: Partial<XSchedulerConfig>) {
    savingScheduler.value = true
    error.value = null
    try {
      scheduler.value = await updateXScheduler(patch)
      emitXAccountsUpdated()
      notice.value = '多账号调度策略已保存'
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '更新调度策略失败'
    } finally {
      savingScheduler.value = false
    }
  }

  const readyAccounts = computed(() =>
    accounts.value.filter((a) => a.enabled && a.hasCookie && a.healthStatus !== 'expired')
  )

  return {
    accounts,
    scheduler,
    summary,
    readyAccounts,
    loading,
    busyAccountId,
    verifyingId,
    verifyingAll,
    savingScheduler,
    error,
    notice,
    activeLogins,
    load,
    addAccount,
    updateMeta,
    startLogin,
    resumeLogin,
    cancelLogin,
    saveCookie,
    saveAutoAuth,
    clearAutoAuth,
    verify,
    verifyAll,
    resetHealth,
    remove,
    saveScheduler
  }
}
