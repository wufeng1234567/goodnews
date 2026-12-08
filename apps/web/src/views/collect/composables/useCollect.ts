import { computed, onUnmounted, ref, watch } from 'vue'
import {
  cancelCommentJob,
  collectComments,
  createCommentJob,
  getCommentJob,
  listStoredComments,
  type CommentJobView,
  type CommentSortMode,
  type CollectResponse,
  type EcommerceCollectMode,
  type ReviewFilter,
  type XhsCollectMode
} from '@/api/resources'
import { detectSocialPlatform } from './detect-social-link'

const POLL_INTERVAL_MS = 1000
const BUDGET_STORAGE_KEY = 'goodnews:collect:budget:v1'
const ACCOUNT_STORAGE_KEY = 'goodnews:collect:accounts:v1'

export type CollectBudgetPreset = 'light' | 'standard' | 'deep'

export type CollectBudgetConfig = {
  sortMode: CommentSortMode
  maxComments: number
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
  'autoAnalyze' | 'ecomMode' | 'reviewFilter' | 'maxComments'
>

const DEFAULT_BUDGET: CollectBudgetConfig = {
  sortMode: 'hot',
  maxComments: 60,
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
  const maxParentPages = clampInt(raw?.maxParentPages, 1, 25, DEFAULT_BUDGET.maxParentPages)
  const fallbackComments =
    typeof raw?.maxParentPages === 'number' ? clampInt(raw.maxParentPages * 20, 1, 2000, DEFAULT_BUDGET.maxComments) : DEFAULT_BUDGET.maxComments
  return {
    sortMode: raw?.sortMode === 'latest' ? 'latest' : 'hot',
    maxComments: clampInt(raw?.maxComments, 1, 2000, fallbackComments),
    maxParentPages,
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

function loadSavedAccountMap(): Record<string, string> {
  try {
    const raw = localStorage.getItem(ACCOUNT_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return parsed as Record<string, string>
  } catch {
    return {}
  }
}

function saveAccountMap(map: Record<string, string>) {
  try {
    localStorage.setItem(ACCOUNT_STORAGE_KEY, JSON.stringify(map))
  } catch {
    // 忽略无痕模式或存储受限
  }
}

export function useCollect() {
  const initialBudget = loadBudget()
  const url = ref('')
  const sortMode = ref<CommentSortMode>(initialBudget.sortMode)
  const maxParentPages = ref(initialBudget.maxParentPages)
  const maxComments = ref(initialBudget.maxComments)
  const includeReplies = ref(initialBudget.includeReplies)
  const maxReplyRoots = ref(initialBudget.maxReplyRoots)
  const maxReplyPagesPerRoot = ref(initialBudget.maxReplyPagesPerRoot)
  const autoAnalyze = ref(initialBudget.autoAnalyze)
  const xhsMode = ref<XhsCollectMode>('safe_note_only')
  const ecomMode = ref<EcommerceCollectMode>(initialBudget.ecomMode)
  const reviewFilter = ref<ReviewFilter>(initialBudget.reviewFilter)
  const accountByPlatform = ref<Record<string, string>>(loadSavedAccountMap())
  const detectedPlatform = computed(() => detectSocialPlatform(url.value))
  const selectedAccountId = computed({
    get: () => (detectedPlatform.value ? accountByPlatform.value[detectedPlatform.value] ?? '' : ''),
    set: (val: string) => {
      if (!detectedPlatform.value) return
      const next = { ...accountByPlatform.value }
      if (val.trim()) next[detectedPlatform.value] = val.trim()
      else delete next[detectedPlatform.value]
      accountByPlatform.value = next
      saveAccountMap(next)
    }
  })
  const loading = ref(false)
  const error = ref<string | null>(null)
  const result = ref<CollectResponse | null>(null)
  const job = ref<CommentJobView | null>(null)
  const onCollectedHooks: Array<(outcome: { localContentId: string; totalFetched: number }) => void> = []

  let timer: ReturnType<typeof setTimeout> | null = null

  const estimatedRequests = computed(
    () =>
      maxParentPages.value +
      (includeReplies.value ? maxReplyRoots.value * maxReplyPagesPerRoot.value : 0)
  )

  watch(maxComments, (val) => {
    const clamped = clampInt(val, 1, 2000, DEFAULT_BUDGET.maxComments)
    if (clamped !== val) maxComments.value = clamped
    const minPages = Math.min(25, Math.max(1, Math.ceil(clamped / 10)))
    if (maxParentPages.value * 10 < clamped) maxParentPages.value = minPages
  })

  watch(maxParentPages, (val) => {
    const clamped = clampInt(val, 1, 25, DEFAULT_BUDGET.maxParentPages)
    if (clamped !== val) maxParentPages.value = clamped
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
      maxComments,
      maxParentPages,
      includeReplies,
      maxReplyRoots,
      maxReplyPagesPerRoot,
      autoAnalyze,
      ecomMode,
      reviewFilter
    ],
    ([sort, count, pages, replies, roots, rpages, analyze, ecom, rfilter]) => {
      saveBudget(
        normalizeBudget({
          sortMode: sort,
          maxComments: count,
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
      maxComments: b.maxParentPages * 20,
      autoAnalyze: autoAnalyze.value,
      ecomMode: ecomMode.value,
      reviewFilter: reviewFilter.value
    })
    sortMode.value = next.sortMode
    maxComments.value = next.maxComments
    maxParentPages.value = next.maxParentPages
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
    maxComments.value = DEFAULT_BUDGET.maxComments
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

  async function launchInteractiveJob(input: Parameters<typeof createCommentJob>[0]): Promise<void> {
    stopPolling()
    job.value = null
    result.value = null
    loading.value = true
    error.value = null
    try {
      const created = await createCommentJob(input)
      await pollJob(created.id)
    } catch (cause) {
      loading.value = false
      error.value = cause instanceof Error ? cause.message : '启动采集任务失败'
    }
  }

  async function collect(): Promise<{ localContentId: string; totalFetched: number } | null> {
    if (!url.value.trim()) return null
    const platform = detectSocialPlatform(url.value)
    const isEcommerce = platform === 'taobao' || platform === 'jd'
    const useInteractiveJob =
      (isEcommerce && ecomMode.value === 'guarded_comments') ||
      (platform === 'xiaohongshu' && xhsMode.value === 'guarded_comments')

    if (useInteractiveJob) {
      const targetMax = platform === 'xiaohongshu' ? Math.min(60, maxComments.value) : maxComments.value
      const targetPages =
        platform === 'xiaohongshu'
          ? Math.min(10, Math.max(1, Math.ceil(targetMax / 10)))
          : Math.min(25, Math.max(maxParentPages.value, Math.ceil(targetMax / 10) + 1))
      await launchInteractiveJob({
        url: url.value.trim(),
        maxComments: targetMax,
        includeReplies: includeReplies.value,
        sortMode: sortMode.value,
        maxParentPages: targetPages,
        interactive: true,
        ...(selectedAccountId.value ? { accountId: selectedAccountId.value } : {}),
        ...(platform === 'xiaohongshu' ? { xhsMode: xhsMode.value, maxReplyRoots: maxReplyRoots.value } : {}),
        ...(isEcommerce ? { ecomMode: ecomMode.value, reviewFilter: reviewFilter.value } : {})
      })
      return null
    }

    stopPolling()
    job.value = null
    loading.value = true
    error.value = null
    try {
      const res = await collectComments({
        url: url.value.trim(),
        maxComments: maxComments.value,
        includeReplies: includeReplies.value,
        sortMode: sortMode.value,
        maxParentPages: maxParentPages.value,
        maxReplyRoots: maxReplyRoots.value,
        maxReplyPagesPerRoot: maxReplyPagesPerRoot.value,
        maxTotalRequests: estimatedRequests.value,
        ...(selectedAccountId.value ? { accountId: selectedAccountId.value } : {}),
        ...(platform === 'xiaohongshu' ? { xhsMode: xhsMode.value } : {}),
        ...(isEcommerce ? { ecomMode: ecomMode.value, reviewFilter: reviewFilter.value } : {})
      })
      result.value = res
      const outcome = { localContentId: res.localContentId, totalFetched: res.totalFetched }
      for (const hook of onCollectedHooks) hook(outcome)
      return outcome
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '采集失败'
      result.value = null
      return null
    } finally {
      loading.value = false
    }
  }

  /** 一键获取所有评论：转入后台任务，持续采集直到平台没有更多评论或用户停止 */
  async function collectAll(): Promise<void> {
    if (!url.value.trim()) return
    const platform = detectSocialPlatform(url.value)
    const isEcommerce = platform === 'taobao' || platform === 'jd'
    const useInteractive =
      (isEcommerce && ecomMode.value === 'guarded_comments') ||
      (platform === 'xiaohongshu' && xhsMode.value === 'guarded_comments')
    await launchInteractiveJob({
      url: url.value.trim(),
      maxComments: 0,
      includeReplies: includeReplies.value,
      sortMode: sortMode.value,
      ...(selectedAccountId.value ? { accountId: selectedAccountId.value } : {}),
      ...(platform === 'xiaohongshu' ? { xhsMode: xhsMode.value } : {}),
      ...(isEcommerce ? { ecomMode: ecomMode.value, reviewFilter: reviewFilter.value } : {}),
      ...(useInteractive ? { interactive: true } : {})
    })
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
    const outcome = { localContentId: contentId, totalFetched: stored.total }
    for (const hook of onCollectedHooks) hook(outcome)
  }

  function onCollected(fn: (outcome: { localContentId: string; totalFetched: number }) => void) {
    onCollectedHooks.push(fn)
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

  function reset() {
    stopPolling()
    job.value = null
    loading.value = false
    error.value = null
    result.value = null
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
    selectedAccountId,
    loading,
    error,
    result,
    job,
    jobRunning,
    tableRows,
    collect,
    collectAll,
    stopJob,
    onCollected,
    reset
  }
}
