import { computed, onMounted, ref, watch } from 'vue'
import {
  deleteKeywordSearch,
  getKeywordSearch,
  listKeywordSearchHistory,
  streamKeywordSearch,
  type KeywordSearchChannel,
  type KeywordSearchChannelStat,
  type KeywordSearchFocusPreset,
  type KeywordSearchHistoryEntry,
  type KeywordSearchItem,
  type KeywordSearchPlan,
  type KeywordSearchReport,
  type KeywordSearchScope,
  type KeywordSearchTimeRange
} from '@/api/search'
import type { SearchScenePreset } from './keyword-search-presets'

const PREFS_KEY = 'goodnews:kw-search:prefs:v3'
const LEGACY_PREFS_V2_KEY = 'goodnews:kw-search:prefs:v2'
const LEGACY_PREFS_KEY = 'goodnews:kw-search:prefs:v1'
const ALL_CHANNELS: KeywordSearchChannel[] = [
  'x',
  'reddit',
  'web',
  'bilibili',
  'domestic_news',
  'zh_guides',
  'github',
  'hn'
]
const VALID_TIME_RANGES: KeywordSearchTimeRange[] = ['24h', '7d', '30d', '90d', 'all']
const VALID_FOCUS_PRESETS: KeywordSearchFocusPreset[] = [
  'auto',
  'deals',
  'learn',
  'pitfalls',
  'alternatives',
  'tech_updates'
]

type SavedPrefs = {
  scope: KeywordSearchScope
  timeRange: KeywordSearchTimeRange
  focusPreset: KeywordSearchFocusPreset
  customPrompt: string
  channels: KeywordSearchChannel[]
  xSort: 'top' | 'live'
  useLlm: boolean
  hideAds: boolean
}

function loadPrefs(): SavedPrefs {
  const defaults: SavedPrefs = {
    scope: 'all',
    timeRange: '30d',
    focusPreset: 'auto',
    customPrompt: '',
    channels: [...ALL_CHANNELS],
    xSort: 'top',
    useLlm: true,
    hideAds: true
  }
  try {
    const v3Raw = localStorage.getItem(PREFS_KEY)
    const v2Raw = v3Raw ? null : localStorage.getItem(LEGACY_PREFS_V2_KEY)
    const v1Raw = v3Raw || v2Raw ? null : localStorage.getItem(LEGACY_PREFS_KEY)
    const raw = v3Raw ?? v2Raw ?? v1Raw
    if (!raw) return defaults
    const parsed = JSON.parse(raw) as Partial<SavedPrefs>
    let channels = Array.isArray(parsed.channels)
      ? parsed.channels.filter((c): c is KeywordSearchChannel => ALL_CHANNELS.includes(c))
      : defaults.channels
    if (v1Raw && channels.length > 0) {
      channels = [...new Set<KeywordSearchChannel>([...channels, 'reddit', 'web', 'bilibili'])]
    } else if (v2Raw && channels.length > 0) {
      channels = [...new Set<KeywordSearchChannel>([...channels, 'bilibili'])]
    }
    return {
      scope:
        parsed.scope === 'all' || parsed.scope === 'overseas' || parsed.scope === 'domestic'
          ? parsed.scope
          : defaults.scope,
      timeRange:
        parsed.timeRange && VALID_TIME_RANGES.includes(parsed.timeRange)
          ? parsed.timeRange
          : defaults.timeRange,
      focusPreset:
        parsed.focusPreset && VALID_FOCUS_PRESETS.includes(parsed.focusPreset)
          ? parsed.focusPreset
          : defaults.focusPreset,
      customPrompt: typeof parsed.customPrompt === 'string' ? parsed.customPrompt : '',
      channels: channels.length > 0 ? channels : defaults.channels,
      xSort: parsed.xSort === 'live' ? 'live' : 'top',
      useLlm: parsed.useLlm !== false,
      hideAds: parsed.hideAds !== false
    }
  } catch {
    return defaults
  }
}

function filterChannelsByScope(
  list: KeywordSearchChannel[],
  targetScope: KeywordSearchScope
): KeywordSearchChannel[] {
  return list.filter((ch) => {
    if (targetScope === 'overseas') {
      return ch === 'x' || ch === 'reddit' || ch === 'web' || ch === 'github' || ch === 'hn'
    }
    if (targetScope === 'domestic') {
      return ch === 'web' || ch === 'bilibili' || ch === 'domestic_news' || ch === 'zh_guides'
    }
    return true
  })
}

export function useKeywordSearch() {
  const prefs = loadPrefs()

  const query = ref('')
  const scope = ref<KeywordSearchScope>(prefs.scope)
  const timeRange = ref<KeywordSearchTimeRange>(prefs.timeRange)
  const focusPreset = ref<KeywordSearchFocusPreset>(prefs.focusPreset)
  const customPrompt = ref<string>(prefs.customPrompt)
  const channels = ref<KeywordSearchChannel[]>(prefs.channels)
  const xSort = ref<'top' | 'live'>(prefs.xSort)
  const useLlm = ref(prefs.useLlm)
  const hideAds = ref(prefs.hideAds)
  const channelFilter = ref<'all' | KeywordSearchChannel>('all')

  const searching = ref(false)
  const loadingHistory = ref(false)
  const loadingHistoryDetail = ref(false)
  const summaryCollapsed = ref(false)
  const stage = ref<'planning' | 'searching' | 'synthesizing' | null>(null)
  const stageMessage = ref('')
  const livePlan = ref<KeywordSearchPlan | null>(null)
  const liveStats = ref<KeywordSearchChannelStat[]>([])
  const liveItems = ref<KeywordSearchItem[]>([])
  const runningChannels = ref<KeywordSearchChannel[]>([])
  const report = ref<KeywordSearchReport | null>(null)
  const history = ref<KeywordSearchHistoryEntry[]>([])
  const error = ref<string | null>(null)
  const copied = ref(false)

  let activeController: AbortController | null = null

  watch(
    [scope, timeRange, focusPreset, customPrompt, channels, xSort, useLlm, hideAds],
    () => {
      try {
        localStorage.setItem(
          PREFS_KEY,
          JSON.stringify({
            scope: scope.value,
            timeRange: timeRange.value,
            focusPreset: focusPreset.value,
            customPrompt: customPrompt.value,
            channels: channels.value,
            xSort: xSort.value,
            useLlm: useLlm.value,
            hideAds: hideAds.value
          })
        )
      } catch {
        // 忽略无痕模式写入受限
      }
    },
    { deep: true }
  )

  const activeChannelsForScope = computed<KeywordSearchChannel[]>(() => {
    if (report.value && !searching.value && report.value.channels.length > 0) {
      return report.value.channels
    }
    return filterChannelsByScope(channels.value, scope.value)
  })

  const displayItems = computed(() => {
    const base = report.value?.items ?? liveItems.value
    return base.filter((item) => {
      if (hideAds.value && item.isAdOrReseller) return false
      if (channelFilter.value !== 'all' && item.channel !== channelFilter.value) return false
      return true
    })
  })

  const totalVisibleItems = computed(() => {
    const base = report.value?.items ?? liveItems.value
    return base.filter((item) => !hideAds.value || !item.isAdOrReseller).length
  })

  const hiddenAdCount = computed(() => {
    const base = report.value?.items ?? liveItems.value
    return base.filter((item) => item.isAdOrReseller).length
  })

  const activeChannelStats = computed(() => report.value?.channelStats ?? liveStats.value)

  function isChannelLoading(ch: KeywordSearchChannel): boolean {
    return searching.value && runningChannels.value.includes(ch)
  }

  function channelItemCount(ch: KeywordSearchChannel): number {
    const base = report.value?.items ?? liveItems.value
    return base.filter((i) => i.channel === ch && (!hideAds.value || !i.isAdOrReseller)).length
  }

  function toggleChannel(channel: KeywordSearchChannel) {
    const idx = channels.value.indexOf(channel)
    if (idx === -1) {
      channels.value = [...channels.value, channel]
    } else if (channels.value.length > 1) {
      channels.value = channels.value.filter((c) => c !== channel)
    }
  }

  async function refreshHistory(restoreLatest = false) {
    loadingHistory.value = true
    try {
      const res = await listKeywordSearchHistory(15)
      history.value = res.items
      if (restoreLatest && res.latest && !report.value) {
        report.value = res.latest
        query.value = res.latest.query
      }
    } catch {
      // 忽略首次历史加载失败
    } finally {
      loadingHistory.value = false
    }
  }

  async function search(customQuery?: string) {
    const target = (customQuery ?? query.value).trim()
    if (!target || searching.value) return
    query.value = target

    activeController?.abort()
    const controller = new AbortController()
    activeController = controller

    const active = filterChannelsByScope(channels.value, scope.value)
    searching.value = true
    error.value = null
    stage.value = 'planning'
    stageMessage.value = '正在切词并规划检索策略…'
    livePlan.value = null
    liveStats.value = []
    liveItems.value = []
    runningChannels.value = active
    report.value = null
    summaryCollapsed.value = false
    channelFilter.value = 'all'

    try {
      const trimmedPrompt = customPrompt.value.trim()
      const result = await streamKeywordSearch(
        {
          query: target,
          scope: scope.value,
          timeRange: timeRange.value,
          focusPreset: focusPreset.value,
          ...(trimmedPrompt ? { customPrompt: trimmedPrompt } : {}),
          channels: channels.value,
          xSort: xSort.value,
          useLlm: useLlm.value
        },
        {
          signal: controller.signal,
          onEvent(ev) {
            if (ev.type === 'stage') {
              stage.value = ev.stage
              stageMessage.value = ev.message
            } else if (ev.type === 'plan') {
              livePlan.value = ev.plan
            } else if (ev.type === 'channel_start') {
              if (!runningChannels.value.includes(ev.channel)) {
                runningChannels.value = [...runningChannels.value, ev.channel]
              }
            } else if (ev.type === 'channel_done') {
              runningChannels.value = runningChannels.value.filter((c) => c !== ev.stat.channel)
              liveStats.value = [
                ...liveStats.value.filter((s) => s.channel !== ev.stat.channel),
                ev.stat
              ]
              if (ev.items.length > 0) {
                const seen = new Set(liveItems.value.map((i) => i.url))
                const next = ev.items.filter((i) => !seen.has(i.url))
                liveItems.value = [...liveItems.value, ...next]
              }
            } else if (ev.type === 'done') {
              report.value = ev.report
              livePlan.value = ev.report.plan
              runningChannels.value = []
            } else if (ev.type === 'error') {
              error.value = ev.message
            }
          }
        }
      )

      if (result) {
        report.value = result
        await refreshHistory(false)
      }
    } catch (cause) {
      if ((cause as { name?: string }).name !== 'AbortError') {
        error.value = cause instanceof Error ? cause.message : '搜索失败'
      }
    } finally {
      if (activeController === controller) activeController = null
      searching.value = false
      runningChannels.value = []
      stage.value = null
    }
  }

  function applyScenePreset(preset: SearchScenePreset) {
    if (searching.value) return
    query.value = preset.query
    scope.value = preset.scope
    timeRange.value = preset.timeRange
    focusPreset.value = preset.focusPreset
    customPrompt.value = preset.customPrompt ?? ''
    void search(preset.query)
  }

  function abortSearch() {
    activeController?.abort()
    activeController = null
    searching.value = false
    runningChannels.value = []
    stage.value = null
  }

  async function selectHistory(id: string) {
    loadingHistoryDetail.value = true
    error.value = null
    try {
      const loaded = await getKeywordSearch(id)
      report.value = loaded
      livePlan.value = loaded.plan
      query.value = loaded.query
      channelFilter.value = 'all'
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '读取历史搜索失败'
    } finally {
      loadingHistoryDetail.value = false
    }
  }

  async function removeHistory(id: string) {
    await deleteKeywordSearch(id)
    history.value = history.value.filter((h) => h.id !== id)
    if (report.value?.id === id) report.value = null
  }

  async function copySummary() {
    const current = report.value
    if (!current) return
    const lines = [
      `关键词：${current.query}`,
      `综述：${current.summary}`,
      ...(current.methods.length > 0
        ? [
            '',
            '要点清单：',
            ...current.methods.map((m, i) => {
              const firstUrl = m.sources?.[0]?.url ?? m.sourceUrls[0] ?? ''
              return `${i + 1}. [${m.product} · ${m.regionOrChannel}] ${m.title}：${m.howTo}${m.caveat ? `（注意：${m.caveat}）` : ''} ${firstUrl}`
            })
          ]
        : [])
    ]
    await navigator.clipboard.writeText(lines.join('\n')).catch(() => undefined)
    copied.value = true
    setTimeout(() => {
      copied.value = false
    }, 1800)
  }

  function exportCsv() {
    const items = displayItems.value
    if (items.length === 0) return
    const header = ['通道', '来源', '标题/摘要', '原文', '发布时间', '疑似代充广告', '链接']
    const rows = items.map((item) => [
      item.channel,
      item.sourceName,
      item.zhBrief || item.title,
      item.title,
      item.publishedAt ?? '',
      item.isAdOrReseller ? '是' : '否',
      item.url
    ])
    const csv = [header, ...rows]
      .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
      .join('\n')
    const blob = new Blob([`\ufeff${csv}`], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `goodnews-search-${Date.now()}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  onMounted(() => {
    void refreshHistory(true)
  })

  return {
    query,
    scope,
    timeRange,
    focusPreset,
    customPrompt,
    channels,
    xSort,
    useLlm,
    hideAds,
    channelFilter,
    searching,
    loadingHistory,
    loadingHistoryDetail,
    summaryCollapsed,
    stage,
    stageMessage,
    livePlan,
    activeChannelsForScope,
    activeChannelStats,
    displayItems,
    totalVisibleItems,
    hiddenAdCount,
    report,
    history,
    error,
    copied,
    isChannelLoading,
    channelItemCount,
    toggleChannel,
    applyScenePreset,
    search,
    abortSearch,
    selectHistory,
    removeHistory,
    copySummary,
    exportCsv
  }
}
