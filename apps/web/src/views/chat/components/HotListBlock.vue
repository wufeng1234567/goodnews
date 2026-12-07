<script setup lang="ts">
import { computed } from 'vue'
import CollapsibleCard from '@/components/CollapsibleCard.vue'
import { type HotCategory, type HotMetrics } from '@/api/global-hot'
import { useItemInspector } from '@/composables/useItemInspector'
import type { UiBlock } from '@/types/agent'

type HotItemLike = {
  title?: unknown
  zhBrief?: unknown
  summary?: unknown
  url?: unknown
  source?: unknown
  sourceName?: unknown
  author?: unknown
  publishedAt?: unknown
  category?: unknown
  score?: unknown
  matchedTags?: unknown
  metrics?: HotMetrics
  alsoReportedBy?: unknown
}

const props = defineProps<{
  block: UiBlock
}>()

const emit = defineEmits<{
  (event: 'action', actionId: string, block: UiBlock): void
}>()

const { openInspect, isInspectingUrl } = useItemInspector()

const CATEGORY_LABEL: Record<HotCategory, string> = {
  ai: 'AI 大模型',
  tech: '综合科技',
  politics: '国际时政',
  other: '综合'
}

const items = computed(() => (props.block.payload.items as HotItemLike[] | undefined) ?? [])
const warnings = computed(() => (props.block.payload.warnings as string[] | undefined) ?? [])
const isGlobal = computed(() => props.block.payload.scope === 'global')
const hotMissing = computed(() => warnings.value.includes('keyword_not_in_hot_board'))
const hotPartial = computed(
  () =>
    warnings.value.includes('hot_source_partial') ||
    warnings.value.includes('global_source_partial')
)

const cardTitle = computed(() => {
  const keyword = String(props.block.payload.keyword ?? '').trim()
  if (!isGlobal.value) return `热搜 · ${keyword}`
  const cat = String(props.block.payload.category ?? 'all') as 'all' | HotCategory
  const catLabel = cat === 'all' ? '全网' : (CATEGORY_LABEL[cat] ?? cat)
  return keyword ? `外网热点 · ${catLabel} · ${keyword}` : `外网热点 · ${catLabel}`
})

function metricText(metrics?: HotMetrics): string {
  if (!metrics) return ''
  const parts: string[] = []
  if (typeof metrics.likes === 'number' && metrics.likes > 0) parts.push(`${metrics.likes} 赞`)
  if (typeof metrics.retweets === 'number' && metrics.retweets > 0) parts.push(`${metrics.retweets} 转`)
  if (typeof metrics.points === 'number' && metrics.points > 0) parts.push(`${metrics.points} 分`)
  if (typeof metrics.upvotes === 'number' && metrics.upvotes > 0) parts.push(`${metrics.upvotes} 赞`)
  return parts.join(' · ')
}

function asTags(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.map(String).slice(0, 4) : []
}

function catLabel(raw: unknown): string | null {
  const key = typeof raw === 'string' ? (raw as HotCategory) : null
  return key ? (CATEGORY_LABEL[key] ?? null) : null
}

function inspectItem(item: HotItemLike) {
  const title = String(item.title ?? '').trim()
  const url = String(item.url ?? '').trim()
  if (!title || !url) return

  void openInspect({
    title,
    zhBrief: typeof item.zhBrief === 'string' ? item.zhBrief : null,
    summary: typeof item.summary === 'string' ? item.summary : null,
    sourceName: String(item.sourceName ?? item.source ?? ''),
    url
  })
}
</script>

<template>
  <CollapsibleCard :title="cardTitle">
    <template v-if="block.actions.length > 0" #actions>
      <button
        v-for="action in block.actions"
        :key="action.id"
        type="button"
        class="hot-block__btn"
        @click.stop="emit('action', action.id, block)"
      >
        {{ action.label }}
      </button>
    </template>

    <p v-if="hotMissing" class="hot-block__hint">
      当前热搜没有与「{{ block.payload.keyword }}」相关的内容。
    </p>
    <p v-else-if="items.length === 0" class="hot-block__hint">暂无匹配的外网热点条目。</p>
    <template v-else>
      <ul class="hot-block__list">
        <li v-for="(item, index) in items" :key="index" class="hot-block__item">
          <div class="hot-block__body">
            <p v-if="typeof item.zhBrief === 'string' && item.zhBrief" class="hot-block__brief">
              {{ item.zhBrief }}
            </p>
            <a :href="String(item.url ?? '#')" target="_blank" rel="noreferrer" class="hot-block__link">
              {{ item.title }}
            </a>
            <p class="hot-block__meta">
              <span v-if="catLabel(item.category)" class="hot-block__cat">
                {{ catLabel(item.category) }}
              </span>
              <span>{{ item.sourceName ?? item.source ?? '未知来源' }}</span>
              <span v-if="Array.isArray(item.alsoReportedBy) && item.alsoReportedBy.length > 0">
                · +{{ item.alsoReportedBy.length }} 源
              </span>
              <span>· {{ item.publishedAt ?? '时间未知' }}</span>
              <span v-if="typeof item.score === 'number'">· {{ Math.round(item.score) }} 分</span>
              <span v-if="metricText(item.metrics)">· {{ metricText(item.metrics) }}</span>
            </p>
            <div v-if="asTags(item.matchedTags).length > 0" class="hot-block__tags">
              <span v-for="tag in asTags(item.matchedTags)" :key="tag" class="hot-block__tag">
                {{ tag }}
              </span>
            </div>
          </div>

          <button
            v-if="isGlobal && item.url"
            type="button"
            class="hot-block__btn"
            :class="{ 'is-active': isInspectingUrl(String(item.url)) }"
            @click="inspectItem(item)"
          >
            鉴定
          </button>
        </li>
      </ul>

      <p v-if="hotPartial" class="hot-block__hint">
        部分来源这次没有获取到，以下只展示已取到的榜单。
      </p>
    </template>
  </CollapsibleCard>
</template>

<style scoped>
.hot-block__list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.hot-block__item {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-3);
  border-bottom: 1px dashed var(--color-border);
  padding-bottom: var(--space-2);
}

.hot-block__item:last-child {
  border-bottom: none;
}

.hot-block__body {
  flex: 1;
  min-width: 0;
}

.hot-block__brief {
  margin: 0 0 3px;
  font-weight: 600;
  color: var(--color-text);
  line-height: 1.5;
}

.hot-block__link {
  font-weight: 500;
  word-break: break-word;
}

.hot-block__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  margin: 4px 0 0;
  color: var(--color-text-tertiary);
  font-size: var(--font-xs);
}

.hot-block__cat {
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--color-primary-weak);
  color: var(--color-primary);
}

.hot-block__tags {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 5px;
}

.hot-block__tag {
  padding: 1px 6px;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  color: var(--color-text-tertiary);
  font-size: 11px;
}

.hot-block__btn {
  flex: none;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  padding: 5px 10px;
  font-size: var(--font-xs);
  color: var(--color-text-secondary);
}

.hot-block__btn:hover,
.hot-block__btn.is-active {
  border-color: var(--color-primary);
  color: var(--color-primary);
}

.hot-block__hint {
  margin: var(--space-2) 0 0;
  color: var(--color-text-tertiary);
  font-size: var(--font-xs);
}
</style>
