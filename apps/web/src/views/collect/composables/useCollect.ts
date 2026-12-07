import { computed, onUnmounted, ref, watch } from 'vue'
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
  type CommentSortMode,
  type CollectResponse,
  type EcommerceCollectMode,
  type ReviewFilter,
  type XhsCollectMode
} from '@/api/resources'
import { detectSocialPlatform } from './detect-social-link'

const POLL_INTERVAL_MS = 1500
const BUDGET_STORAGE_KEY = 'goodnews:collect:budget:v1'

export type CollectBudgetPreset = 'light' | 'standard' | 'deep'

export type CollectBudgetConfig = {
  sortMode: CommentSortMode
  maxParentPages: number
  includeReplies: boolean
  maxReplyRoots: number
  maxReplyPagesPerRoot: number
  autoAnalyze: boolean
  ecomMode: EcommerceCollectMode
  reviewFilter: ReviewFilter
}

export type SuggestedCollectBudget = Omit<
  CollectBudgetConfig,
  'autoAnalyze' | 'ecomMode' | 'reviewFilter'
>

const DEFAULT_BUDGET: CollectBudgetConfig = {
  sortMode: 'hot',
  maxParentPages: 3,
  includeReplies: true,
  maxReplyRoots: 5,
  maxReplyPagesPerRoot: 1,
  autoAnalyze: true,
  ecomMode: 'safe_probe',
  reviewFilter: 'all_hot'
}

const VALID_REVIEW_FILTERS = new Set<ReviewFilter>(['all_hot', 'negative', 'append', 'with_media'])

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const num = typeof val === 'number' ? val : Number(val)
  if (!Number.isFinite(num)) return fallback
  return Math.min(max, Math.max(min, Math.round(num)))
}

function normalizeBudget(raw: Partial<CollectBudgetConfig> | null | undefined): CollectBudgetConfig {
  const reviewFilter = VALID_REVIEW_FILTERS.has(raw?.reviewFilter as ReviewFilter)
    ? (raw?.reviewFilter as ReviewFilter)
    : DEFAULT_BUDGET.reviewFilter
  return {
    sortMode: raw?.sortMode === 'latest' ? 'latest' : 'hot',
    maxParentPages: clampInt(raw?.maxParentPages, 1, 25, DEFAULT_BUDGET.maxParentPages),
    includeReplies: typeof raw?.includeReplies === 'boolean' ? raw.includeReplies : DEFAULT_BUDGET.includeReplies,
    maxReplyRoots: clampInt(raw?.maxReplyRoots, 0, 30, DEFAULT_BUDGET.maxReplyRoots),
    maxReplyPagesPerRoot: clampInt(raw?.maxReplyPagesPerRoot, 1, 5, DEFAULT_BUDGET.maxReplyPagesPerRoot),
    autoAnalyze: typeof raw?.autoAnalyze === 'boolean' ? raw.autoAnalyze : DEFAULT_BUDGET.autoAnalyze,
    ecomMode: raw?.ecomMode === 'guarded_comments' ? 'guarded_comments' : 'safe_probe',
    reviewFilter
  }
}

function loadBudget(): CollectBudgetConfig {
  try {
    const raw = localStorage.getItem(BUDGET_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_BUDGET }
    return normalizeBudget(JSON.parse(raw) as Partial<CollectBudgetConfig>)
  } catch {
    return { ...DEFAULT_BUDGET }
  }
}

function saveBudget(cfg: CollectBudgetConfig) {
  try {
    localStorage.setItem(BUDGET_STORAGE_KEY, JSON.stringify(cfg))
  } catch {
    // 忽略无痕模式或存储受限
  }
}

export function useCollect() {
  const initialBudget = loadBudget()
  const url = ref('')
  const sortMode = ref<CommentSortMode>(initialBudget.sortMode)
  const maxParentPages = ref(initialBudget.maxParentPages)
  const maxComments = ref(initialBudget.maxParentPages * 20)
  const includeReplies = ref(initialBudget.includeReplies)
  const maxReplyRoots = ref(initialBudget.maxReplyRoots)
  const maxReplyPagesPerRoot = ref(initialBudget.maxReplyPagesPerRoot)
  const autoAnalyze = ref(initialBudget.autoAnalyze)
  const xhsMode = ref<XhsCollectMode>('safe_note_only')
  const ecomMode = ref<EcommerceCollectMode>(initialBudget.ecomMode)
  const reviewFilter = ref<ReviewFilter>(initialBudget.reviewFilter)
  const loading = ref(false)
  const error = ref<string | null>(null)
  const result = ref<CollectResponse | null>(null)
  const exportTip = ref<string | null>(null)
  const job = ref<CommentJobView | null>(null)

  let timer: ReturnType<typeof setTimeout> | null = null

  const estimatedRequests = computed(
    () =>
      maxParentPages.value +
      (includeReplies.value ? maxReplyRoots.value * maxReplyPagesPerRoot.value : 0)
  )

  watch(maxParentPages, (val) => {
    const clamped = clampInt(val, 1, 25, DEFAULT_BUDGET.maxParentPages)
    if (clamped !== val) maxParentPages.value = clamped
    maxComments.value = clamped * 20
  })

  watch(maxReplyRoots, (val) => {
    const clamped = clampInt(val, 0, 30, DEFAULT_BUDGET.maxReplyRoots)
    if (clamped !== val) maxReplyRoots.value = clamped
  })

  watch(maxReplyPagesPerRoot, (val) => {
    const clamped = clampInt(val, 1, 5, DEFAULT_BUDGET.maxReplyPagesPerRoot)
    if (clamped !== val) maxReplyPagesPerRoot.value = clamped
  })

  watch(
    [
      sortMode,
      maxParentPages,
      includeReplies,
      maxReplyRoots,
      maxReplyPagesPerRoot,
      autoAnalyze,
      ecomMode,
      reviewFilter
    ],
    ([sort, pages, replies, roots, rpages, analyze, ecom, rfilter]) => {
      saveBudget(
        normalizeBudget({
          sortMode: sort,
          maxParentPages: pages,
          includeReplies: replies,
          maxReplyRoots: roots,
          maxReplyPagesPerRoot: rpages,
          autoAnalyze: analyze,
          ecomMode: ecom,
          reviewFilter: rfilter
        })
      )
    }
  )

  function applySuggestedBudget(b: SuggestedCollectBudget) {
    const next = normalizeBudget({
      ...b,
      autoAnalyze: autoAnalyze.value,
      ecomMode: ecomMode.value,
      reviewFilter: reviewFilter.value
    })
    sortMode.value = next.sortMode
    maxParentPages.value = next.maxParentPages
    maxComments.value = next.maxParentPages * 20
    includeReplies.value = next.includeReplies
    maxReplyRoots.value = next.maxReplyRoots
    maxReplyPagesPerRoot.value = next.maxReplyPagesPerRoot
  }

  function applyBudgetPreset(preset: CollectBudgetPreset) {
    if (preset === 'light') {
      applySuggestedBudget({
        sortMode: 'hot',
        maxParentPages: 1,
        includeReplies: true,
        maxReplyRoots: 3,
        maxReplyPagesPerRoot: 1
      })
      return
    }
    if (preset === 'deep') {
      applySuggestedBudget({
        sortMode: 'hot',
        maxParentPages: 6,
        includeReplies: true,
        maxReplyRoots: 10,
        maxReplyPagesPerRoot: 1
      })
      return
    }
    applySuggestedBudget({
      sortMode: 'hot',
      maxParentPages: 3,
      includeReplies: true,
      maxReplyRoots: 5,
      maxReplyPagesPerRoot: 1
    })
  }

  function resetBudgetDefaults() {
    applySuggestedBudget({ ...DEFAULT_BUDGET })
    autoAnalyze.value = DEFAULT_BUDGET.autoAnalyze
    ecomMode.value = DEFAULT_BUDGET.ecomMode
    reviewFilter.value = DEFAULT_BUDGET.reviewFilter
  }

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
      const isEcommerce = platform === 'taobao' || platform === 'jd'
      result.value = await collectComments({
        url: url.value.trim(),
        maxComments: maxComments.value,
        includeReplies: includeReplies.value,
        sortMode: sortMode.value,
        maxParentPages: maxParentPages.value,
        maxReplyRoots: maxReplyRoots.value,
        maxReplyPagesPerRoot: maxReplyPagesPerRoot.value,
        maxTotalRequests: estimatedRequests.value,
        ...(platform === 'xiaohongshu' ? { xhsMode: xhsMode.value } : {}),
        ...(isEcommerce ? { ecomMode: ecomMode.value, reviewFilter: reviewFilter.value } : {})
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
      const isEcommerce = platform === 'taobao' || platform === 'jd'
      const created = await createCommentJob({
        url: url.value.trim(),
        maxComments: 0,
        includeReplies: includeReplies.value,
        sortMode: sortMode.value,
        ...(platform === 'xiaohongshu' ? { xhsMode: xhsMode.value } : {}),
        ...(isEcommerce ? { ecomMode: ecomMode.value, reviewFilter: reviewFilter.value } : {})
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
    sortMode,
    maxParentPages,
    maxComments,
    includeReplies,
    maxReplyRoots,
    maxReplyPagesPerRoot,
    autoAnalyze,
    estimatedRequests,
    applyBudgetPreset,
    applySuggestedBudget,
    resetBudgetDefaults,
    xhsMode,
    ecomMode,
    reviewFilter,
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
