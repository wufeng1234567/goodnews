import { ref } from 'vue'
import {
  collectComments,
  createExport,
  downloadUrl,
  getExport,
  type CollectResponse
} from '@/api/resources'

export function useCollect() {
  const url = ref('')
  const maxComments = ref(20)
  const includeReplies = ref(true)
  const loading = ref(false)
  const error = ref<string | null>(null)
  const result = ref<CollectResponse | null>(null)
  const exportTip = ref<string | null>(null)

  async function collect() {
    if (!url.value.trim()) return
    loading.value = true
    error.value = null
    exportTip.value = null
    try {
      result.value = await collectComments({
        url: url.value.trim(),
        maxComments: maxComments.value,
        includeReplies: includeReplies.value
      })
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '采集失败'
      result.value = null
    } finally {
      loading.value = false
    }
  }

  async function exportAs(format: 'md' | 'xlsx' | 'txt') {
    if (!result.value) return
    exportTip.value = '正在生成…'
    try {
      const created = await createExport({
        targetType: 'content',
        targetId: result.value.localContentId,
        format
      })
      for (let attempt = 0; attempt < 20; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 400))
        const view = await getExport(created.id)
        if (view.status === 'completed') {
          exportTip.value = '已生成，开始下载'
          window.open(downloadUrl(created.id), '_blank')
          return
        }
        if (view.status === 'failed') {
          exportTip.value = view.error ?? '导出失败'
          return
        }
      }
      exportTip.value = '导出超时，请稍后在历史中重试'
    } catch (cause) {
      exportTip.value = cause instanceof Error ? cause.message : '导出失败'
    }
  }

  return {
    url,
    maxComments,
    includeReplies,
    loading,
    error,
    result,
    exportTip,
    collect,
    exportAs
  }
}
