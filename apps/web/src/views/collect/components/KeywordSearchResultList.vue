<script setup lang="ts">
import { onMounted } from 'vue'
import type { KeywordSearchItem } from '@/api/search'
import { useBookmarks } from '@/composables/useBookmarks'
import { useItemInspector } from '@/composables/useItemInspector'
import { useSourceReader } from '@/composables/useSourceReader'
import {
  formatSearchMetrics,
  formatSearchTime,
  SEARCH_CHANNEL_BADGE
} from '../composables/keyword-search-presets'

defineProps<{
  items: KeywordSearchItem[]
  trackingHandle: string | null
  normalizeAuthorHandle: (author: string | null) => string | null
  isTrackedAuthor: (author: string | null) => boolean
}>()

const emit = defineEmits<{
  (event: 'track-author', author: string | null): void
}>()

const { ensureLoaded, isBookmarked, toggleBookmark } = useBookmarks()
const { openInspect, isInspectingUrl } = useItemInspector()
const { openReader, isReadingUrl } = useSourceReader()

onMounted(() => {
  void ensureLoaded()
})

function inspectItem(item: KeywordSearchItem) {
  void openInspect({
    url: item.url,
    title: item.title,
    zhBrief: item.zhBrief,
    summary: item.summary,
    sourceName: item.sourceName
  })
}

function toggleSave(item: KeywordSearchItem) {
  void toggleBookmark({
    url: item.url,
    title: item.zhBrief || item.title,
    summary: item.summary,
    sourceName: item.sourceName,
    sourceType: 'search'
  })
}
</script>

<template>
  <ul class="ks-list">
    <li v-for="item in items" :key="item.id" class="ks-row" :class="{ 'is-ad': item.isAdOrReseller }">
      <div class="ks-row__main">
        <div class="ks-row__top">
          <span class="ks-badge" :class="`is-${item.channel}`">{{ SEARCH_CHANNEL_BADGE[item.channel] }}</span>
          <span v-if="item.isAdOrReseller" class="ks-ad-flag">疑似代过广告</span>
          <a :href="item.url" target="_blank" rel="noreferrer" class="ks-row__title">
            {{ item.zhBrief || item.title }}
          </a>
        </div>
        <div class="ks-row__meta">
          <span v-if="item.zhBrief" class="ks-row__orig" :title="item.title">{{ item.title }}</span>
          <span class="ks-row__src">{{ item.sourceName }}</span>
          <span v-if="item.author">{{ item.channel === 'x' ? `@${item.author.replace(/^@+/, '')}` : item.author }}</span>
          <button
            v-if="item.channel === 'x' && normalizeAuthorHandle(item.author)"
            type="button"
            class="ks-track-btn"
            :class="{ 'is-tracked': isTrackedAuthor(item.author) }"
            :disabled="trackingHandle === normalizeAuthorHandle(item.author)"
            @click="emit('track-author', item.author)"
          >
            {{ isTrackedAuthor(item.author) ? '已追踪' : '+ 追踪' }}
          </button>
          <span :class="{ 'ks-row__undated': !item.publishedAt }">{{ formatSearchTime(item.publishedAt) }}</span>
          <span v-if="formatSearchMetrics(item)">{{ formatSearchMetrics(item) }}</span>
        </div>
      </div>

      <div class="ks-row__actions">
        <button
          type="button"
          class="ks-verify"
          :class="{ 'is-saved': isBookmarked(item.url) }"
          :title="isBookmarked(item.url) ? '取消收藏' : '加入收藏夹'"
          @click="toggleSave(item)"
        >
          {{ isBookmarked(item.url) ? '已收藏' : '收藏' }}
        </button>
        <button
          type="button"
          class="ks-verify"
          :class="{ 'is-active': isReadingUrl(item.url) }"
          title="直读原文正文与评论回复"
          @click="void openReader(item.url, item.title)"
        >
          深读
        </button>
        <button
          type="button"
          class="ks-verify"
          :class="{ 'is-active': isInspectingUrl(item.url) }"
          title="就地直读原文并排查社区避坑与实操步骤"
          @click="inspectItem(item)"
        >
          鉴定
        </button>
      </div>
    </li>
  </ul>
</template>

<style scoped src="./keyword-search.css"></style>
<style scoped>
.ks-row__actions { display: flex; align-items: center; gap: 6px; flex: none; }
.ks-row__undated { color: var(--os-text-4); }
.ks-verify.is-saved {
  border-color: transparent; background: var(--dsw-static-amber-100); color: var(--os-warn);
}
.ks-verify.is-active {
  border-color: var(--os-primary); color: var(--os-primary); font-weight: 500;
}
</style>
