<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { addXBloggers, listXBloggers } from '@/api/x-bloggers'
import ContextMenu, { type ContextMenuItem } from '@/components/ContextMenu.vue'
import { useDelayedLoading } from '@/composables/useDelayedLoading'
import { confirmAction } from '@/composables/useDialog'
import { detectSocialPlatform, SOCIAL_PLATFORM_LABELS } from '../composables/detect-social-link'
import { useKeywordSearch } from '../composables/useKeywordSearch'
import {
  SEARCH_CHANNEL_LABEL_MAP,
  SEARCH_CHANNEL_META,
  SEARCH_FOCUS_OPTIONS,
  SEARCH_SCENE_CATEGORIES,
  SEARCH_TIME_RANGE_LABELS,
  type SearchScenePreset
} from '../composables/keyword-search-presets'
import KeywordSearchResultList from './KeywordSearchResultList.vue'
import SearchFilterPopover from './SearchFilterPopover.vue'
import SearchHistoryPopover from './SearchHistoryPopover.vue'
import type { KeywordSearchHistoryEntry, KeywordSearchMethod } from '@/api/search'

const router = useRouter()

const {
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
} = useKeywordSearch()

const inputRef = ref<HTMLInputElement | null>(null)
const activeSceneCat = ref(SEARCH_SCENE_CATEGORIES[0]?.id ?? 'deals')
const historyMenu = ref<{ id: string; query: string; x: number; y: number } | null>(null)
const toast = ref('')
const trackedHandles = ref<Set<string>>(new Set())
const trackingHandle = ref<string | null>(null)

const detectedPlatform = computed(() => detectSocialPlatform(query.value))

function showToast(text: string) {
  toast.value = text
  window.setTimeout(() => {
    if (toast.value === text) toast.value = ''
  }, 2000)
}

function normalizeAuthorHandle(author: string | null): string | null {
  if (!author) return null
  const clean = author.trim().replace(/^@+/, '')
  return /^[A-Za-z0-9_]{1,30}$/.test(clean) ? clean : null
}

function isTrackedAuthor(author: string | null): boolean {
  const h = normalizeAuthorHandle(author)
  return h ? trackedHandles.value.has(h.toLowerCase()) : false
}

async function trackAuthor(author: string | null) {
  const handle = normalizeAuthorHandle(author)
  if (!handle || trackingHandle.value) return
  if (trackedHandles.value.has(handle.toLowerCase())) {
    showToast(`@${handle} 已在重点博主名单中`)
    return
  }
  trackingHandle.value = handle
  try {
    await addXBloggers({ rawText: `@${handle}`, groupName: 'AI 羊毛' })
    const next = new Set(trackedHandles.value)
    next.add(handle.toLowerCase())
    trackedHandles.value = next
    showToast(`已加入重点博主：@${handle}`)
  } catch (cause) {
    showToast(cause instanceof Error ? cause.message : '加入重点博主失败')
  } finally {
    trackingHandle.value = null
  }
}

onMounted(() => {
  void listXBloggers()
    .then((res) => {
      trackedHandles.value = new Set(res.items.map((b) => b.handle.toLowerCase()))
    })
    .catch(() => undefined)
})

const HISTORY_MENU_ITEMS: ContextMenuItem[] = [
  { id: 'copy_id', label: '复制记录 ID', icon: 'copy' },
  { id: 'delete', label: '删除记录', icon: 'trash', danger: true }
]

const currentScenePresets = computed(
  () => SEARCH_SCENE_CATEGORIES.find((c) => c.id === activeSceneCat.value)?.presets ?? []
)

const activeReportFocus = computed(() => {
  const preset = report.value?.focusPreset
  if (!preset || preset === 'auto') return null
  return SEARCH_FOCUS_OPTIONS.find((opt) => opt.value === preset) ?? null
})

const hasResultView = computed(
  () => searching.value || loadingHistoryDetail.value || Boolean(report.value) || displayItems.value.length > 0
)

const visibleChannelTabs = computed(() => {
  const allowed = new Set(activeChannelsForScope.value)
  return SEARCH_CHANNEL_META.filter((c) => allowed.has(c.id))
})

const showHistorySkeleton = useDelayedLoading(loadingHistoryDetail, 180)

const showSummarySkeleton = computed(
  () =>
    showHistorySkeleton.value ||
    (searching.value && !report.value && (stage.value === 'planning' || stage.value === 'synthesizing'))
)

const showListSkeleton = computed(() => {
  if (showHistorySkeleton.value) return true
  if (!searching.value || displayItems.value.length > 0) return false
  if (stage.value === 'planning') return true
  if (channelFilter.value === 'all') return true
  return isChannelLoading(channelFilter.value)
})

const listSkeletonCaption = computed(() => {
  if (loadingHistoryDetail.value) return '正在加载历史搜索详情…'
  if (stage.value === 'planning') return '正在切词并分配并行检索通道…'
  if (channelFilter.value !== 'all') {
    return `正在抓取 ${SEARCH_CHANNEL_LABEL_MAP[channelFilter.value]}，完成后立即呈现…`
  }
  return '正在多通道并行抓取中…'
})

function handleSubmit() {
  void search()
}

function goSocialCollect() {
  void router.push({ path: '/collect', query: { tab: 'social', url: query.value.trim() } })
}

function clearInput() {
  query.value = ''
  inputRef.value?.focus()
}

function resetSearchFilters() {
  scope.value = 'all'
  timeRange.value = '30d'
  focusPreset.value = 'auto'
  customPrompt.value = ''
  channels.value = SEARCH_CHANNEL_META.map((c) => c.id)
  xSort.value = 'top'
  useLlm.value = true
  hideAds.value = true
}

function onSelectPreset(preset: SearchScenePreset) {
  applyScenePreset(preset)
}

function onSelectHistory(id: string) {
  void selectHistory(id)
}

function openHistoryMenu(entry: KeywordSearchHistoryEntry, event: MouseEvent) {
  historyMenu.value = { id: entry.id, query: entry.query, x: event.clientX, y: event.clientY }
}

async function copyHistoryId(id: string) {
  try {
    await navigator.clipboard.writeText(id)
    showToast('记录 ID 已复制')
  } catch {
    window.prompt('复制失败，请手动复制记录 ID', id)
  }
}

async function deleteHistoryWithConfirm(id: string) {
  const ok = await confirmAction({
    title: '删除搜索记录',
    description: '删除后无法恢复，确定删除这条搜索记录？',
    confirmText: '删除',
    tone: 'danger'
  })
  if (!ok) return
  try {
    await removeHistory(id)
    showToast('记录已删除')
  } catch (cause) {
    showToast(cause instanceof Error ? cause.message : '删除失败')
  }
}

function handleHistoryMenuSelect(actionId: string) {
  const id = historyMenu.value?.id
  historyMenu.value = null
  if (!id) return
  if (actionId === 'copy_id') void copyHistoryId(id)
  else if (actionId === 'delete') void deleteHistoryWithConfirm(id)
}

function methodSources(method: KeywordSearchMethod) {
  if (method.sources && method.sources.length > 0) return method.sources.slice(0, 3)
  return method.sourceUrls.slice(0, 3).map((url, idx) => ({
    label: method.sourceUrls.length > 1 ? `来源${idx + 1}` : '原文',
    url
  }))
}

function stepClass(target: 'planning' | 'searching' | 'synthesizing'): string {
  const order = ['planning', 'searching', 'synthesizing']
  const curr = stage.value ? order.indexOf(stage.value) : -1
  const idx = order.indexOf(target)
  if (curr === idx) return 'is-active'
  if (curr > idx) return 'is-done'
  return ''
}
</script>

<template>
  <section class="ks">
    <form class="ks-search" @submit.prevent="handleSubmit">
      <div class="ks-input-wrap">
        <input
          ref="inputRef"
          v-model="query"
          class="ks-input"
          placeholder="输入关键词全网检索（空格分词），或选下方场景一键搜…"
          aria-label="关键词全网检索"
        />
        <button
          v-if="query"
          type="button"
          class="ks-clear"
          title="清空输入"
          aria-label="清空输入"
          @click="clearInput"
        >
          ×
        </button>
      </div>

      <SearchFilterPopover
        :scope="scope"
        :time-range="timeRange"
        :focus-preset="focusPreset"
        :custom-prompt="customPrompt"
        :channels="channels"
        :x-sort="xSort"
        :use-llm="useLlm"
        :hide-ads="hideAds"
        :disabled="searching"
        @update:scope="scope = $event"
        @update:time-range="timeRange = $event"
        @update:focus-preset="focusPreset = $event"
        @update:custom-prompt="customPrompt = $event"
        @update:x-sort="xSort = $event"
        @update:use-llm="useLlm = $event"
        @update:hide-ads="hideAds = $event"
        @toggle-channel="toggleChannel"
        @reset="resetSearchFilters"
      />

      <SearchHistoryPopover
        :history="history"
        :active-id="report?.id ?? null"
        :disabled="searching"
        @select-history="onSelectHistory"
        @select-preset="onSelectPreset"
        @open-history-menu="openHistoryMenu"
      />

      <button v-if="!searching" type="submit" class="ks-btn ks-btn--primary" :disabled="!query.trim()">
        搜索
      </button>
      <button v-else type="button" class="ks-btn ks-btn--stop" @click="abortSearch">停止</button>
    </form>

    <div v-if="detectedPlatform" class="ks-mode-bar">
      <span>已识别 {{ SOCIAL_PLATFORM_LABELS[detectedPlatform] }} 链接（属明确对象采集）</span>
      <button type="button" class="ks-mode-switch" @click="goSocialCollect">去定向采集 ↗</button>
    </div>

    <div v-if="searching" class="ks-live" role="status">
      <div class="ks-steps">
        <span class="ks-step" :class="stepClass('planning')">① 拆解切词</span>
        <span class="ks-step" :class="stepClass('searching')">② 并行抓源</span>
        <span class="ks-step" :class="stepClass('synthesizing')">③ 提炼要点</span>
      </div>
      <span class="ks-live-msg">{{ stageMessage }}</span>
      <div v-if="activeChannelStats.length > 0" class="ks-stat-chips">
        <span
          v-for="st in activeChannelStats"
          :key="st.channel"
          class="ks-stat"
          :class="`is-${st.status}`"
          :title="st.message ?? undefined"
        >
          {{ st.label }} {{ st.count }}
        </span>
      </div>
    </div>

    <div v-if="(livePlan?.keywords?.length ?? 0) > 1 && (searching || report)" class="ks-kw-strip">
      <span class="ks-kw-label">切词：</span>
      <span v-for="kw in livePlan?.keywords" :key="kw" class="ks-kw-chip">{{ kw }}</span>
    </div>

    <p v-if="error" class="ks-error">{{ error }}</p>

    <div v-if="!hasResultView" class="ks-idle">
      <div class="ks-scenes">
        <div class="ks-scenes__head">
          <span class="ks-opt-label">常用场景</span>
          <div class="ks-scopes" role="tablist" aria-label="场景分类">
            <button
              v-for="cat in SEARCH_SCENE_CATEGORIES"
              :key="cat.id"
              type="button"
              class="ks-pill"
              :class="{ 'is-active': activeSceneCat === cat.id }"
              @click="activeSceneCat = cat.id"
            >
              {{ cat.label }}
            </button>
          </div>
        </div>
        <div class="ks-starters">
          <button
            v-for="preset in currentScenePresets"
            :key="preset.label"
            type="button"
            class="ks-chip"
            :disabled="searching"
            :title="preset.customPrompt ?? preset.query"
            @click="onSelectPreset(preset)"
          >
            {{ preset.label }}
          </button>
        </div>
      </div>

      <p class="ks-empty">输入关键词或点击上方场景一键全网搜；已知 B站/抖音/小红书链接请走左侧「定向采集」。</p>
    </div>

    <template v-if="hasResultView">
      <div v-if="showSummarySkeleton" class="ks-card ks-card-skeleton" aria-busy="true">
        <div class="ks-sk-bar ks-sk-bar--title" />
        <div class="ks-sk-bar ks-sk-bar--wide" />
        <div class="ks-sk-bar ks-sk-bar--mid" />
      </div>

      <div v-else-if="report" class="ks-card">
        <header class="ks-card__head">
          <div class="ks-card__title-row">
            <strong>AI 要点提炼</strong>
            <span v-if="report.timeRange" class="ks-stat">{{ SEARCH_TIME_RANGE_LABELS[report.timeRange] }}</span>
            <span v-if="activeReportFocus" class="ks-stat" :title="activeReportFocus.tip">
              {{ activeReportFocus.label }}
            </span>
            <div class="ks-stat-chips">
              <span
                v-for="st in report.channelStats"
                :key="st.channel"
                class="ks-stat"
                :class="`is-${st.status}`"
                :title="st.message ?? undefined"
              >
                {{ st.label }} {{ st.count }}
              </span>
            </div>
          </div>
          <div class="ks-card__actions">
            <button type="button" class="ks-btn ks-btn--sm" @click="copySummary">
              {{ copied ? '已复制' : '复制清单' }}
            </button>
            <button type="button" class="ks-btn ks-btn--sm" :disabled="displayItems.length === 0" @click="exportCsv">
              导出 CSV
            </button>
            <button type="button" class="ks-btn ks-btn--sm" @click="summaryCollapsed = !summaryCollapsed">
              {{ summaryCollapsed ? '展开' : '收起' }}
            </button>
          </div>
        </header>

        <template v-if="!summaryCollapsed">
          <p class="ks-summary">{{ report.summary }}</p>

          <ul v-if="report.warnings.length > 0" class="ks-warnings">
            <li v-for="w in report.warnings" :key="w">{{ w }}</li>
          </ul>

          <ul v-if="report.methods.length > 0" class="ks-methods">
            <li v-for="(m, idx) in report.methods" :key="idx" class="ks-method">
              <div class="ks-method__top">
                <span class="ks-tag-prod">{{ m.product }}</span>
                <span class="ks-tag-region">{{ m.regionOrChannel }}</span>
                <strong>{{ m.title }}</strong>
              </div>
              <p class="ks-method__body">{{ m.howTo }}</p>
              <div class="ks-method__foot">
                <span v-if="m.caveat" class="ks-method__caveat">注意：{{ m.caveat }}</span>
                <span class="ks-method__links">
                  <a v-for="src in methodSources(m)" :key="src.url" :href="src.url" target="_blank" rel="noreferrer">
                    {{ src.label }} ↗
                  </a>
                </span>
              </div>
            </li>
          </ul>
        </template>
      </div>

      <div class="ks-filter-bar">
        <div class="ks-tabs">
          <button type="button" class="ks-tab" :class="{ 'is-active': channelFilter === 'all' }" @click="channelFilter = 'all'">
            全部 ({{ totalVisibleItems }})
          </button>
          <button
            v-for="ch in visibleChannelTabs"
            :key="ch.id"
            type="button"
            class="ks-tab"
            :class="{ 'is-active': channelFilter === ch.id }"
            @click="channelFilter = ch.id"
          >
            <span v-if="isChannelLoading(ch.id)" class="ks-tab-dot" aria-hidden="true" />
            <span>{{ ch.label }}</span>
            <span v-if="isChannelLoading(ch.id)" class="ks-tab-ing">抓取中</span>
            <span v-else-if="channelItemCount(ch.id) > 0">({{ channelItemCount(ch.id) }})</span>
          </button>
        </div>

        <button v-if="hiddenAdCount > 0" type="button" class="ks-ad-toggle" @click="hideAds = !hideAds">
          {{ hideAds ? `已隐藏 ${hiddenAdCount} 条代过广告（点此查看）` : '隐藏代过/小店广告' }}
        </button>
      </div>

      <div v-if="showListSkeleton" class="ks-skeleton-wrap" aria-busy="true">
        <p class="ks-skeleton-tip">
          <span class="ks-tab-dot" aria-hidden="true" />
          <span>{{ listSkeletonCaption }}</span>
        </p>
        <ul class="ks-skeletons">
          <li v-for="n in 5" :key="n" class="ks-skeleton-row">
            <div class="ks-sk-bar ks-sk-bar--wide" />
            <div class="ks-sk-bar ks-sk-bar--mid" />
          </li>
        </ul>
      </div>

      <p v-else-if="displayItems.length === 0 && !searching && !loadingHistoryDetail" class="ks-empty">
        该来源暂无匹配结果，可切换「全部」或其他通道查看。
      </p>

      <KeywordSearchResultList
        v-else-if="displayItems.length > 0"
        :items="displayItems"
        :tracking-handle="trackingHandle"
        :normalize-author-handle="normalizeAuthorHandle"
        :is-tracked-author="isTrackedAuthor"
        @track-author="trackAuthor"
      />
    </template>

    <ContextMenu
      :open="Boolean(historyMenu)"
      :x="historyMenu?.x ?? 0"
      :y="historyMenu?.y ?? 0"
      :items="HISTORY_MENU_ITEMS"
      @select="handleHistoryMenuSelect"
      @close="historyMenu = null"
    />

    <Teleport to="body">
      <p v-if="toast" class="ks-toast" role="status">{{ toast }}</p>
    </Teleport>
  </section>
</template>

<style scoped src="./keyword-search.css"></style>
