import { ref } from 'vue'
import {
  listPlatformCredentials,
  removePlatformCredential,
  savePlatformCredential,
  type PlatformCredentialView,
  type PlatformName
} from '@/api/resources'

export function usePlatformCreds() {
  const items = ref<PlatformCredentialView[]>([])
  const loading = ref(false)
  const busy = ref<PlatformName | null>(null)
  const error = ref<string | null>(null)
  const message = ref<string | null>(null)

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

  return { items, loading, busy, error, message, load, save, remove }
}
