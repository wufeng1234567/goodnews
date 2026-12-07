<script setup lang="ts">
import { onMounted } from 'vue'
import type { KeywordSearchItem, KeywordSearchItemReputation } from '@/api/search'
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

function cautionTitle(rep: KeywordSearchItemReputation): string {
  const reason = rep.reason?.trim()
  if (reason && rep.contradictsCount > 0) return `历史反驳 ${rep.contradictsCount} 次：${reason}`
  if (reason) return reason
  if (rep.contradictsCount > 0) return `历史溯源存在 ${rep.contradictsCount} 次反驳或风险记录`
  return '该信源存在历史风险预警记录'
}

function trustedTitle(rep: KeywordSearchItemReputation): string {
  const reason = rep.reason?.trim()
  if (rep.supportsCount > 0) {
    return reason ? `历史佐证 ${rep.supportsCount} 次：${reason}` : `历史溯源获 ${rep.supportsCount} 次实证支持`
  }
  return reason || '历史溯源记录整体可信'
}

function visibleQualityHints(item: KeywordSearchItem): string[] {
  const raw = item.qualityHints
  if (!raw || raw.length === 0) return []
  const tier = item.reputation?.tier
  const out: string[] = []
  for (const hint of raw) {
    const clean = hint.trim()
    if (!clean || out.includes(clean)) continue
    if (tier === 'caution' && /翻车预警|风险预警/.test(clean)) continue
    if (tier === 'trusted' && /历史可信/.test(clean)) continue
    out.push(clean)
    if (out.length >= 2) break
  }
  return out
}

function qualityHintClass(hint: string): string {
  if (/降权|农场|预警|风险/.test(hint)) return 'is-warn'
  if (/官方|活跃|可信/.test(hint)) return 'is-good'
  return ''
}

function qualityHintTitle(hint: string): string {
  if (hint.includes('官方')) return '官方文档或一线维护方信源'
  if (hint.includes('活跃')) return '近期保持维护更新的活跃项目'
  if (hint.includes('口碑')) return '来自开发者社区高频推荐讨论'
  if (hint.includes('降权') || hint.includes('农场')) return '疑似内容农场或低质搬运，已降权排序'
  return hint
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
          <span
            v-if="item.reputation?.tier === 'caution'"
            class="ks-sig ks-sig--caution"
            :title="cautionTitle(item.reputation)"
          >
            风险预警
          </span>
          <span
            v-else-if="item.reputation?.tier === 'trusted'"
            class="ks-sig ks-sig--trusted"
            :title="trustedTitle(item.reputation)"
          >
            历史可信
          </span>
          <span
            v-for="hint in visibleQualityHints(item)"
            :key="hint"
            class="ks-sig ks-sig--hint"
            :class="qualityHintClass(hint)"
            :title="qualityHintTitle(hint)"
          >
            {{ hint }}
          </span>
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
.ks-sig {
  display: inline-flex; align-items: center; flex: none; white-space: nowrap;
  max-width: 112px; overflow: hidden; text-overflow: ellipsis;
  padding: 1px 6px; border-radius: 4px; font-size: 10.5px; line-height: 1.4;
}
.ks-sig--caution {
  background: var(--dsw-static-red-50); color: var(--os-danger); font-weight: 600;
}
.ks-sig--trusted {
  background: var(--dsw-static-green-100); color: var(--os-success); font-weight: 600;
}
.ks-sig--hint {
  background: var(--os-bg-subtle); color: var(--os-text-2);
}
.ks-sig--hint.is-good {
  background: var(--dsw-static-green-100); color: var(--os-success);
}
.ks-sig--hint.is-warn {
  background: var(--dsw-static-amber-100); color: var(--os-warn);
}
</style>
