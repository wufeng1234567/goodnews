<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import type { XBloggerDigestPreset } from '@/api/x-bloggers'

const props = defineProps<{
  handleFilter: string
  visibleBloggers: string[]
  digestPreset: XBloggerDigestPreset
  includeRetweets: boolean
  includeReplies: boolean
  autoSummarize: boolean
  postCount: number
}>()

const emit = defineEmits<{
  (event: 'update:handleFilter', value: string): void
  (event: 'update:digestPreset', value: XBloggerDigestPreset): void
  (event: 'update:includeRetweets', value: boolean): void
  (event: 'update:includeReplies', value: boolean): void
  (event: 'update:autoSummarize', value: boolean): void
  (event: 'export-csv'): void
  (event: 'reset'): void
}>()

const DIGEST_PRESET_OPTIONS: Array<{ value: XBloggerDigestPreset; label: string }> = [
  { value: 'auto', label: '综合要点' },
  { value: 'deals', label: '只看羊毛福利' },
  { value: 'releases', label: '新模型与工具' },
  { value: 'pitfalls', label: '风控封号预警' }
]

const open = ref(false)
const rootRef = ref<HTMLElement | null>(null)

const extraCount = computed(() => {
  let count = 0
  if (props.handleFilter) count += 1
  if (props.digestPreset !== 'auto') count += 1
  if (props.includeRetweets) count += 1
  if (props.includeReplies) count += 1
  if (!props.autoSummarize) count += 1
  return count
})

function onDocPointerDown(ev: MouseEvent) {
  if (!open.value || !rootRef.value) return
  if (!rootRef.value.contains(ev.target as Node)) open.value = false
}

function onDocKeyDown(ev: KeyboardEvent) {
  if (ev.key === 'Escape' && open.value) open.value = false
}

onMounted(() => {
  window.addEventListener('pointerdown', onDocPointerDown)
  window.addEventListener('keydown', onDocKeyDown)
})

onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', onDocPointerDown)
  window.removeEventListener('keydown', onDocKeyDown)
})
</script>

<template>
  <div ref="rootRef" class="xbf-pop">
    <button
      type="button"
      class="xb-btn xbf-trigger"
      :class="{ 'is-active': open || extraCount > 0 }"
      title="按博主过滤、切换 AI 汇总视角与导出数据"
      @click="open = !open"
    >
      <span>筛选</span>
      <span v-if="extraCount > 0" class="xbf-badge">+{{ extraCount }}</span>
      <span class="xbf-caret" aria-hidden="true">▾</span>
    </button>

    <div v-if="open" class="xbf-panel" role="dialog" aria-label="博主筛选与汇总设置">
      <div class="xbf-sec">
        <span class="xbf-label">指定博主</span>
        <select
          class="xbf-select"
          :value="handleFilter"
          @change="emit('update:handleFilter', ($event.target as HTMLSelectElement).value)"
        >
          <option value="">全部博主</option>
          <option v-for="h in visibleBloggers" :key="h" :value="h">@{{ h }}</option>
        </select>
      </div>

      <div class="xbf-sec">
        <span class="xbf-label">AI 汇总视角</span>
        <div class="xbf-pills">
          <button
            v-for="opt in DIGEST_PRESET_OPTIONS"
            :key="opt.value"
            type="button"
            class="xbf-pill"
            :class="{ 'is-active': digestPreset === opt.value }"
            @click="emit('update:digestPreset', opt.value)"
          >
            {{ opt.label }}
          </button>
        </div>
      </div>

      <div class="xbf-sec">
        <span class="xbf-label">内容与自动化</span>
        <div class="xbf-checks">
          <label class="xbf-check">
            <input
              type="checkbox"
              :checked="includeRetweets"
              @change="emit('update:includeRetweets', ($event.target as HTMLInputElement).checked)"
            />
            <span>含转推</span>
          </label>
          <label class="xbf-check">
            <input
              type="checkbox"
              :checked="includeReplies"
              @change="emit('update:includeReplies', ($event.target as HTMLInputElement).checked)"
            />
            <span>含回复</span>
          </label>
          <label class="xbf-check">
            <input
              type="checkbox"
              :checked="autoSummarize"
              @change="emit('update:autoSummarize', ($event.target as HTMLInputElement).checked)"
            />
            <span>抓完自动汇总</span>
          </label>
        </div>
      </div>

      <div class="xbf-foot">
        <button
          type="button"
          class="xbf-export"
          :disabled="postCount === 0"
          @click="emit('export-csv'); open = false"
        >
          导出 CSV
        </button>
        <button type="button" class="xbf-reset" @click="emit('reset')">重置筛选</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.xbf-pop { position: relative; }
.xbf-trigger {
  display: inline-flex; align-items: center; gap: 5px;
  height: 30px; padding: 0 11px; border: 1px solid var(--os-border); border-radius: 8px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 12.5px; cursor: pointer; white-space: nowrap;
}
.xbf-trigger:hover { border-color: var(--os-primary); color: var(--os-text); }
.xbf-trigger.is-active { border-color: var(--os-primary); color: var(--os-primary); }
.xbf-badge {
  padding: 0 5px; border-radius: 999px; font-size: 11px; font-weight: 600;
  background: var(--gn-accent-soft); color: var(--os-primary);
}
.xbf-caret { font-size: 10px; opacity: 0.65; }
.xbf-panel {
  position: absolute; top: calc(100% + 6px); right: 0; z-index: 40;
  width: min(320px, 92vw); padding: 12px; border: 1px solid var(--os-border); border-radius: 12px;
  background: var(--gn-card); box-shadow: 0 12px 32px rgba(15, 23, 42, 0.14);
  display: flex; flex-direction: column; gap: 11px;
}
.xbf-sec { display: flex; flex-direction: column; gap: 6px; }
.xbf-label { font-size: 11.5px; font-weight: 600; color: var(--os-text-3); }
.xbf-select {
  height: 30px; padding: 0 9px; border: 1px solid var(--os-border); border-radius: 8px;
  background: var(--os-bg); color: var(--os-text); font-size: 12.5px; outline: none;
}
.xbf-pills { display: flex; flex-wrap: wrap; gap: 5px; }
.xbf-pill {
  height: 26px; padding: 0 9px; border: 1px solid var(--os-border-soft); border-radius: 7px;
  background: var(--os-bg-subtle); color: var(--os-text-2); font-size: 12px; cursor: pointer;
}
.xbf-pill.is-active {
  border-color: var(--os-primary); background: var(--gn-accent-soft);
  color: var(--os-primary); font-weight: 500;
}
.xbf-checks { display: flex; flex-wrap: wrap; gap: 8px 12px; }
.xbf-check {
  display: inline-flex; align-items: center; gap: 5px;
  font-size: 12px; color: var(--os-text-2); cursor: pointer;
}
.xbf-foot {
  display: flex; align-items: center; justify-content: space-between;
  padding-top: 8px; border-top: 1px solid var(--os-border-soft);
}
.xbf-export {
  height: 26px; padding: 0 10px; border: 1px solid var(--os-border); border-radius: 6px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 12px; cursor: pointer;
}
.xbf-export:hover:not(:disabled) { border-color: var(--os-primary); color: var(--os-primary); }
.xbf-export:disabled { opacity: 0.45; cursor: not-allowed; }
.xbf-reset {
  border: none; background: transparent; color: var(--os-text-3); font-size: 12px; cursor: pointer;
}
.xbf-reset:hover { color: var(--os-primary); }
</style>
