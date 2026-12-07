import { onBeforeUnmount, ref, type InjectionKey } from 'vue'
import {
  clearPlatformAutoAuth,
  listGlobalHotSources,
  resumePlatformLogin,
  savePlatformAutoAuth,
  type PlatformAutoAuthInput,
  type ProxyStatus,
  type XAuthStatusView
} from '@/api/global-hot'
import {
  cancelPlatformLogin,
  getPlatformLogin,
  removePlatformCredential,
  savePlatformCredential,
  startPlatformLogin,
  type PlatformLoginStatus,
  type PlatformLoginView
} from '@/api/resources'

const POLL_INTERVAL_MS = 1500

function isActiveLoginStatus(status: PlatformLoginStatus): boolean {
  return status === 'pending' || status === 'needs_human'
}

export function useSharedXAuth() {
  const proxy = ref<ProxyStatus>({ enabled: false, serverMasked: null, source: 'none' })
  const xAuth = ref<XAuthStatusView>({
    loggedIn: false,
    status: 'auth_required',
    cookieMasked: null,
    updatedAt: null,
    hasAutoAuth: false,
    autoEmailMasked: null,
    hasAutoPin: false,
    activeLogin: null
  })
  const xLogin = ref<PlatformLoginView | null>(null)
  const xLoginBusy = ref(false)
  const xResuming = ref(false)
  const xAuthBusy = ref(false)
  const xAuthError = ref<string | null>(null)
  const xAuthNotice = ref<string | null>(null)
  const authVersion = ref(0)

  let loginPollTimer: ReturnType<typeof setTimeout> | null = null

  function stopLoginPolling() {
    if (loginPollTimer) {
      clearTimeout(loginPollTimer)
      loginPollTimer = null
    }
  }

  onBeforeUnmount(() => {
    stopLoginPolling()
  })

  function applySourcesMeta(nextProxy: ProxyStatus, nextXAuth: XAuthStatusView) {
    proxy.value = nextProxy
    xAuth.value = nextXAuth
    if (nextXAuth.activeLogin && !xLogin.value) {
      applyXLoginView(nextXAuth.activeLogin)
      if (isActiveLoginStatus(nextXAuth.activeLogin.status)) {
        scheduleLoginPoll(nextXAuth.activeLogin.loginId)
      }
    }
  }

  async function refreshAuthMeta(bumpVersion = true) {
    try {
      const res = await listGlobalHotSources()
      applySourcesMeta(res.proxy, res.xAuth)
      if (bumpVersion) authVersion.value += 1
    } catch {
      // 允许在首次挂载网络异常时静默降级
    }
  }

  function applyXLoginView(view: PlatformLoginView) {
    xLogin.value = view
    if (isActiveLoginStatus(view.status)) {
      xAuth.value = { ...xAuth.value, status: 'login_in_progress', activeLogin: view }
      return
    }
    xLoginBusy.value = false
    stopLoginPolling()
    if (view.status === 'success') {
      xAuthNotice.value = 'X 登录成功，凭证已加密保存在本机'
      void refreshAuthMeta()
    } else if (view.status === 'cancelled') {
      xAuthNotice.value = '已取消 X 登录'
      void refreshAuthMeta()
    } else {
      xAuthError.value = view.message || 'X 登录未完成'
      void refreshAuthMeta()
    }
  }

  function scheduleLoginPoll(loginId: string) {
    stopLoginPolling()
    loginPollTimer = setTimeout(async () => {
      try {
        const view = await getPlatformLogin(loginId)
        applyXLoginView(view)
        if (isActiveLoginStatus(view.status)) scheduleLoginPoll(loginId)
      } catch (cause) {
        xLoginBusy.value = false
        xAuthError.value = cause instanceof Error ? cause.message : '查询 X 登录状态失败'
      }
    }, POLL_INTERVAL_MS)
  }

  async function startXLogin() {
    stopLoginPolling()
    xLoginBusy.value = true
    xAuthError.value = null
    xAuthNotice.value = null
    try {
      const view = await startPlatformLogin('x')
      applyXLoginView(view)
      if (isActiveLoginStatus(view.status)) scheduleLoginPoll(view.loginId)
    } catch (cause) {
      xLoginBusy.value = false
      xAuthError.value = cause instanceof Error ? cause.message : '启动 X 登录浏览器失败'
    }
  }

  async function resumeXLogin() {
    const current = xLogin.value
    if (!current || !isActiveLoginStatus(current.status) || xResuming.value) return
    xResuming.value = true
    xAuthError.value = null
    try {
      const view = await resumePlatformLogin(current.loginId)
      applyXLoginView(view)
      if (isActiveLoginStatus(view.status)) scheduleLoginPoll(view.loginId)
    } catch (cause) {
      xAuthError.value = cause instanceof Error ? cause.message : '复检 X 登录态失败'
    } finally {
      xResuming.value = false
    }
  }

  async function cancelXLogin() {
    const current = xLogin.value
    if (!current || !isActiveLoginStatus(current.status)) return
    stopLoginPolling()
    try {
      const view = await cancelPlatformLogin(current.loginId)
      applyXLoginView(view)
    } catch (cause) {
      xAuthError.value = cause instanceof Error ? cause.message : '取消登录失败'
    } finally {
      xLoginBusy.value = false
    }
  }

  async function saveXCookie(cookie: string): Promise<boolean> {
    if (!cookie.trim()) {
      xAuthError.value = '请填写有效的 X Cookie（含 auth_token 与 ct0）'
      return false
    }
    xAuthBusy.value = true
    xAuthError.value = null
    xAuthNotice.value = null
    try {
      await savePlatformCredential('x', { cookie: cookie.trim() })
      await refreshAuthMeta()
      xAuthNotice.value = 'X Cookie 已加密保存在本机'
      return true
    } catch (cause) {
      xAuthError.value = cause instanceof Error ? cause.message : '保存 X Cookie 失败'
      return false
    } finally {
      xAuthBusy.value = false
    }
  }

  async function logoutX() {
    xAuthBusy.value = true
    xAuthError.value = null
    xAuthNotice.value = null
    try {
      await removePlatformCredential('x')
      await refreshAuthMeta()
      xAuthNotice.value = '已清除本机保存的 X 登录态'
    } catch (cause) {
      xAuthError.value = cause instanceof Error ? cause.message : '清除 X 登录态失败'
    } finally {
      xAuthBusy.value = false
    }
  }

  async function saveXAutoAuth(input: PlatformAutoAuthInput): Promise<boolean> {
    xAuthBusy.value = true
    xAuthError.value = null
    xAuthNotice.value = null
    try {
      await savePlatformAutoAuth('x', input)
      await refreshAuthMeta()
      xAuthNotice.value = 'X 自动登录凭据已加密保存'
      return true
    } catch (cause) {
      xAuthError.value = cause instanceof Error ? cause.message : '保存自动凭据失败'
      return false
    } finally {
      xAuthBusy.value = false
    }
  }

  async function clearXAutoAuth() {
    xAuthBusy.value = true
    xAuthError.value = null
    xAuthNotice.value = null
    try {
      await clearPlatformAutoAuth('x')
      await refreshAuthMeta()
      xAuthNotice.value = '已清除 X 自动凭据'
    } catch (cause) {
      xAuthError.value = cause instanceof Error ? cause.message : '清除自动凭据失败'
    } finally {
      xAuthBusy.value = false
    }
  }

  return {
    proxy,
    xAuth,
    xLogin,
    xLoginBusy,
    xResuming,
    xAuthBusy,
    xAuthError,
    xAuthNotice,
    authVersion,
    applySourcesMeta,
    refreshAuthMeta,
    startXLogin,
    resumeXLogin,
    cancelXLogin,
    saveXCookie,
    logoutX,
    saveXAutoAuth,
    clearXAutoAuth
  }
}

export type SharedXAuthContext = ReturnType<typeof useSharedXAuth>

export const SHARED_X_AUTH_KEY: InjectionKey<SharedXAuthContext> = Symbol('goodnews-shared-x-auth')
