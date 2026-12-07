import { computed, onUnmounted, ref } from 'vue'
import {
  cancelCommentJob,
  collectComments,
  createCommentJob,
  createExport,
  downloadUrl,
  getCommentJob,
  getExport,
  listStoredComments,
  type CommentJobView,
  type CollectResponse,
  type XhsCollectMode
} from '@/api/resources'
import { detectSocialPlatform } from './detect-social-link'

const POLL_INTERVAL_MS = 1500

export function useCollect() {
  const url = ref('')
  const maxComments = ref(20)
  const includeReplies = ref(false)
  const xhsMode = ref<XhsCollectMode>('safe_note_only')
  const loading = ref(false)
  const error = ref<string | null>(null)
  const result = ref<CollectResponse | null>(null)
  const exportTip = ref<string | null>(null)
  const job = ref<CommentJobView | null>(null)

  let timer: ReturnType<typeof setTimeout> | null = null

  const jobRunning = computed(
    () => job.value?.status === 'queued' || job.value?.status === 'running'
  )

  const tableRows = computed(() => {
    const current = result.value
    if (!current) return []
    if (current.rows && current.rows.length > 0) return current.rows
    const rows = []
    for (const comment of current.comments) {
      rows.push(comment)
      for (const reply of comment.replies) rows.push(reply)
    }
    return rows
  })

  function stopPolling() {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
  }

  onUnmounted(stopPolling)

  async function collect() {
    if (!url.value.trim()) return
    stopPolling()
    job.value = null
    loading.value = true
    error.value = null
    exportTip.value = null
    try {
      const platform = detectSocialPlatform(url.value)
      result.value = await collectComments({
        url: url.value.trim(),
        maxComments: maxComments.value,
        includeReplies: includeReplies.value,
        ...(platform === 'xiaohongshu' ? { xhsMode: xhsMode.value } : {})
      })
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '采集失败'
      result.value = null
    } finally {
      loading.value = false
    }
  }

  /** 一键获取所有评论：转入后台任务，持续采集直到平台没有更多评论或用户停止 */
  async function collectAll() {
    if (!url.value.trim()) return
    stopPolling()
    job.value = null
    result.value = null
    loading.value = true
    error.value = null
    exportTip.value = null
    try {
      const platform = detectSocialPlatform(url.value)
      const created = await createCommentJob({
        url: url.value.trim(),
        maxComments: 0,
        includeReplies: includeReplies.value,
        ...(platform === 'xiaohongshu' ? { xhsMode: xhsMode.value } : {})
      })
      await pollJob(created.id)
    } catch (cause) {
      loading.value = false
      error.value = cause instanceof Error ? cause.message : '启动全量采集失败'
    }
  }

  async function pollJob(id: string) {
    try {
      const view = await getCommentJob(id)
      job.value = view

      if (view.status === 'queued' || view.status === 'running') {
        timer = setTimeout(() => {
          void pollJob(id)
        }, POLL_INTERVAL_MS)
        return
      }

      loading.value = false

      if (view.status === 'completed') {
        await loadStoredComments(view)
        return
      }

      if (view.status === 'cancelled') {
        error.value = '已停止采集，已采集的数据仍保存在本地'
        return
      }

      error.value = view.error ?? '采集失败'
    } catch (cause) {
      loading.value = false
      error.value = cause instanceof Error ? cause.message : '查询采集进度失败'
    }
  }

  async function loadStoredComments(view: CommentJobView) {
    const contentId = view.cursor.contentId
    if (!contentId) {
      error.value = '任务已完成，但没有返回内容 ID'
      return
    }

    const stored = await listStoredComments(contentId)
    result.value = {
      content: view.cursor.content ?? {
        platform: 'unknown',
        contentId,
        url: url.value.trim(),
        title: '采集结果',
        author: null,
        publishedAt: null
      },
      comments: [],
      rows: stored.comments,
      totalFetched: stored.total,
      localContentId: contentId,
      warnings: view.cursor.warnings ?? []
    }
  }

  async function stopJob() {
    const current = job.value
    if (!current || !jobRunning.value) return
    try {
      await cancelCommentJob(current.id)
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '停止采集失败'
    } finally {
      stopPolling()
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

  function reset() {
    stopPolling()
    job.value = null
    loading.value = false
    error.value = null
    result.value = null
    exportTip.value = null
  }

  return {
    url,
    maxComments,
    includeReplies,
    xhsMode,
    loading,
    error,
    result,
    exportTip,
    job,
    jobRunning,
    tableRows,
    collect,
    collectAll,
    stopJob,
    exportAs,
    reset
  }
}
