<script setup lang="ts">
import { ref, watch } from 'vue'
import {
  discoverSocialVideos,
  type CollectCandidateAdvisory,
  type DiscoverSocialVideosOrder,
  type DiscoverSocialVideosResult,
  type SocialVideoCandidate
} from '@/api/social-collect'
import { useDelayedLoading } from '@/composables/useDelayedLoading'

const props = defineProps<{
  initialQuery?: string
}>()

const emit = defineEmits<{
  (event: 'pick', candidate: SocialVideoCandidate): void
  (event: 'close'): void
}>()

const ORDER_OPTIONS: Array<{ value: DiscoverSocialVideosOrder; label: string }> = [
  { value: 'smart', label: '智能甄别' },
  { value: 'comments', label: '评论最多' },
  { value: 'click', label: '播放最多' },
  { value: 'pubdate', label: '最新发布' }
]

const query = ref('')
const order = ref<DiscoverSocialVideosOrder>('smart')
const loading = ref(false)
const searched = ref(false)
const error = ref<string | null>(null)
const result = ref<DiscoverSocialVideosResult | null>(null)
const showSkeleton = useDelayedLoading(loading, 180)

watch(
  () => props.initialQuery,
  (next) => {
    const clean = next?.trim()
    if (clean && !query.value.trim()) query.value = clean
  },
  { immediate: true }
)

async function runDiscover() {
  const target = query.value.trim()
  if (!target || loading.value) return
  loading.value = true
  error.value = null
  try {
    const res = await discoverSocialVideos({ query: target, order: order.value, limit: 12 })
    searched.value = true
    if (!res.ok) {
      error.value = res.error ?? '检索候选视频失败'
      result.value = res
      return
    }
    result.value = res
  } catch (cause) {
    searched.value = true
    error.value = cause instanceof Error ? cause.message : '检索候选视频失败'
  } finally {
    loading.value = false
  }
}

function selectOrder(next: DiscoverSocialVideosOrder) {
  if (order.value === next || loading.value) return
  order.value = next
  if (searched.value && query.value.trim()) void runDiscover()
}

function tierBadgeClass(tier: CollectCandidateAdvisory['tier']): string {
  if (tier === 'recommended') return 'is-rec'
  if (tier === 'worth_trying') return 'is-try'
  return 'is-low'
}

function tierBadgeLabel(advisory: CollectCandidateAdvisory): string {
  if (advisory.tier === 'recommended') return `推荐抓 ${advisory.score}分`
  if (advisory.tier === 'worth_trying') return '可抓'
  return '评论过少'
}

function formatCount(n: number): string {
  if (n >= 10000) return `${(n / 10000).toFixed(1).replace(/\.0$/, '')}万`
  return String(n)
}

function formatPct(n: number): string {
  return `${Number(n.toFixed(2))}%`
}
</script>

<template>
  <section class="scf" aria-label="B站热评目标发现">
    <form class="scf-head" @submit.prevent="runDiscover">
      <input
        v-model="query"
        class="scf-input"
        placeholder="搜关键词找高价值评测视频（如：洗衣液 测评 / 蓝月亮 横评）…"
        aria-label="发现视频关键词"
      />
      <div class="scf-sorts" role="group" aria-label="排序方式">
        <button
          v-for="opt in ORDER_OPTIONS"
          :key="opt.value"
          type="button"
          class="scf-sort"
          :class="{ 'is-active': order === opt.value }"
          :disabled="loading"
          @click="selectOrder(opt.value)"
        >
          {{ opt.label }}
        </button>
      </div>
      <button type="submit" class="scf-btn scf-btn--primary" :disabled="!query.trim() || loading">
        {{ loading ? '检索中…' : '找目标' }}
      </button>
      <button
        type="button"
        class="scf-close"
        title="收起目标发现"
        aria-label="收起目标发现"
        @click="emit('close')"
      >
        ×
      </button>
    </form>

    <p v-if="error" class="scf-err">{{ error }}</p>

    <div v-if="showSkeleton" class="scf-skeletons" aria-hidden="true">
      <div v-for="n in 3" :key="n" class="scf-sk-row">
        <span class="scf-sk-bar scf-sk-bar--wide" />
        <span class="scf-sk-bar scf-sk-bar--mid" />
      </div>
    </div>

    <template v-else-if="result && result.items.length > 0">
      <div class="scf-summary">
        <span>匹配 {{ result.totalMatched }} 条 · 推荐 {{ result.recommendedCount }} 条</span>
        <span v-if="result.warnings.length" class="scf-warn">{{ result.warnings[0] }}</span>
      </div>
      <ul class="scf-list">
        <li v-for="item in result.items" :key="item.contentId" class="scf-item">
          <div class="scf-item__main">
            <div class="scf-item__top">
              <span class="scf-tier" :class="tierBadgeClass(item.advisory.tier)">
                {{ tierBadgeLabel(item.advisory) }}
              </span>
              <span class="scf-kind">{{ item.advisory.contentKindLabel }}</span>
              <span v-if="item.advisory.commercialSuspect" class="scf-suspect">疑商单</span>
              <a :href="item.url" target="_blank" rel="noreferrer" class="scf-title" :title="item.title">
                {{ item.title }}
              </a>
            </div>
            <div class="scf-item__meta">
              <span v-if="item.author" class="scf-author">{{ item.author }}</span>
              <span>{{ formatCount(item.playCount) }}播</span>
              <span>{{ formatCount(item.commentCount) }}评</span>
              <span>{{ formatCount(item.favoriteCount) }}藏</span>
              <span>议论 {{ formatPct(item.discussionRatePct) }}</span>
            </div>
            <p class="scf-reason" :title="item.advisory.reason">{{ item.advisory.reason }}</p>
          </div>
          <div class="scf-item__act">
            <button type="button" class="scf-btn scf-btn--pick" @click="emit('pick', item)">
              按推荐采热评
            </button>
            <span class="scf-budget">≤{{ item.advisory.suggestedBudget.estimatedRequests }}次请求</span>
          </div>
        </li>
      </ul>
    </template>

    <p v-else-if="searched && !loading && !error" class="scf-empty">
      未找到匹配视频，建议更换更简洁的产品或品类关键词。
    </p>
  </section>
</template>

<style scoped>
.scf {
  display: flex; flex-direction: column; gap: 8px; padding: 10px 12px;
  border: 1px solid var(--os-border-soft); border-radius: 10px; background: var(--gn-card);
}
.scf-head { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.scf-input {
  flex: 1 1 220px; min-width: 180px; height: 32px; padding: 0 10px;
  border: 1px solid var(--os-border); border-radius: 8px;
  background: var(--os-bg); color: var(--os-text); font-size: 12.5px; outline: none;
}
.scf-input:focus { border-color: var(--os-primary); }
.scf-sorts { display: inline-flex; padding: 2px; border-radius: 8px; background: var(--os-bg-subtle); gap: 2px; }
.scf-sort {
  height: 26px; padding: 0 8px; border: none; border-radius: 6px;
  background: transparent; color: var(--os-text-3); font-size: 11.5px; cursor: pointer; white-space: nowrap;
}
.scf-sort.is-active { background: var(--gn-card); color: var(--os-text); font-weight: 500; box-shadow: var(--os-shadow-1); }
.scf-sort:disabled { opacity: 0.5; cursor: not-allowed; }
.scf-btn {
  height: 32px; padding: 0 12px; border: 1px solid var(--os-border); border-radius: 8px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 12px; cursor: pointer; white-space: nowrap;
}
.scf-btn--primary { border-color: transparent; background: var(--os-primary); color: #fff; font-weight: 500; }
.scf-btn--primary:hover:not(:disabled) { background: var(--os-primary-hover); }
.scf-btn--pick {
  height: 28px; padding: 0 10px; border-color: var(--os-primary); color: var(--os-primary); font-weight: 500;
}
.scf-btn--pick:hover { background: var(--gn-accent-soft); }
.scf-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.scf-close {
  width: 28px; height: 28px; padding: 0; border: none; border-radius: 7px;
  background: transparent; color: var(--os-text-3); font-size: 16px; line-height: 1; cursor: pointer;
}
.scf-close:hover { background: var(--os-bg-subtle); color: var(--os-text); }
.scf-err { margin: 0; font-size: 12px; color: var(--os-danger); }
.scf-empty { margin: 6px 0; text-align: center; font-size: 12px; color: var(--os-text-4); }
.scf-summary {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  font-size: 11.5px; color: var(--os-text-3);
}
.scf-warn { color: var(--os-warn); }
.scf-skeletons { display: flex; flex-direction: column; gap: 6px; padding: 4px 0; }
.scf-sk-row { display: flex; flex-direction: column; gap: 5px; padding: 8px 4px; border-bottom: 1px solid var(--os-border-soft); }
.scf-sk-row:last-child { border-bottom: none; }
.scf-sk-bar {
  height: 11px; border-radius: 6px;
  background: linear-gradient(90deg, var(--os-bg-subtle) 25%, rgba(148, 163, 184, 0.16) 50%, var(--os-bg-subtle) 75%);
  background-size: 200% 100%; animation: scf-shimmer 1.3s infinite linear;
}
.scf-sk-bar--wide { width: 76%; }
.scf-sk-bar--mid { width: 45%; height: 9px; }
.scf-list {
  list-style: none; margin: 0; padding: 0; max-height: 320px; overflow-y: auto;
  border-top: 1px solid var(--os-border-soft);
  scrollbar-width: thin; scrollbar-color: transparent transparent;
}
.scf-list:hover { scrollbar-color: rgba(28, 25, 21, 0.16) transparent; }
.scf-list::-webkit-scrollbar { width: 4px; }
.scf-list::-webkit-scrollbar-track { background: transparent; }
.scf-list::-webkit-scrollbar-thumb { background: transparent; border-radius: 999px; }
.scf-list:hover::-webkit-scrollbar-thumb { background: rgba(28, 25, 21, 0.16); }
.scf-item {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 8px 4px; border-bottom: 1px solid var(--os-border-soft);
}
.scf-item:last-child { border-bottom: none; }
.scf-item__main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.scf-item__top { display: flex; align-items: center; gap: 5px; min-width: 0; }
.scf-tier, .scf-kind, .scf-suspect {
  flex: none; padding: 1px 6px; border-radius: 4px; font-size: 10.5px; line-height: 1.4; white-space: nowrap;
}
.scf-tier.is-rec { background: var(--dsw-static-green-100); color: var(--os-success); font-weight: 600; }
.scf-tier.is-try { background: var(--dsw-static-amber-100); color: var(--os-warn); font-weight: 500; }
.scf-tier.is-low { background: var(--os-bg-subtle); color: var(--os-text-4); }
.scf-kind { background: var(--os-bg-subtle); color: var(--os-text-2); }
.scf-suspect { background: var(--dsw-static-amber-100); color: var(--os-warn); }
.scf-title {
  min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-size: 12.5px; font-weight: 500; color: var(--os-text); text-decoration: none;
}
.scf-title:hover { color: var(--os-primary); text-decoration: underline; }
.scf-item__meta { display: flex; flex-wrap: wrap; gap: 8px; font-size: 11px; color: var(--os-text-3); }
.scf-author { font-weight: 500; color: var(--os-text-2); }
.scf-reason {
  margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-size: 11px; color: var(--os-text-3);
}
.scf-item__act { flex: none; display: flex; flex-direction: column; align-items: flex-end; gap: 2px; }
.scf-budget { font-size: 10.5px; color: var(--os-text-4); }
@keyframes scf-shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
</style>
