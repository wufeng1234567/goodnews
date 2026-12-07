import { ref } from 'vue'
import { apiFetch } from '@/api/client'
import { listHistory, type HistoryItem } from '@/api/resources'

export function useHistory() {
  const items = ref<HistoryItem[]>([])
  const total = ref(0)
  const loading = ref(false)
  const hasLoaded = ref(false)
  const error = ref<string | null>(null)
  const platform = ref('')
  const keyword = ref('')
  const detail = ref<Record<string, unknown> | null>(null)

  async function load(options: { silent?: boolean } = {}) {
    if (!options.silent) loading.value = true
    error.value = null
    try {
      const result = await listHistory({
        limit: 30,
        ...(platform.value ? { platform: platform.value } : {}),
        ...(keyword.value ? { q: keyword.value } : {})
      })
      items.value = result.items
      total.value = result.total
      hasLoaded.value = true
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '加载失败'
    } finally {
      if (!options.silent) loading.value = false
    }
  }

  async function openDetail(id: string) {
    try {
      detail.value = await apiFetch<Record<string, unknown>>(`/history/${id}`)
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '读取详情失败'
    }
  }

  function closeDetail() {
    detail.value = null
  }

  return { items, total, loading, hasLoaded, error, platform, keyword, detail, load, openDetail, closeDetail }
}
