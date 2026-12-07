<script setup lang="ts">
import { computed, onActivated, onMounted, ref } from 'vue'
import {
  deleteInspection,
  INSPECT_VERDICT_LABELS,
  listInspections,
  type InspectVerdict,
  type ItemInspectionView
} from '@/api/inspect'
import EmptyState from '@/components/EmptyState.vue'
import { useDelayedLoading } from '@/composables/useDelayedLoading'
import { useItemInspector } from '@/composables/useItemInspector'

const VERDICT_FILTERS: Array<{ value: 'all' | InspectVerdict; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'real_perk', label: INSPECT_VERDICT_LABELS.real_perk },
  { value: 'useful_tool', label: INSPECT_VERDICT_LABELS.useful_tool },
  { value: 'hype_pr', label: INSPECT_VERDICT_LABELS.hype_pr },
  { value: 'reseller_ad', label: INSPECT_VERDICT_LABELS.reseller_ad },
  { value: 'expired', label: INSPECT_VERDICT_LABELS.expired },
  { value: 'unverified', label: INSPECT_VERDICT_LABELS.unverified }
]

const VERDICT_CLASS: Record<InspectVerdict, string> = {
  real_perk: 'is-perk',
  useful_tool: 'is-tool',
  hype_pr: 'is-hype',
  reseller_ad: 'is-ad',
  expired: 'is-expired',
  unverified: 'is-unverified'
}

const { openSavedInspection, isInspectingUrl } = useItemInspector()
const items = ref<ItemInspectionView[]>([])
const loading = ref(false)
const hasLoaded = ref(false)
const showSkeleton = useDelayedLoading(loading, 180)
const error = ref<string | null>(null)
const keyword = ref('')
const activeVerdict = ref<'all' | InspectVerdict>('all')

const filtered = computed(() => {
  const q = keyword.value.trim().toLowerCase()
  const terms = q ? q.split(/\s+/).filter(Boolean) : []
  return items.value.filter((item) => {
    if (activeVerdict.value !== 'all' && item.verdict !== activeVerdict.value) return false
    if (terms.length === 0) return true
    const hay = `${item.title} ${item.verdictReason} ${item.summary} ${item.quotaAndPrice} ${item.sourceName}`.toLowerCase()
    return terms.every((t) => hay.includes(t))
  })
})

function formatTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getMonth() + 1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

async function removeItem(item: ItemInspectionView) {
  try {
    await deleteInspection(item.id)
    items.value = items.value.filter((row) => row.id !== item.id)
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '删除鉴定记录失败'
  }
}

async function load(silent = false) {
  if (!silent) loading.value = true
  error.value = null
  try {
    items.value = (await listInspections(80)).items
    hasLoaded.value = true
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '加载鉴定记录失败'
  } finally {
    if (!silent) loading.value = false
  }
}

onMounted(() => {
  void load(false)
})

onActivated(() => {
  if (hasLoaded.value) void load(true)
})
</script>

<template>
  <div class="ih">
    <div class="ih__bar">
      <div class="ih__filters" role="tablist" aria-label="定性筛选">
        <button
          v-for="opt in VERDICT_FILTERS"
          :key="opt.value"
          type="button"
          class="ih__pill"
          :class="{ 'is-active': activeVerdict === opt.value }"
          @click="activeVerdict = opt.value"
        >
          {{ opt.label }}
        </button>
      </div>
      <input v-model="keyword" class="ih__search" placeholder="筛选鉴定标题、定性或额度…" />
    </div>

    <p v-if="error" class="ih__err">{{ error }}</p>

    <ul v-if="showSkeleton && !hasLoaded" class="ih__sks" aria-hidden="true">
      <li v-for="n in 4" :key="n" class="ih__sk" />
    </ul>

    <EmptyState
      v-else-if="hasLoaded && filtered.length === 0"
      title="还没有 AI 鉴定记录"
      description="在信息采集页任意条目点击「鉴定」，原文条款、实操步骤与社区避坑会自动沉淀到这里。"
    />

    <ul v-else-if="filtered.length > 0" class="ih__list">
      <li
        v-for="item in filtered"
        :key="item.id"
        class="ih__row"
        :class="{ 'is-active': isInspectingUrl(item.url) }"
        @click="openSavedInspection(item)"
      >
        <div class="ih__main">
          <div class="ih__top">
            <span class="ih__verdict" :class="VERDICT_CLASS[item.verdict]">
              {{ INSPECT_VERDICT_LABELS[item.verdict] }}
            </span>
            <strong class="ih__title">{{ item.title }}</strong>
          </div>
          <p class="ih__reason">{{ item.verdictReason }}</p>
          <div class="ih__meta">
            <span v-if="item.quotaAndPrice">{{ item.quotaAndPrice }}</span>
            <span v-if="item.sourceName">{{ item.sourceName }}</span>
            <span>口碑 {{ item.communityNotes.length }} 条</span>
            <span>{{ formatTime(item.updatedAt) }}</span>
          </div>
        </div>

        <div class="ih__actions" @click.stop>
          <button type="button" class="ih__btn" @click="openSavedInspection(item)">查看详情</button>
          <button type="button" class="ih__btn ih__btn--danger" @click="void removeItem(item)">移除</button>
        </div>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.ih { display: flex; flex-direction: column; gap: 12px; }
.ih__bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.ih__filters { display: flex; flex-wrap: wrap; gap: 4px; }
.ih__pill {
  height: 27px; padding: 0 10px; border: none; border-radius: 999px;
  background: transparent; color: var(--os-text-3); font-size: 12px; cursor: pointer;
}
.ih__pill:hover { background: var(--os-bg-subtle); color: var(--os-text); }
.ih__pill.is-active { background: var(--os-text); color: var(--gn-card); font-weight: 500; }
.ih__search {
  width: min(260px, 100%); height: 30px; padding: 0 10px;
  border: 1px solid var(--os-border); border-radius: 8px;
  background: var(--gn-card); color: var(--os-text); font-size: 12.5px; outline: none;
}
.ih__search:focus { border-color: var(--os-primary); }
.ih__err { margin: 0; color: var(--os-danger); font-size: 12.5px; }
.ih__sks { display: flex; flex-direction: column; gap: 8px; list-style: none; margin: 0; padding: 0; }
.ih__sk {
  height: 68px; border-radius: 9px;
  background: linear-gradient(90deg, var(--os-bg-subtle) 25%, rgba(148, 163, 184, 0.14) 50%, var(--os-bg-subtle) 75%);
  background-size: 200% 100%; animation: ih-shimmer 1.3s infinite;
}
.ih__list {
  display: flex; flex-direction: column; list-style: none; margin: 0; padding: 0;
  border: 1px solid var(--os-border-soft); border-radius: 10px; background: var(--gn-card);
}
.ih__row {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 12px 14px; border-bottom: 1px solid var(--os-border-soft); cursor: pointer;
}
.ih__row:last-child { border-bottom: none; }
.ih__row:hover,
.ih__row.is-active { background: color-mix(in srgb, var(--os-bg-subtle) 65%, transparent); }
.ih__main { display: flex; flex-direction: column; gap: 4px; flex: 1; min-width: 0; }
.ih__top { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
.ih__verdict {
  flex: none; padding: 1px 8px; border-radius: 999px; font-size: 11px; font-weight: 600;
  background: var(--os-bg-subtle); color: var(--os-text-2);
}
.ih__verdict.is-perk { background: #e4f3e8; color: #246432; }
.ih__verdict.is-tool { background: #e3effd; color: #1d579d; }
.ih__verdict.is-hype { background: #f8ecd7; color: #9a5b14; }
.ih__verdict.is-ad { background: #fde6e6; color: #b42318; }
.ih__verdict.is-expired { background: var(--os-bg-subtle); color: var(--os-text-4); }
.ih__title {
  font-size: 13.5px; color: var(--os-text); line-height: 1.45;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.ih__reason { margin: 0; font-size: 12px; color: var(--os-text-2); line-height: 1.45; }
.ih__meta { display: flex; flex-wrap: wrap; gap: 10px; font-size: 11.5px; color: var(--os-text-4); }
.ih__actions { display: flex; align-items: center; gap: 6px; flex: none; }
.ih__btn {
  height: 27px; padding: 0 10px; border: 1px solid var(--os-border); border-radius: 7px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 12px; cursor: pointer; white-space: nowrap;
}
.ih__btn:hover { border-color: var(--os-primary); color: var(--os-primary); }
.ih__btn--danger:hover { border-color: var(--os-danger); color: var(--os-danger); }
@keyframes ih-shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
@media (max-width: 640px) { .ih__row { flex-direction: column; align-items: flex-start; } }
</style>
