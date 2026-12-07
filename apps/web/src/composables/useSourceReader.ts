import { computed, ref } from 'vue'
import { readSource, type ReadSourceResult } from '@/api/intel'
import { dismissInspectPane } from './useItemInspector'

type ReaderHistoryEntry = {
  url: string
  fallbackTitle: string | null
  result: ReadSourceResult
}

const MAX_HISTORY_DEPTH = 15

function cleanUrlKey(raw: string): string {
  try {
    const parsed = new URL(raw.trim())
    parsed.hash = ''
    for (const key of [...parsed.searchParams.keys()]) {
      if (/^(?:utm_|fbclid|gclid|ref|spm|vd_source)/i.test(key)) {
        parsed.searchParams.delete(key)
      }
    }
    return parsed.toString()
  } catch {
    return raw.trim()
  }
}

function normalizeInputUrl(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  if (/^[a-z0-9.-]+\.[a-z]{2,}(?:\/|$)/i.test(trimmed)) {
    return `https://${trimmed}`
  }
  return trimmed
}

const isOpen = ref(false)
const loading = ref(false)
const followingLinks = ref(false)
const error = ref<string | null>(null)
const currentUrl = ref('')
const fallbackTitle = ref<string | null>(null)
const result = ref<ReadSourceResult | null>(null)
const historyStack = ref<ReaderHistoryEntry[]>([])
const canGoBack = computed(() => historyStack.value.length > 0)

let activeController: AbortController | null = null
let followController: AbortController | null = null
let escListenerBound = false

function handleGlobalKeydown(event: KeyboardEvent) {
  if (event.defaultPrevented) return
  if (event.key === 'Escape' && isOpen.value) {
    closeReaderInternal()
  }
}

function ensureEscListener() {
  if (escListenerBound || typeof window === 'undefined') return
  window.addEventListener('keydown', handleGlobalKeydown)
  escListenerBound = true
}

function closeReaderInternal(): void {
  activeController?.abort()
  activeController = null
  followController?.abort()
  followController = null
  loading.value = false
  followingLinks.value = false
  historyStack.value = []
  isOpen.value = false
}

export function dismissReaderPane(): void {
  closeReaderInternal()
}

export function useSourceReader() {
  ensureEscListener()

  async function openReader(url?: string, titleHint?: string): Promise<void> {
    const wasOpen = isOpen.value
    dismissInspectPane()
    isOpen.value = true
    const normalized = normalizeInputUrl(url ?? '')

    if (!normalized) {
      error.value = null
      return
    }

    activeController?.abort()
    followController?.abort()
    followController = null
    followingLinks.value = false
    const controller = new AbortController()
    activeController = controller

    const targetKey = cleanUrlKey(normalized)
    const sameAsCurrent = Boolean(currentUrl.value && cleanUrlKey(currentUrl.value) === targetKey)
    const sameAsResult = Boolean(result.value?.url && cleanUrlKey(result.value.url) === targetKey)
    const switchedUrl = !sameAsCurrent && !sameAsResult
    if (wasOpen && switchedUrl && result.value?.ok && currentUrl.value) {
      historyStack.value = [
        ...historyStack.value.slice(-(MAX_HISTORY_DEPTH - 1)),
        {
          url: currentUrl.value,
          fallbackTitle: fallbackTitle.value,
          result: result.value
        }
      ]
    }
    currentUrl.value = normalized
    fallbackTitle.value = titleHint?.trim() || null
    loading.value = true
    error.value = null
    if (switchedUrl || !wasOpen) {
      result.value = null
    }

    try {
      const data = await readSource(normalized, { signal: controller.signal })
      if (controller.signal.aborted) return
      result.value = data
      if (!data.ok) {
        error.value = data.error || '未能读取该链接内容'
      }
    } catch (cause) {
      if (cause instanceof Error && cause.name === 'AbortError') return
      error.value = cause instanceof Error ? cause.message : '原文直读失败'
    } finally {
      if (activeController === controller) {
        loading.value = false
        activeController = null
      }
    }
  }

  /** 对当前深读条目的高信号外链执行 1 跳并发核验，结果回填到 linkedSources。 */
  async function followCurrentLinks(): Promise<void> {
    const target = (result.value?.url || currentUrl.value).trim()
    if (!target || followingLinks.value) return
    followController?.abort()
    const controller = new AbortController()
    followController = controller
    followingLinks.value = true
    error.value = null
    try {
      const data = await readSource(target, {
        signal: controller.signal,
        followLinks: true,
        maxFollowLinks: 3
      })
      if (controller.signal.aborted) return
      if (data.ok) {
        result.value = data
        if (!data.linkedSources || data.linkedSources.length === 0) {
          error.value = '当前条目未找到可跟进的公开网页外链'
        }
      } else {
        error.value = data.error || '外链核验失败'
      }
    } catch (cause) {
      if (cause instanceof Error && cause.name === 'AbortError') return
      error.value = cause instanceof Error ? cause.message : '外链核验失败'
    } finally {
      if (followController === controller) {
        followingLinks.value = false
        followController = null
      }
    }
  }

  /** 返回上一条深读记录（零网络开销瞬间回退）。 */
  function goBack(): void {
    const prev = historyStack.value[historyStack.value.length - 1]
    if (!prev) return
    activeController?.abort()
    activeController = null
    followController?.abort()
    followController = null
    loading.value = false
    followingLinks.value = false
    error.value = null
    historyStack.value = historyStack.value.slice(0, -1)
    currentUrl.value = prev.url
    fallbackTitle.value = prev.fallbackTitle
    result.value = prev.result
  }

  function closeReader(): void {
    closeReaderInternal()
  }

  function isReadingUrl(url: string): boolean {
    if (!isOpen.value || !url.trim()) return false
    const targetKey = cleanUrlKey(url)
    if (currentUrl.value && cleanUrlKey(currentUrl.value) === targetKey) return true
    if (result.value?.url && cleanUrlKey(result.value.url) === targetKey) return true
    return false
  }

  return {
    isOpen,
    loading,
    followingLinks,
    error,
    currentUrl,
    fallbackTitle,
    result,
    canGoBack,
    openReader,
    followCurrentLinks,
    goBack,
    closeReader,
    isReadingUrl
  }
}
