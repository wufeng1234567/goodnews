<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import type { CommentSortMode } from '@/api/social-collect'
import type { CollectBudgetPreset } from '../composables/useCollect'

const props = defineProps<{
  sortMode: CommentSortMode
  maxComments: number
  maxCommentsCap?: number
  maxParentPages: number
  includeReplies: boolean
  maxReplyRoots: number
  maxReplyPagesPerRoot: number
  autoAnalyze: boolean
  estimatedRequests: number
  disabled?: boolean
}>()

const emit = defineEmits<{
  (event: 'update:sortMode', value: CommentSortMode): void
  (event: 'update:maxComments', value: number): void
  (event: 'update:maxParentPages', value: number): void
  (event: 'update:includeReplies', value: boolean): void
  (event: 'update:maxReplyRoots', value: number): void
  (event: 'update:maxReplyPagesPerRoot', value: number): void
  (event: 'update:autoAnalyze', value: boolean): void
  (event: 'applyPreset', preset: CollectBudgetPreset): void
  (event: 'resetDefaults'): void
}>()

const open = ref(false)
const rootRef = ref<HTMLElement | null>(null)
const effectiveCap = computed(() => Math.max(1, props.maxCommentsCap ?? 2000))
const countPresets = computed(() => [20, 50, 100, 200, 500].filter((n) => n <= effectiveCap.value))

const triggerLabel = computed(() => {
  const modeText =
    props.sortMode === 'hot' ? (props.includeReplies ? '父+子热评' : '仅父热评') : '最新评论'
  return `${modeText} · ${props.maxComments}条 ▾`
})

const triggerTitle = computed(() => {
  const sortText = props.sortMode === 'hot' ? '热评优先' : '最新排序'
  const replyText = props.includeReplies
    ? `展开 ${props.maxReplyRoots} 个高赞父楼（每楼 ${props.maxReplyPagesPerRoot} 次）`
    : '不抓楼中楼'
  return `当前采集预算：${sortText}，目标 ${props.maxComments} 条，父评 ${props.maxParentPages} 轮，${replyText}，预计最多 ${props.estimatedRequests} 次请求`
})

const activePreset = computed<CollectBudgetPreset | null>(() => {
  if (props.sortMode !== 'hot' || !props.includeReplies || props.maxReplyPagesPerRoot !== 1) {
    return null
  }
  if (props.maxParentPages === 1 && props.maxReplyRoots === 3) return 'light'
  if (props.maxParentPages === 3 && props.maxReplyRoots === 5) return 'standard'
  if (props.maxParentPages === 6 && props.maxReplyRoots === 10) return 'deep'
  return null
})

function onToggleReplies(ev: Event) {
  const checked = (ev.target as HTMLInputElement).checked
  emit('update:includeReplies', checked)
  if (checked && props.maxReplyRoots < 1) emit('update:maxReplyRoots', 5)
}

function onNumberInput(
  ev: Event,
  min: number,
  max: number,
  emitFn: (val: number) => void
) {
  const raw = Number((ev.target as HTMLInputElement).value)
  if (!Number.isFinite(raw)) return
  emitFn(Math.min(max, Math.max(min, Math.round(raw))))
}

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
  <div ref="rootRef" class="cbp">
    <button
      type="button"
      class="cbp-trigger"
      :class="{ 'is-active': open }"
      :disabled="disabled"
      :title="triggerTitle"
      :aria-expanded="open"
      @click="open = !open"
    >
      {{ triggerLabel }}
    </button>

    <div v-if="open" class="cbp-panel" role="dialog" aria-label="热评与抓取次数预算设置">
      <div class="cbp-top">
        <div class="cbp-presets" role="group" aria-label="预设档位">
          <button type="button" class="cbp-pill" :class="{ 'is-active': activePreset === 'light' }" @click="emit('applyPreset', 'light')">轻量(4次)</button>
          <button type="button" class="cbp-pill" :class="{ 'is-active': activePreset === 'standard' }" @click="emit('applyPreset', 'standard')">标准热评(8次)</button>
          <button type="button" class="cbp-pill" :class="{ 'is-active': activePreset === 'deep' }" @click="emit('applyPreset', 'deep')">深度(16次)</button>
        </div>
        <button type="button" class="cbp-reset" @click="emit('resetDefaults')">恢复默认</button>
      </div>

      <div class="cbp-count-block">
        <div class="cbp-slider__head">
          <span class="cbp-label">采集数量</span>
          <span class="cbp-val">上限 {{ effectiveCap }} 条</span>
        </div>
        <div class="cbp-count-row">
          <div class="cbp-presets" role="group" aria-label="快捷数量">
            <button
              v-for="num in countPresets"
              :key="num"
              type="button"
              class="cbp-pill"
              :class="{ 'is-active': maxComments === num }"
              @click="emit('update:maxComments', num)"
            >
              {{ num }}条
            </button>
          </div>
          <label class="cbp-count-input" title="输入自定义采集条数">
            <input
              type="number"
              min="1"
              :max="effectiveCap"
              :value="maxComments"
              aria-label="自定义采集数量"
              @input="onNumberInput($event, 1, effectiveCap, (v) => emit('update:maxComments', v))"
            />
            <span>条</span>
          </label>
        </div>
      </div>

      <div class="cbp-row">
        <span class="cbp-label">排序策略</span>
        <div class="cbp-seg" role="group" aria-label="评论排序策略">
          <button type="button" class="cbp-seg__btn" :class="{ 'is-active': sortMode === 'hot' }" @click="emit('update:sortMode', 'hot')">热评优先</button>
          <button type="button" class="cbp-seg__btn" :class="{ 'is-active': sortMode === 'latest' }" @click="emit('update:sortMode', 'latest')">最新排序</button>
        </div>
      </div>

      <label class="cbp-slider">
        <div class="cbp-slider__head">
          <span class="cbp-label">父评抓取次数</span>
          <span class="cbp-val">{{ maxParentPages }} 轮 · 约 {{ maxParentPages * 20 }} 条父评</span>
        </div>
        <input
          type="range"
          min="1"
          max="20"
          :value="Math.min(20, maxParentPages)"
          @input="onNumberInput($event, 1, 20, (v) => emit('update:maxParentPages', v))"
        />
      </label>

      <label class="cbp-check">
        <input type="checkbox" :checked="includeReplies" @change="onToggleReplies" />
        <span>抓楼中楼热评</span>
      </label>

      <div v-if="includeReplies" class="cbp-sub">
        <label class="cbp-slider">
          <div class="cbp-slider__head">
            <span class="cbp-label">展开热评父楼数</span>
            <span class="cbp-val">{{ maxReplyRoots }} 楼</span>
          </div>
          <input
            type="range"
            min="1"
            max="20"
            :value="Math.min(20, Math.max(1, maxReplyRoots))"
            @input="onNumberInput($event, 1, 20, (v) => emit('update:maxReplyRoots', v))"
          />
        </label>

        <label class="cbp-slider">
          <div class="cbp-slider__head">
            <span class="cbp-label">每楼抓取次数</span>
            <span class="cbp-val">{{ maxReplyPagesPerRoot }} 次</span>
          </div>
          <input
            type="range"
            min="1"
            max="5"
            :value="maxReplyPagesPerRoot"
            @input="onNumberInput($event, 1, 5, (v) => emit('update:maxReplyPagesPerRoot', v))"
          />
        </label>
      </div>

      <label class="cbp-check cbp-check--foot">
        <input
          type="checkbox"
          :checked="autoAnalyze"
          @change="emit('update:autoAnalyze', ($event.target as HTMLInputElement).checked)"
        />
        <span>采完自动分析口碑</span>
      </label>
    </div>
  </div>
</template>

<style scoped>
.cbp { position: relative; }
.cbp-trigger {
  height: 34px; padding: 0 11px; border: 1px solid var(--os-border); border-radius: 8px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 12.5px; cursor: pointer;
  white-space: nowrap; font-variant-numeric: tabular-nums;
}
.cbp-trigger:hover:not(:disabled),
.cbp-trigger.is-active { border-color: var(--os-primary); color: var(--os-primary); }
.cbp-trigger:disabled { opacity: 0.5; cursor: not-allowed; }

.cbp-panel {
  position: absolute; top: calc(100% + 6px); right: 0; z-index: 45; width: 312px; padding: 11px 12px;
  border: 1px solid var(--os-border); border-radius: 10px; background: var(--gn-card);
  box-shadow: var(--os-shadow-2); display: flex; flex-direction: column; gap: 10px;
}
.cbp-top { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.cbp-presets { display: flex; flex-wrap: wrap; gap: 4px; }
.cbp-pill {
  height: 23px; padding: 0 7px; border: 1px solid var(--os-border-soft); border-radius: 999px;
  background: var(--os-bg-subtle); color: var(--os-text-2); font-size: 11px; cursor: pointer; white-space: nowrap;
}
.cbp-pill:hover { border-color: var(--os-primary); color: var(--os-primary); }
.cbp-pill.is-active {
  border-color: transparent; background: var(--gn-accent-soft); color: var(--os-primary); font-weight: 600;
}
.cbp-reset {
  border: none; background: transparent; padding: 0; color: var(--os-text-3);
  font-size: 11px; cursor: pointer; white-space: nowrap;
}
.cbp-reset:hover { color: var(--os-primary); text-decoration: underline; }

.cbp-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.cbp-label { font-size: 12px; color: var(--os-text-2); font-weight: 500; }
.cbp-val { font-size: 11.5px; color: var(--os-text-3); font-variant-numeric: tabular-nums; }
.cbp-seg {
  display: inline-flex; padding: 2px; border-radius: 7px;
  background: var(--os-bg-subtle); border: 1px solid var(--os-border-soft);
}
.cbp-seg__btn {
  height: 22px; padding: 0 9px; border: none; border-radius: 5px;
  background: transparent; color: var(--os-text-3); font-size: 11.5px; cursor: pointer;
}
.cbp-seg__btn.is-active { background: var(--gn-card); color: var(--os-text); font-weight: 600; box-shadow: var(--os-shadow-1); }

.cbp-slider { display: flex; flex-direction: column; gap: 4px; }
.cbp-slider__head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.cbp-slider input[type='range'] { width: 100%; accent-color: var(--os-primary); cursor: pointer; margin: 0; }

.cbp-check { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--os-text-2); cursor: pointer; }
.cbp-check input { accent-color: var(--os-primary); }
.cbp-sub {
  padding: 8px 9px; border-radius: 8px; background: var(--os-bg-subtle);
  display: flex; flex-direction: column; gap: 8px;
}
.cbp-check--foot { padding-top: 6px; border-top: 1px solid var(--os-border-soft); }
.cbp-count-block { display: flex; flex-direction: column; gap: 6px; }
.cbp-count-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap; }
.cbp-count-input {
  display: inline-flex; align-items: center; gap: 3px; height: 24px; padding: 0 6px;
  border: 1px solid var(--os-border); border-radius: 6px; background: var(--gn-card); font-size: 11.5px; color: var(--os-text-3);
}
.cbp-count-input input {
  width: 48px; border: none; background: transparent; color: var(--os-text); font-size: 11.5px;
  text-align: right; outline: none; font-variant-numeric: tabular-nums;
}
</style>
