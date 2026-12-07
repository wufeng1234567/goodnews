<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { formatExactTime } from '@/api/intel'
import type { StoredDocument } from '@/api/resources'
import { useBookmarks } from '@/composables/useBookmarks'
import { useDelayedLoading } from '@/composables/useDelayedLoading'
import { useItemInspector } from '@/composables/useItemInspector'
import { useSourceReader } from '@/composables/useSourceReader'
import { useSources } from '../composables/useSources'
import DomesticSourcePopover from './DomesticSourcePopover.vue'

const {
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
  toggle,
  collectOne,
  collectAll
} = useSources()

const { ensureLoaded: ensureBookmarksLoaded, isBookmarked, toggleBookmark } = useBookmarks()
const showSkeleton = useDelayedLoading(loading, 180)
const { openInspect, isInspectingUrl } = useItemInspector()
const { openReader, isReadingUrl } = useSourceReader()

const platformOptions = computed(() => {
  const map = new Map<string, string>()
  for (const source of sources.value) map.set(source.platform, source.name)
  return [...map.entries()].map(([value, label]) => ({ value, label }))
})

function formatTime(value: string | null): string {
  return formatExactTime(value)
}

function inspectDoc(doc: StoredDocument) {
  void openInspect({
    url: doc.url,
    title: doc.title,
    summary: doc.content.slice(0, 600),
    sourceName: doc.platform
  })
}

function toggleSave(doc: StoredDocument) {
  void toggleBookmark({
    url: doc.url,
    title: doc.title,
    summary: doc.content.slice(0, 400),
    sourceName: doc.platform,
    sourceType: 'domestic'
  })
}

function exportCsv() {
  const header = ['标题', '来源', '发布时间', '去重状态', '链接']
  const rows = documents.value.map((doc) => [
    doc.title,
    doc.platform,
    doc.publishedAt ?? '',
    doc.status === 'new' ? '新增' : '重复',
    doc.url
  ])
  const csv = [header, ...rows]
    .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
    .join('\n')
  const blob = new Blob([`\ufeff${csv}`], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `goodnews-domestic-${Date.now()}.csv`
  link.click()
  URL.revokeObjectURL(url)
}

onMounted(() => {
  void ensureBookmarksLoaded()
  void load()
})
</script>

<template>
  <section class="df">
    <header class="df-bar">
      <div class="df-bar__group">
        <slot name="region-switch" />
        <span class="df-count">共 {{ documents.length }} 条</span>
      </div>

      <div class="df-bar__group">
        <DomesticSourcePopover
          :sources="sources"
          :enabled-count="enabledCount"
          :collecting="collecting"
          @toggle-source="toggle"
          @collect-one="collectOne"
        />

        <button
          type="button"
          class="df-btn"
          :disabled="documents.length === 0"
          title="导出当前国内订阅内容为 CSV"
          @click="exportCsv"
        >
          导出
        </button>

        <button
          type="button"
          class="df-btn df-btn--primary"
          :disabled="enabledCount === 0 || collecting !== null"
          @click="collectAll"
        >
          {{ collecting === 'all' ? '采集中…' : '全部采集' }}
        </button>
      </div>
    </header>

    <div class="df-filters">
      <input v-model="keyword" class="df-input" placeholder="筛选关键词（空格分词）…" />
      <select v-model="platform" class="df-select" aria-label="平台筛选">
        <option value="">全部平台</option>
        <option v-for="item in platformOptions" :key="item.value" :value="item.value">
          {{ item.label }}
        </option>
      </select>
    </div>

    <p v-if="notice" class="df-notice">{{ notice }}</p>
    <p v-if="error" class="df-error">{{ error }}</p>

    <ul v-if="showSkeleton && documents.length === 0" class="df-skeletons" aria-hidden="true">
      <li v-for="n in 4" :key="n" class="df-skeleton" />
    </ul>

    <p v-else-if="!loading && documents.length === 0" class="df-empty">
      还没有采集到国内订阅文章，确认信源后点击右上角「全部采集」。
    </p>

    <ul v-else class="df-list">
      <li v-for="doc in documents" :key="doc.id" class="df-row">
        <div class="df-row__main">
          <div class="df-row__top">
            <span class="df-status" :class="`is-${doc.status}`">
              {{ doc.status === 'new' ? '新增' : '重复' }}
            </span>
            <a :href="doc.url" target="_blank" rel="noreferrer" class="df-row__headline">
              {{ doc.title }}
            </a>
          </div>

          <p v-if="doc.content" class="df-row__excerpt">{{ doc.content.slice(0, 140) }}</p>

          <div class="df-row__meta">
            <span class="df-row__src">{{ doc.platform }}</span>
            <span v-if="doc.author">{{ doc.author }}</span>
            <span>{{ formatTime(doc.publishedAt ?? doc.fetchedAt) }}</span>
          </div>
        </div>

        <div class="df-row__actions">
          <button
            type="button"
            class="df-verify"
            :class="{ 'is-saved': isBookmarked(doc.url) }"
            :title="isBookmarked(doc.url) ? '取消收藏' : '加入收藏夹'"
            @click="toggleSave(doc)"
          >
            {{ isBookmarked(doc.url) ? '已收藏' : '收藏' }}
          </button>
          <button
            type="button"
            class="df-verify"
            :class="{ 'is-active': isReadingUrl(doc.url) }"
            title="直读原文正文"
            @click="void openReader(doc.url, doc.title)"
          >
            深读
          </button>
          <button
            type="button"
            class="df-verify"
            :class="{ 'is-active': isInspectingUrl(doc.url) }"
            title="就地直读原文并排查社区避坑与实操步骤"
            @click="inspectDoc(doc)"
          >
            鉴定
          </button>
        </div>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.df { display: flex; flex-direction: column; gap: 10px; }
.df-bar {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
  gap: 8px; padding: 8px 0; border-bottom: 1px solid var(--os-border-soft);
}
.df-bar__group { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.df-count { font-size: 12px; color: var(--os-text-3); }
.df-btn {
  display: inline-flex; align-items: center; gap: 6px;
  height: 30px; padding: 0 12px; border: 1px solid var(--os-border); border-radius: 8px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 12.5px; cursor: pointer; white-space: nowrap;
}
.df-btn--primary { border-color: transparent; background: var(--os-primary); color: #fff; font-weight: 500; }
.df-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.df-filters { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.df-input {
  flex: 1 1 240px; max-width: 340px; height: 30px; padding: 0 10px;
  border: 1px solid var(--os-border); border-radius: 8px;
  background: var(--gn-card); color: var(--os-text); font-size: 12.5px; outline: none;
}
.df-input:focus { border-color: var(--os-primary); }
.df-select {
  height: 30px; padding: 0 9px; border: 1px solid var(--os-border); border-radius: 8px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 12.5px; outline: none;
}
.df-notice { margin: 0; font-size: 12px; color: var(--os-text-3); }
.df-error { margin: 0; font-size: 12.5px; color: var(--os-danger); }
.df-empty { margin: 22px 0; text-align: center; color: var(--os-text-4); font-size: 13px; }
.df-skeletons { display: flex; flex-direction: column; gap: 10px; list-style: none; margin: 4px 0; padding: 0; }
.df-skeleton {
  height: 58px; border-radius: 8px;
  background: linear-gradient(90deg, var(--os-bg-subtle) 25%, rgba(148, 163, 184, 0.12) 50%, var(--os-bg-subtle) 75%);
  background-size: 200% 100%; animation: df-shimmer 1.4s infinite;
}
.df-list {
  display: flex; flex-direction: column; list-style: none; margin: 0; padding: 0;
  background: var(--gn-card); border-radius: 10px; border: 1px solid var(--os-border-soft);
}
.df-row {
  display: flex; align-items: center; justify-content: space-between; gap: 14px;
  padding: 11px 14px; border-bottom: 1px solid var(--os-border-soft);
}
.df-row:last-child { border-bottom: none; }
.df-row:hover { background: color-mix(in srgb, var(--os-bg-subtle) 55%, transparent); }
.df-row__main { display: flex; flex-direction: column; gap: 4px; flex: 1; min-width: 0; }
.df-row__top { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
.df-status {
  flex: none; padding: 1px 7px; border-radius: 999px; font-size: 11px; font-weight: 500;
  background: var(--os-bg-subtle); color: var(--os-text-3);
}
.df-status.is-new { background: var(--dsw-static-green-100); color: var(--os-success); }
.df-row__headline {
  color: var(--os-text); font-size: 14px; font-weight: 600; line-height: 1.45;
  text-decoration: none; word-break: break-word;
}
.df-row__headline:hover { color: var(--os-primary); text-decoration: underline; }
.df-row__excerpt {
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
  margin: 0; font-size: 12px; color: var(--os-text-3); line-height: 1.5;
}
.df-row__meta { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 11.5px; color: var(--os-text-3); }
.df-row__src { color: var(--os-text-2); font-weight: 500; }
.df-row__actions { display: flex; align-items: center; gap: 6px; flex: none; }
.df-verify {
  flex: none; height: 26px; padding: 0 10px; border: 1px solid var(--os-border); border-radius: 6px;
  background: transparent; color: var(--os-text-2); font-size: 12px; cursor: pointer;
}
.df-verify:hover:not(:disabled) { border-color: var(--os-primary); color: var(--os-primary); }
.df-verify.is-saved {
  border-color: transparent; background: var(--dsw-static-amber-100); color: var(--os-warn);
}
.df-verify.is-active {
  border-color: var(--os-primary); color: var(--os-primary); font-weight: 500;
}
.df-verify:disabled { opacity: 0.5; cursor: not-allowed; }
@keyframes df-shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
@media (max-width: 640px) { .df-row { flex-direction: column; align-items: flex-start; } }
</style>
