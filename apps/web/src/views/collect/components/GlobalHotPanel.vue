<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { formatExactTime } from '@/api/intel'
import { addXBloggers, listXBloggers } from '@/api/x-bloggers'
import { useBookmarks } from '@/composables/useBookmarks'
import { useDelayedLoading } from '@/composables/useDelayedLoading'
import { useItemInspector } from '@/composables/useItemInspector'
import { useSourceReader } from '@/composables/useSourceReader'
import { itemIdentity, useGlobalHot } from '../composables/useGlobalHot'
import GlobalHotLiveStrip from './GlobalHotLiveStrip.vue'
import GlobalHotSourcePopover from './GlobalHotSourcePopover.vue'
import type { HotCategory, HotMetrics, ScoreBreakdown, TriagedHotItem } from '@/api/global-hot'

const {
  items,
  sources,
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
  toggleSource,
  exportCsv
} = useGlobalHot()

const CATEGORY_TABS: Array<{ id: 'all' | HotCategory; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'ai', label: 'AI' },
  { id: 'tech', label: '科技' },
  { id: 'politics', label: '时政' }
]

const CATEGORY_LABEL: Record<HotCategory, string> = {
  ai: 'AI',
  tech: '科技',
  politics: '时政',
  other: '其他'
}

const PLATFORM_OPTIONS = [
  { value: '', label: '全部平台' },
  { value: 'x', label: 'X' },
  { value: 'hackernews', label: 'HN' },
  { value: 'github', label: 'GitHub' },
  { value: 'huggingface', label: 'HF' },
  { value: 'reddit', label: 'Reddit' },
  { value: 'v2ex', label: 'V2EX' },
  { value: 'nodeseek', label: 'NodeSeek' },
  { value: 'telegram', label: 'Telegram' },
  { value: 'rss', label: '外媒' }
]

const SORT_OPTIONS: Array<{ value: 'score' | 'latest' | 'heat'; label: string }> = [
  { value: 'score', label: '综合分' },
  { value: 'latest', label: '最新' },
  { value: 'heat', label: '热度' }
]

const { ensureLoaded: ensureBookmarksLoaded, isBookmarked, toggleBookmark } = useBookmarks()
const showSkeleton = useDelayedLoading(loading, 180)
const { openInspect, isInspectingUrl } = useItemInspector()
const { openReader, isReadingUrl } = useSourceReader()
const filterOpen = ref(false)
const filterRoot = ref<HTMLElement | null>(null)
const trackedHandles = ref<Set<string>>(new Set())
const trackingHandle = ref<string | null>(null)
const trackToast = ref('')

const filterTriggerLabel = computed(() => {
  const parts: string[] = []
  if (platform.value) {
    parts.push(PLATFORM_OPTIONS.find((p) => p.value === platform.value)?.label ?? platform.value)
  }
  if (sort.value !== 'score') {
    parts.push(SORT_OPTIONS.find((s) => s.value === sort.value)?.label ?? sort.value)
  }
  if (showDropped.value) parts.push('已过滤')
  return parts.length > 0 ? parts.join(' · ') : '筛选'
})

const hasCustomFilter = computed(() => Boolean(platform.value) || sort.value !== 'score' || showDropped.value)

function formatTime(value: string | null): string {
  return formatExactTime(value)
}

function formatMetrics(metrics: HotMetrics): string {
  const parts: string[] = []
  if (typeof metrics.likes === 'number' && metrics.likes > 0) {
    parts.push(`${metrics.likes} 赞`)
  } else if (typeof metrics.points === 'number' && metrics.points > 0) {
    parts.push(`${metrics.points} 热度`)
  } else if (typeof metrics.upvotes === 'number' && metrics.upvotes > 0) {
    parts.push(`${metrics.upvotes} 赞`)
  }

  const replyCount =
    typeof metrics.comments === 'number' && metrics.comments > 0
      ? metrics.comments
      : typeof metrics.replies === 'number' && metrics.replies > 0
        ? metrics.replies
        : 0
  if (replyCount > 0) parts.push(`${replyCount} 回复`)

  if (typeof metrics.views === 'number' && metrics.views > 0 && parts.length < 2) {
    parts.push(`${metrics.views} 浏览`)
  }
  if (parts.length === 0 && metrics.postCount) parts.push(metrics.postCount)
  return parts.join(' · ')
}

function scoreHint(breakdown: ScoreBreakdown): string {
  return [
    `领域 ${breakdown.domainScore}`,
    `热度 ${breakdown.heatScore}`,
    `时效 ${breakdown.freshnessScore}`,
    `来源 ${breakdown.sourceBonus}`,
    breakdown.penalty ? `惩罚 ${breakdown.penalty}` : ''
  ]
    .filter(Boolean)
    .join(' + ')
}

function keyOf(item: TriagedHotItem): string {
  return itemIdentity(item)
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
    trackToast.value = `@${handle} 已在重点博主名单中`
    window.setTimeout(() => {
      if (trackToast.value.includes(handle)) trackToast.value = ''
    }, 1800)
    return
  }
  trackingHandle.value = handle
  try {
    await addXBloggers({ rawText: `@${handle}`, groupName: 'AI 干货' })
    const next = new Set(trackedHandles.value)
    next.add(handle.toLowerCase())
    trackedHandles.value = next
    trackToast.value = `已加入重点博主：@${handle}`
    window.setTimeout(() => {
      if (trackToast.value.includes(handle)) trackToast.value = ''
    }, 1800)
  } finally {
    trackingHandle.value = null
  }
}

function inspectItem(item: TriagedHotItem) {
  void openInspect({
    url: item.url,
    title: item.title,
    zhBrief: item.zhBrief,
    summary: item.summary,
    sourceName: item.sourceName
  })
}

function toggleSave(item: TriagedHotItem) {
  void toggleBookmark({
    url: item.url,
    title: item.zhBrief || item.title,
    summary: item.summary,
    sourceName: item.sourceName,
    sourceType: 'hot'
  })
}

function onDocPointerDown(ev: MouseEvent) {
  if (!filterOpen.value || !filterRoot.value) return
  if (!filterRoot.value.contains(ev.target as Node)) filterOpen.value = false
}

function onDocKeyDown(ev: KeyboardEvent) {
  if (ev.key === 'Escape' && filterOpen.value) filterOpen.value = false
}

onMounted(() => {
  void ensureBookmarksLoaded()
  void listXBloggers()
    .then((res) => {
      trackedHandles.value = new Set(res.items.map((b) => b.handle.toLowerCase()))
    })
    .catch(() => undefined)
  window.addEventListener('pointerdown', onDocPointerDown)
  window.addEventListener('keydown', onDocKeyDown)
})

onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', onDocPointerDown)
  window.removeEventListener('keydown', onDocKeyDown)
})
</script>

<template>
  <section class="gh">
    <header class="gh-bar">
      <div class="gh-bar__group">
        <slot name="region-switch" />

        <div class="gh-cats" role="tablist" aria-label="热点领域">
          <button
            v-for="tab in CATEGORY_TABS"
            :key="tab.id"
            type="button"
            class="gh-cat"
            :class="{ 'is-active': category === tab.id }"
            @click="category = tab.id"
          >
            {{ tab.label }}
          </button>
        </div>
      </div>

      <div class="gh-bar__group">
        <GlobalHotSourcePopover
          :sources="sources"
          :enabled-count="enabledCount"
          :include-x="includeX"
          :use-llm="useLlm"
          :x-logged-in="xAuth.loggedIn"
          :toggling-id="togglingId"
          :disabled="refreshing"
          @toggle-source="toggleSource"
          @update:include-x="includeX = $event"
          @update:use-llm="useLlm = $event"
        />

        <button
          type="button"
          class="gh-btn"
          :disabled="items.length === 0"
          title="导出当前结果列表为 CSV"
          @click="exportCsv"
        >
          导出
        </button>

        <button
          v-if="!refreshing"
          type="button"
          class="gh-btn gh-btn--primary"
          :disabled="enabledCount === 0"
          @click="refresh"
        >
          开始抓取
        </button>
        <button v-else type="button" class="gh-btn gh-btn--stop" @click="abortRefresh">
          停止抓取
        </button>
      </div>
    </header>

    <div class="gh-filters">
      <input v-model="keyword" class="gh-input" placeholder="筛选关键词或标签…" />

      <div class="gh-filters__right">
        <button
          v-if="showDropped"
          type="button"
          class="gh-drop-chip"
          @click="showDropped = false"
        >
          查看已过滤 ({{ totalDropped }}) · 返回入选 ({{ totalKept }}) ×
        </button>

        <div ref="filterRoot" class="gh-fpop">
          <button
            type="button"
            class="gh-btn"
            :class="{ 'is-active': filterOpen || hasCustomFilter }"
            title="按平台、排序方式及过滤状态筛选"
            @click="filterOpen = !filterOpen"
          >
            <span>{{ filterTriggerLabel }}</span>
            <span class="gh-caret" aria-hidden="true">▾</span>
          </button>

          <div v-if="filterOpen" class="gh-fpop__panel" role="dialog" aria-label="外网热点筛选">
            <div class="gh-fpop__sec">
              <span class="gh-fpop__label">平台</span>
              <div class="gh-fpop__pills">
                <button
                  v-for="opt in PLATFORM_OPTIONS"
                  :key="opt.value"
                  type="button"
                  class="gh-fpop__pill"
                  :class="{ 'is-active': platform === opt.value }"
                  @click="platform = opt.value"
                >
                  {{ opt.label }}
                </button>
              </div>
            </div>

            <div class="gh-fpop__sec">
              <span class="gh-fpop__label">排序</span>
              <div class="gh-fpop__pills">
                <button
                  v-for="opt in SORT_OPTIONS"
                  :key="opt.value"
                  type="button"
                  class="gh-fpop__pill"
                  :class="{ 'is-active': sort === opt.value }"
                  @click="sort = opt.value"
                >
                  {{ opt.label }}
                </button>
              </div>
            </div>

            <div class="gh-fpop__foot">
              <label class="gh-fpop__check">
                <input v-model="showDropped" type="checkbox" />
                <span>查看被过滤条目 ({{ totalDropped }})</span>
              </label>
            </div>
          </div>
        </div>
      </div>
    </div>

    <GlobalHotLiveStrip
      v-if="refreshing || sourceProgressList.length > 0"
      :expanded="showLiveStrip"
      :refreshing="refreshing"
      :stage="stage"
      :stage-label="stageLabel"
      :sources="sourceProgressList"
      :previews="livePreviews"
      @toggle="showLiveStrip = !showLiveStrip"
    />

    <p v-if="notice && !refreshing" class="gh-notice">{{ notice }}</p>
    <ul v-if="warnings.length > 0" class="gh-warnings">
      <li v-for="warning in warnings" :key="warning">{{ warning }}</li>
    </ul>
    <p v-if="error" class="gh-error">{{ error }}</p>

    <ul v-if="showSkeleton && items.length === 0" class="gh-skeletons" aria-hidden="true">
      <li v-for="n in 4" :key="n" class="gh-skeleton" />
    </ul>

    <p v-else-if="!loading && items.length === 0 && !refreshing" class="gh-empty">
      {{
        showDropped
          ? '当前筛选条件下没有被过滤的条目。'
          : '暂无热点结果，确认右上角信源后点击「开始抓取」。'
      }}
    </p>

    <ul v-else-if="items.length > 0" class="gh-list">
      <li v-for="item in items" :key="keyOf(item)" class="gh-row">
        <div class="gh-row__main">
          <div class="gh-row__top">
            <span class="gh-badge" :class="`is-${item.category}`">
              {{ CATEGORY_LABEL[item.category] }}
            </span>
            <a :href="item.url" target="_blank" rel="noreferrer" class="gh-row__headline">
              {{ item.zhBrief || item.title }}
            </a>
          </div>

          <div class="gh-row__meta">
            <span v-if="item.zhBrief" class="gh-row__orig" :title="item.title">{{ item.title }}</span>
            <span class="gh-row__src">{{ item.sourceName }}</span>
            <template v-if="item.platform === 'x' && normalizeAuthorHandle(item.author)">
              <span>@{{ normalizeAuthorHandle(item.author) }}</span>
              <button
                type="button"
                class="gh-track-btn"
                :class="{ 'is-tracked': isTrackedAuthor(item.author) }"
                :disabled="trackingHandle === normalizeAuthorHandle(item.author)"
                @click="trackAuthor(item.author)"
              >
                {{ isTrackedAuthor(item.author) ? '已追踪' : '+ 追踪' }}
              </button>
            </template>
            <span v-if="item.alsoReportedBy.length > 0" class="gh-row__multi">
              +{{ item.alsoReportedBy.length }}源
            </span>
            <span :class="{ 'gh-row__undated': !item.publishedAt }">
              {{ formatTime(item.publishedAt) }}
            </span>
            <span v-for="tag in item.matchedTags.slice(0, 3)" :key="tag" class="gh-tag">
              {{ tag }}
            </span>
            <span v-if="formatMetrics(item.metrics)" class="gh-row__metric">
              {{ formatMetrics(item.metrics) }}
            </span>
          </div>

          <p v-if="item.dropReason" class="gh-row__drop">原因：{{ item.dropReason }}</p>
        </div>

        <div class="gh-row__aside">
          <span class="gh-score" :title="scoreHint(item.scoreBreakdown)">
            {{ Math.round(item.score) }}分
          </span>
          <button
            type="button"
            class="gh-verify"
            :class="{ 'is-saved': isBookmarked(item.url) }"
            :title="isBookmarked(item.url) ? '取消收藏' : '加入收藏夹'"
            @click="toggleSave(item)"
          >
            {{ isBookmarked(item.url) ? '已收藏' : '收藏' }}
          </button>
          <button
            type="button"
            class="gh-verify"
            :class="{ 'is-active': isReadingUrl(item.url) }"
            title="直读原文正文与评论回复"
            @click="void openReader(item.url, item.title)"
          >
            深读
          </button>
          <button
            type="button"
            class="gh-verify"
            :class="{ 'is-active': isInspectingUrl(item.url) }"
            title="就地直读原文并排查社区避坑与实操步骤"
            @click="inspectItem(item)"
          >
            鉴定
          </button>
        </div>
      </li>
    </ul>

    <Teleport to="body">
      <p v-if="trackToast" class="gh-track-toast" role="status">{{ trackToast }}</p>
    </Teleport>
  </section>
</template>

<style scoped>
.gh { display: flex; flex-direction: column; gap: 10px; }
.gh-bar {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
  gap: 8px; padding: 8px 0; border-bottom: 1px solid var(--os-border-soft);
}
.gh-bar__group { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.gh-btn {
  display: inline-flex; align-items: center; gap: 6px;
  height: 30px; padding: 0 12px; border: 1px solid var(--os-border); border-radius: 8px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 12.5px; cursor: pointer; white-space: nowrap;
}
.gh-btn.is-active { border-color: var(--os-primary); color: var(--os-primary); }
.gh-btn--primary { border-color: transparent; background: var(--os-primary); color: #fff; font-weight: 500; }
.gh-btn--stop { border-color: transparent; background: var(--os-danger); color: #fff; font-weight: 500; }
.gh-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.gh-caret { font-size: 10px; opacity: 0.65; }
.gh-cats { display: inline-flex; align-items: center; gap: 4px; }
.gh-cat {
  height: 28px; padding: 0 10px; border: none; border-radius: 999px;
  background: transparent; color: var(--os-text-3); font-size: 12.5px; cursor: pointer;
}
.gh-cat:hover { background: var(--os-bg-subtle); color: var(--os-text); }
.gh-cat.is-active { background: var(--os-text); color: var(--gn-card); font-weight: 500; }
.gh-filters {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;
}
.gh-input {
  flex: 1 1 220px; max-width: 320px; height: 30px; padding: 0 10px;
  border: 1px solid var(--os-border); border-radius: 8px;
  background: var(--gn-card); color: var(--os-text); font-size: 12.5px; outline: none;
}
.gh-input:focus { border-color: var(--os-primary); }
.gh-filters__right { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.gh-drop-chip {
  height: 28px; padding: 0 10px; border: 1px solid var(--os-border); border-radius: 999px;
  background: var(--dsw-static-amber-100); color: var(--os-warn); font-size: 11.5px; cursor: pointer;
}
.gh-fpop { position: relative; }
.gh-fpop__panel {
  position: absolute; top: calc(100% + 6px); right: 0; z-index: 40;
  width: min(300px, 90vw); padding: 12px; border: 1px solid var(--os-border); border-radius: 12px;
  background: var(--gn-card); box-shadow: 0 12px 32px rgba(15, 23, 42, 0.14);
  display: flex; flex-direction: column; gap: 10px;
}
.gh-fpop__sec { display: flex; flex-direction: column; gap: 5px; }
.gh-fpop__label { font-size: 11.5px; font-weight: 600; color: var(--os-text-3); }
.gh-fpop__pills { display: flex; flex-wrap: wrap; gap: 5px; }
.gh-fpop__pill {
  height: 26px; padding: 0 9px; border: 1px solid var(--os-border-soft); border-radius: 7px;
  background: var(--os-bg-subtle); color: var(--os-text-2); font-size: 12px; cursor: pointer;
}
.gh-fpop__pill.is-active {
  border-color: var(--os-primary); background: var(--gn-accent-soft);
  color: var(--os-primary); font-weight: 500;
}
.gh-fpop__foot { padding-top: 8px; border-top: 1px solid var(--os-border-soft); }
.gh-fpop__check {
  display: inline-flex; align-items: center; gap: 6px;
  font-size: 12px; color: var(--os-text-2); cursor: pointer;
}
.gh-notice, .gh-error, .gh-empty, .gh-row__drop { margin: 0; }
.gh-notice { font-size: 12px; color: var(--os-text-3); }
.gh-warnings { margin: 0; padding-left: 18px; color: var(--os-warn); font-size: 12px; }
.gh-error { color: var(--os-danger); font-size: 12.5px; }
.gh-empty { padding: 24px 0; text-align: center; color: var(--os-text-4); font-size: 13px; }
.gh-skeletons { display: flex; flex-direction: column; gap: 10px; list-style: none; margin: 4px 0; padding: 0; }
.gh-skeleton {
  height: 56px; border-radius: 8px;
  background: linear-gradient(90deg, var(--os-bg-subtle) 25%, rgba(148, 163, 184, 0.12) 50%, var(--os-bg-subtle) 75%);
  background-size: 200% 100%; animation: gh-shimmer 1.4s infinite;
}
.gh-list {
  display: flex; flex-direction: column; list-style: none; margin: 0; padding: 0;
  background: var(--gn-card); border-radius: 10px; border: 1px solid var(--os-border-soft);
}
.gh-row {
  display: flex; align-items: center; justify-content: space-between; gap: 14px;
  padding: 11px 14px; border-bottom: 1px solid var(--os-border-soft);
}
.gh-row:last-child { border-bottom: none; }
.gh-row:hover { background: color-mix(in srgb, var(--os-bg-subtle) 55%, transparent); }
.gh-row__main { display: flex; flex-direction: column; gap: 4px; flex: 1; min-width: 0; }
.gh-row__top { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
.gh-badge {
  flex: none; padding: 1px 7px; border-radius: 999px; font-size: 11px; font-weight: 500;
  background: var(--os-bg-subtle); color: var(--os-text-3);
}
.gh-badge.is-ai { background: var(--gn-accent-soft); color: var(--os-primary); }
.gh-badge.is-tech { background: var(--dsw-static-green-100); color: var(--os-success); }
.gh-badge.is-politics { background: var(--dsw-static-amber-100); color: var(--os-warn); }
.gh-row__headline {
  color: var(--os-text); font-size: 14px; font-weight: 600; line-height: 1.45;
  text-decoration: none; word-break: break-word;
}
.gh-row__headline:hover { color: var(--os-primary); text-decoration: underline; }
.gh-row__meta {
  display: flex; flex-wrap: wrap; align-items: center; gap: 6px;
  font-size: 11.5px; color: var(--os-text-3); min-width: 0;
}
.gh-row__orig {
  max-width: 340px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  color: var(--os-text-4);
}
.gh-row__src { color: var(--os-text-2); font-weight: 500; }
.gh-row__multi { padding: 0 5px; border-radius: 4px; background: var(--os-bg-subtle); }
.gh-tag { padding: 0 5px; border-radius: 4px; background: var(--os-bg-subtle); color: var(--os-text-3); font-size: 11px; }
.gh-row__metric { color: var(--os-text-4); }
.gh-row__undated { color: var(--os-text-4); }
.gh-row__drop { color: var(--os-warn); font-size: 11.5px; }
.gh-row__aside { display: flex; align-items: center; gap: 8px; flex: none; }
.gh-score {
  font-size: 12px; font-weight: 600; color: var(--os-text-2);
  padding: 2px 7px; border-radius: 6px; background: var(--os-bg-subtle);
}
.gh-verify {
  height: 26px; padding: 0 10px; border: 1px solid var(--os-border); border-radius: 6px;
  background: transparent; color: var(--os-text-2); font-size: 12px; cursor: pointer;
}
.gh-verify:hover:not(:disabled) { border-color: var(--os-primary); color: var(--os-primary); }
.gh-verify.is-saved {
  border-color: transparent; background: var(--dsw-static-amber-100); color: var(--os-warn);
}
.gh-verify.is-active {
  border-color: var(--os-primary); color: var(--os-primary); font-weight: 500;
}
.gh-verify:disabled { opacity: 0.5; cursor: not-allowed; }
.gh-track-btn {
  height: 19px; padding: 0 6px; border: 1px solid var(--os-border); border-radius: 999px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 10.5px; cursor: pointer;
}
.gh-track-btn:hover:not(:disabled) { border-color: var(--os-primary); color: var(--os-primary); }
.gh-track-btn.is-tracked { border-color: transparent; background: var(--dsw-static-green-100); color: var(--os-success); }
.gh-track-toast {
  position: fixed; left: 50%; bottom: 40px; z-index: 90; transform: translateX(-50%);
  margin: 0; padding: 7px 12px; border-radius: 999px; background: rgba(0, 0, 0, 0.72);
  color: #fff; font-size: 12.5px; pointer-events: none;
}
@keyframes gh-shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
@media (max-width: 640px) { .gh-row { flex-direction: column; align-items: flex-start; } }
</style>
