import { computed, onBeforeUnmount, ref, watch } from 'vue'
import {
  collectAllSources,
  collectSource,
  listDocuments,
  listSources,
  setSourceEnabled,
  type ManagedSource,
  type SourceCollectSummary,
  type StoredDocument
} from '@/api/resources'

export function useSources() {
  const sources = ref<ManagedSource[]>([])
  const documents = ref<StoredDocument[]>([])
  const keyword = ref('')
  const platform = ref('')
  const loading = ref(false)
  const collecting = ref<string | null>(null)
  const error = ref<string | null>(null)
  const notice = ref<string | null>(null)

  const enabledCount = computed(() => sources.value.filter((source) => source.enabled).length)

  let searchTimer: ReturnType<typeof setTimeout> | null = null

  // 输入即搜：300ms 防抖，平台切换立即重新查询
  watch([keyword, platform], () => {
    if (searchTimer) clearTimeout(searchTimer)
    searchTimer = setTimeout(() => {
      void search()
    }, 300)
  })

  onBeforeUnmount(() => {
    if (searchTimer) clearTimeout(searchTimer)
  })

  function summarize(items: SourceCollectSummary[]): string {
    const inserted = items.reduce((sum, item) => sum + item.inserted, 0)
    const duplicated = items.reduce((sum, item) => sum + item.duplicated, 0)
    const failed = items.filter((item) => item.failed > 0).length
    return `新增 ${inserted} 条 · 重复 ${duplicated} 条 · 失败 ${failed} 个源`
  }

  async function load() {
    loading.value = true
    error.value = null
    try {
      const [sourceList, documentList] = await Promise.all([
        listSources(),
        listDocuments(keyword.value, 50, platform.value)
      ])
      sources.value = sourceList.items
      documents.value = documentList.items
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '加载采集源失败'
    } finally {
      loading.value = false
    }
  }

  async function search() {
    try {
      const result = await listDocuments(keyword.value, 50, platform.value)
      documents.value = result.items
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '检索失败'
    }
  }

  async function toggle(source: ManagedSource) {
    try {
      const updated = await setSourceEnabled(source.id, !source.enabled)
      sources.value = sources.value.map((item) => (item.id === updated.id ? updated : item))
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '切换采集源失败'
    }
  }

  async function collectOne(source: ManagedSource) {
    if (collecting.value) return
    collecting.value = source.id
    error.value = null
    notice.value = null
    try {
      const summary = await collectSource(source.id)
      notice.value = `${source.name}：${summarize([summary])}`
      await load()
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '采集失败'
    } finally {
      collecting.value = null
    }
  }

  async function collectAll() {
    if (collecting.value) return
    collecting.value = 'all'
    error.value = null
    notice.value = null
    try {
      const result = await collectAllSources()
      notice.value = summarize(result.items)
      await load()
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '批量采集失败'
    } finally {
      collecting.value = null
    }
  }

  return {
    sources,
    documents,
    keyword,
    platform,
    loading,
    collecting,
    error,
    notice,
    enabledCount,
    load,
    search,
    toggle,
    collectOne,
    collectAll
  }
}