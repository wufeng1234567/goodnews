import { computed, inject, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  listGlobalHot,
  listGlobalHotSources,
  setGlobalHotSourceEnabled,
  streamRefreshGlobalHot,
  type GlobalHotPreviewItem,
  type GlobalHotSource,
  type GlobalHotStreamEvent,
  type HotCategory,
  type ProxyStatus,
  type TriagedHotItem,
  type XAuthStatusView,
  type XCaptureStatus
} from '@/api/global-hot'
import { SHARED_X_AUTH_KEY, type SharedXAuthContext } from './useSharedXAuth'

const PREFS_KEY = 'goodnews:global-hot:prefs:v1'
const MAX_PREVIEWS = 40

type StoredPrefs = {
  category?: 'all' | HotCategory
  platform?: string
  sort?: 'score' | 'latest' | 'heat'
  includeX?: boolean
  useLlm?: boolean
}

export type LiveSourceProgress = {
  id: string
  name: string
  platform: string
  requiresXAuth: boolean
  status: 'pending' | 'running' | 'ok' | 'failed' | 'skipped'
  count: number
  error?: string
}

export type StreamStage = 'idle' | 'prepare' | 'fetch' | 'triage' | 'flash' | 'done'

const X_STATUS_TIP: Record<Exclude<XCaptureStatus, 'ok' | 'skipped'>, string> = {
  auth_required: 'X 未登录或凭证已失效，本次仅抓取公开外网源',
  needs_human: 'X 需要人机或验证码校验，请在上方完成接管',
  busy: 'X 正在登录操作中，本次跳过 X 频道',
  failed: 'X 抓取受限，已保留公开外网源结果'
}

export function itemIdentity(item: TriagedHotItem): string {
  return item.id ?? item.urlHash
}

function loadPrefs(): StoredPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY)
    return raw ? (JSON.parse(raw) as StoredPrefs) : {}
  } catch {
    return {}
  }
}

function savePrefs(prefs: StoredPrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs))
  } catch {
    // 忽略隐私模式或存储受限
  }
}

export function useGlobalHot(sharedAuth?: SharedXAuthContext) {
  const injectedAuth = sharedAuth ?? inject(SHARED_X_AUTH_KEY, null)
  const initialPrefs = loadPrefs()

  const items = ref<TriagedHotItem[]>([])
  const sources = ref<GlobalHotSource[]>([])
  const fallbackProxy = ref<ProxyStatus>({ enabled: false, serverMasked: null, source: 'none' })
  const fallbackXAuth = ref<XAuthStatusView>({
    loggedIn: false,
    status: 'auth_required',
    cookieMasked: null,
    updatedAt: null,
    hasAutoAuth: false,
    autoEmailMasked: null,
    hasAutoPin: false,
    activeLogin: null
  })
  const proxy = injectedAuth ? injectedAuth.proxy : fallbackProxy
  const xAuth = injectedAuth ? injectedAuth.xAuth : fallbackXAuth
  const totalKept = ref(0)
  const totalDropped = ref(0)

  const category = ref<'all' | HotCategory>(initialPrefs.category ?? 'all')
  const platform = ref(initialPrefs.platform ?? '')
  const keyword = ref('')
  const showDropped = ref(false)
  const sort = ref<'score' | 'latest' | 'heat'>(initialPrefs.sort ?? 'score')
  const includeX = ref(initialPrefs.includeX ?? true)
  const useLlm = ref(initialPrefs.useLlm ?? true)

  const loading = ref(false)
  const refreshing = ref(false)
  const stage = ref<StreamStage>('idle')
  const stageLabel = ref('')
  const sourceProgress = ref<Record<string, LiveSourceProgress>>({})
  const livePreviews = ref<GlobalHotPreviewItem[]>([])
  const showLiveStrip = ref(false)

  const togglingId = ref<string | null>(null)
  const error = ref<string | null>(null)
  const notice = ref<string | null>(null)
  const warnings = ref<string[]>([])

  const enabledCount = computed(() => sources.value.filter((source) => source.enabled).length)
  const sourceProgressList = computed(() => Object.values(sourceProgress.value))

  let searchTimer: ReturnType<typeof setTimeout> | null = null
  let streamController: AbortController | null = null

  onBeforeUnmount(() => {
    if (searchTimer) clearTimeout(searchTimer)
    streamController?.abort()
  })

  watch([category, platform, sort, includeX, useLlm], () => {
    savePrefs({
      category: category.value,
      platform: platform.value,
      sort: sort.value,
      includeX: includeX.value,
      useLlm: useLlm.value
    })
  })

  async function refreshSourcesMeta() {
    const res = await listGlobalHotSources()
    sources.value = res.items
    if (injectedAuth) {
      injectedAuth.applySourcesMeta(res.proxy, res.xAuth)
    } else {
      fallbackProxy.value = res.proxy
      fallbackXAuth.value = res.xAuth
    }
  }

  async function fetchItems() {
    const res = await listGlobalHot({
      category: category.value,
      platform: platform.value,
      status: showDropped.value ? 'dropped' : 'kept',
      q: keyword.value,
      sort: sort.value,
      limit: 100
    })
    items.value = res.items
    totalKept.value = res.totalKept
    totalDropped.value = res.totalDropped
  }

  async function load() {
    loading.value = true
    error.value = null
    try {
      await Promise.all([refreshSourcesMeta(), fetchItems()])
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '加载外网热点失败'
    } finally {
      loading.value = false
    }
  }

  async function search() {
    try {
      await fetchItems()
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '筛选外网热点失败'
    }
  }

  watch([category, platform, showDropped, sort], () => {
    void search()
  })

  watch(keyword, () => {
    if (searchTimer) clearTimeout(searchTimer)
    searchTimer = setTimeout(() => {
      void search()
    }, 280)
  })

  function applyLocalFilters(raw: TriagedHotItem[]): TriagedHotItem[] {
    let list = raw
    if (platform.value.trim()) {
      list = list.filter((it) => it.platform === platform.value.trim())
    }
    const q = keyword.value.trim().toLowerCase()
    if (q) {
      list = list.filter((it) =>
        [it.title, it.zhBrief ?? '', it.sourceName, ...it.matchedTags]
          .join(' ')
          .toLowerCase()
          .includes(q)
      )
    }
    return list
  }

  function handleStreamEvent(event: GlobalHotStreamEvent) {
    if (event.type === 'stage') {
      stage.value = event.stage
      stageLabel.value = event.label
      return
    }
    if (event.type === 'source_start') {
      const prev = sourceProgress.value[event.sourceId]
      if (prev) {
        sourceProgress.value = {
          ...sourceProgress.value,
          [event.sourceId]: { ...prev, status: 'running' }
        }
      }
      return
    }
    if (event.type === 'source_done') {
      const prev = sourceProgress.value[event.sourceId]
      if (prev) {
        sourceProgress.value = {
          ...sourceProgress.value,
          [event.sourceId]: {
            ...prev,
            status: event.status,
            count: event.count,
            ...(event.error ? { error: event.error } : {})
          }
        }
      }
      if (event.previewItems.length > 0) {
        livePreviews.value = [...event.previewItems, ...livePreviews.value].slice(0, MAX_PREVIEWS)
      }
      return
    }
    if (event.type === 'triage_done') {
      totalKept.value = event.kept
      totalDropped.value = event.dropped
      if (!showDropped.value) {
        items.value = applyLocalFilters(event.items)
      }
      return
    }
    if (event.type === 'flash_batch') {
      if (showDropped.value) return
      const byUrl = new Map(event.updatedItems.map((it) => [it.urlHash, it]))
      const updatedList: TriagedHotItem[] = []
      let droppedDelta = 0
      for (const current of items.value) {
        const patch = byUrl.get(current.urlHash)
        if (!patch) {
          updatedList.push(current)
          continue
        }
        if (patch.triageStatus === 'dropped') {
          droppedDelta += 1
          continue
        }
        if (category.value !== 'all' && patch.category !== category.value) {
          continue
        }
        updatedList.push({ ...current, ...patch, id: current.id ?? patch.id })
      }
      items.value = updatedList
      if (droppedDelta > 0) {
        totalKept.value = Math.max(0, totalKept.value - droppedDelta)
        totalDropped.value += droppedDelta
      }
      return
    }
    if (event.type === 'done') {
      const res = event.result
      const extraWarnings = [...res.warnings]
      if (res.stats.xStatus !== 'ok' && res.stats.xStatus !== 'skipped') {
        extraWarnings.unshift(X_STATUS_TIP[res.stats.xStatus])
      }
      warnings.value = extraWarnings
      notice.value = `采集 ${res.stats.fetched} 条 · 入选 ${res.stats.kept} 条 · 过滤 ${res.stats.dropped} 条 · ${res.stats.flashUsed ? '中文速览已就绪' : '规则模式'}`
      return
    }
    if (event.type === 'error') {
      error.value = event.message
    }
  }

  async function refresh() {
    if (refreshing.value) return
    streamController?.abort()
    streamController = new AbortController()

    refreshing.value = true
    error.value = null
    notice.value = null
    warnings.value = []
    stage.value = 'prepare'
    stageLabel.value = '准备抓取…'
    livePreviews.value = []
    showLiveStrip.value = true

    const initialMap: Record<string, LiveSourceProgress> = {}
    for (const s of sources.value) {
      if (!s.enabled) continue
      if (s.requiresXAuth && !includeX.value) continue
      initialMap[s.id] = {
        id: s.id,
        name: s.name,
        platform: s.platform,
        requiresXAuth: s.requiresXAuth,
        status: 'pending',
        count: 0
      }
    }
    sourceProgress.value = initialMap

    try {
      await streamRefreshGlobalHot(
        {
          category: category.value,
          includeX: includeX.value,
          useLlm: useLlm.value,
          limit: 80
        },
        {
          onEvent: handleStreamEvent,
          signal: streamController.signal
        }
      )
      await Promise.all([refreshSourcesMeta(), fetchItems()])
    } catch (cause) {
      if (cause instanceof Error && cause.name === 'AbortError') {
        notice.value = '已停止当前抓取'
      } else {
        error.value = cause instanceof Error ? cause.message : '刷新外网热点失败'
      }
    } finally {
      refreshing.value = false
      streamController = null
    }
  }

  function abortRefresh() {
    if (!refreshing.value || !streamController) return
    streamController.abort()
  }

  async function toggleSource(source: GlobalHotSource) {
    if (togglingId.value) return
    togglingId.value = source.id
    error.value = null
    try {
      const updated = await setGlobalHotSourceEnabled(source.id, !source.enabled)
      sources.value = sources.value.map((item) => (item.id === updated.id ? updated : item))
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '切换信源失败'
    } finally {
      togglingId.value = null
    }
  }

  function exportCsv() {
    const header = [
      '分类',
      '中文速览',
      '原标题',
      '评分',
      '命中标签',
      '来源',
      '发布时间',
      '状态',
      '过滤原因',
      '链接'
    ]
    const rows = items.value.map((item) => [
      item.category,
      item.zhBrief ?? '',
      item.title,
      String(item.score),
      item.matchedTags.join('/'),
      item.sourceName,
      item.publishedAt ?? item.fetchedAt,
      item.triageStatus === 'kept' ? '入选' : '已过滤',
      item.dropReason ?? '',
      item.url
    ])
    const csv = [header, ...rows]
      .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
      .join('\n')
    const blob = new Blob([`\ufeff${csv}`], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `goodnews-global-hot-${Date.now()}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  onMounted(() => {
    void load()
  })

  return {
    items,
    sources,
    proxy,
    xAuth,
    totalKept,
    totalDropped,
    enabledCount,
    category,
    platform,
    keyword,
    showDropped,
    sort,
    includeX,
    useLlm,
    loading,
    refreshing,
    stage,
    stageLabel,
    sourceProgressList,
    livePreviews,
    showLiveStrip,
    togglingId,
    error,
    notice,
    warnings,
    refresh,
    abortRefresh,
    refreshSourcesMeta,
    toggleSource,
    exportCsv
  }
}
