import { onUnmounted, ref } from 'vue'
import {
  clearPlatformAutoAuth,
  resumePlatformLogin,
  savePlatformAutoAuth,
  type PlatformAutoAuthInput
} from '@/api/global-hot'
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
  needs_human: (message) => message || '请在打开的浏览器窗口内完成人机验证或验证码',
  success: (message) => message || '登录成功，Cookie 已加密保存',
  failed: (message) => message || '登录窗口启动失败',
  timeout: (message) => message || '登录超时，请重试',
  cancelled: (message) => message || '已取消登录'
}

function isActiveStatus(status: PlatformLoginStatus): boolean {
  return status === 'pending' || status === 'needs_human'
}

export function usePlatformCreds() {
  const items = ref<PlatformCredentialView[]>([])
  const loading = ref(false)
  const busy = ref<PlatformName | null>(null)
  const autoBusy = ref<PlatformName | null>(null)
  const resuming = ref(false)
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
    // needs_human 时浏览器仍开着等待人工接管，不能停止轮询
    if (isActiveStatus(view.status)) return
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
        if (isActiveStatus(view.status)) schedule(loginId)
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
      if (isActiveStatus(view.status)) schedule(view.loginId)
    } catch (cause) {
      loginBusy.value = null
      error.value = cause instanceof Error ? cause.message : '启动登录失败'
    }
  }

  async function resumeLogin() {
    const current = login.value
    if (!current || !isActiveStatus(current.status) || resuming.value) return
    resuming.value = true
    error.value = null
    try {
      const view = await resumePlatformLogin(current.loginId)
      applyView(view)
      if (isActiveStatus(view.status)) schedule(view.loginId)
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '触发复检失败'
    } finally {
      resuming.value = false
    }
  }

  async function cancelLogin() {
    const current = login.value
    if (!current || !isActiveStatus(current.status)) return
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
      return false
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
      return true
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '保存失败'
      return false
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
              hasAutoAuth: false,
              autoEmailMasked: null,
              hasAutoPin: false,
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

  async function saveAutoAuth(platform: PlatformName, input: PlatformAutoAuthInput) {
    if (
      !input.email?.trim() &&
      !input.usernameHandle?.trim() &&
      !input.password?.trim() &&
      !input.pin?.trim()
    ) {
      error.value = '请至少填写一项自动登录凭据'
      return false
    }
    autoBusy.value = platform
    error.value = null
    message.value = null
    try {
      await savePlatformAutoAuth(platform, input)
      await load()
      message.value = `${platform} 自动登录凭据已加密保存`
      return true
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '保存自动凭据失败'
      return false
    } finally {
      autoBusy.value = null
    }
  }

  async function clearAutoAuth(platform: PlatformName) {
    autoBusy.value = platform
    error.value = null
    message.value = null
    try {
      await clearPlatformAutoAuth(platform)
      await load()
      message.value = `${platform} 自动登录凭据已清除`
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '清除自动凭据失败'
    } finally {
      autoBusy.value = null
    }
  }

  return {
    items,
    loading,
    busy,
    autoBusy,
    resuming,
    error,
    message,
    login,
    loginBusy,
    load,
    save,
    remove,
    startLogin,
    resumeLogin,
    cancelLogin,
    saveAutoAuth,
    clearAutoAuth
  }
}
