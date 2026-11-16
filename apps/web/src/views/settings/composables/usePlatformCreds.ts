import { onUnmounted, ref } from 'vue'
import {
  cancelPlatformLogin,
  getPlatformLogin,
  listPlatformCredentials,
  removePlatformCredential,
  savePlatformCredential,
  startPlatformLogin,
  type PlatformCredentialView,
  type PlatformLoginStatus,
  type PlatformLoginView,
  type PlatformName
} from '@/api/resources'

const POLL_INTERVAL_MS = 1500

const STATUS_TEXT: Record<PlatformLoginStatus, (message: string) => string> = {
  pending: (message) => message || '等待在浏览器中完成登录…',
  success: (message) => message || '登录成功，Cookie 已加密保存',
  failed: (message) => message || '登录窗口启动失败',
  timeout: (message) => message || '登录超时，请重试',
  cancelled: (message) => message || '已取消登录'
}

export function usePlatformCreds() {
  const items = ref<PlatformCredentialView[]>([])
  const loading = ref(false)
  const busy = ref<PlatformName | null>(null)
  const error = ref<string | null>(null)
  const message = ref<string | null>(null)
  const login = ref<PlatformLoginView | null>(null)
  const loginBusy = ref<PlatformName | null>(null)

  let timer: ReturnType<typeof setTimeout> | null = null

  function stopPolling() {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
  }

  onUnmounted(stopPolling)

  async function load() {
    loading.value = true
    error.value = null
    try {
      const result = await listPlatformCredentials()
      items.value = result.items
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '读取登录态失败'
    } finally {
      loading.value = false
    }
  }

  function applyView(view: PlatformLoginView) {
    login.value = view
    if (view.status === 'pending') return
    loginBusy.value = null
    if (view.status === 'success') {
      message.value = `${view.platform} ${STATUS_TEXT[view.status](view.message)}`
      void load()
    } else {
      error.value = STATUS_TEXT[view.status](view.message)
    }
  }

  function schedule(loginId: string) {
    stopPolling()
    timer = setTimeout(async () => {
      try {
        const view = await getPlatformLogin(loginId)
        applyView(view)
        if (view.status === 'pending') schedule(loginId)
      } catch (cause) {
        loginBusy.value = null
        error.value = cause instanceof Error ? cause.message : '查询登录状态失败'
      }
    }, POLL_INTERVAL_MS)
  }

  async function startLogin(platform: PlatformName) {
    stopPolling()
    loginBusy.value = platform
    login.value = null
    error.value = null
    message.value = null
    try {
      const view = await startPlatformLogin(platform)
      applyView(view)
      if (view.status === 'pending') schedule(view.loginId)
    } catch (cause) {
      loginBusy.value = null
      error.value = cause instanceof Error ? cause.message : '启动登录失败'
    }
  }

  async function cancelLogin() {
    const current = login.value
    if (!current || current.status !== 'pending') return
    stopPolling()
    try {
      const view = await cancelPlatformLogin(current.loginId)
      applyView(view)
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '取消登录失败'
    } finally {
      loginBusy.value = null
    }
  }

  async function save(platform: PlatformName, cookie: string, xsecToken?: string) {
    if (!cookie.trim()) {
      error.value = 'Cookie 不能为空'
      return
    }
    busy.value = platform
    error.value = null
    message.value = null
    try {
      const saved = await savePlatformCredential(platform, {
        cookie: cookie.trim(),
        ...(xsecToken?.trim() ? { xsecToken: xsecToken.trim() } : {})
      })
      items.value = items.value.map((item) => (item.platform === platform ? saved : item))
      if (!items.value.some((item) => item.platform === platform)) items.value.push(saved)
      message.value = `${platform} 登录态已保存`
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '保存失败'
    } finally {
      busy.value = null
    }
  }

  async function remove(platform: PlatformName) {
    busy.value = platform
    error.value = null
    message.value = null
    try {
      await removePlatformCredential(platform)
      items.value = items.value.map((item) =>
        item.platform === platform
          ? {
              platform,
              hasCookie: false,
              cookieMasked: null,
              hasXsecToken: false,
              expiresAt: null,
              updatedAt: null
            }
          : item
      )
      message.value = `${platform} 登录态已清除`
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '清除失败'
    } finally {
      busy.value = null
    }
  }

  return {
    items,
    loading,
    busy,
    error,
    message,
    login,
    loginBusy,
    load,
    save,
    remove,
    startLogin,
    cancelLogin
  }
}
