<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import type {
  KeywordSearchChannel,
  KeywordSearchFocusPreset,
  KeywordSearchScope,
  KeywordSearchTimeRange
} from '@/api/search'
import { SEARCH_CHANNEL_META, SEARCH_FOCUS_OPTIONS } from '../composables/keyword-search-presets'

const props = defineProps<{
  scope: KeywordSearchScope
  timeRange: KeywordSearchTimeRange
  focusPreset: KeywordSearchFocusPreset
  customPrompt: string
  channels: KeywordSearchChannel[]
  xSort: 'top' | 'live'
  useLlm: boolean
  hideAds: boolean
  disabled?: boolean
}>()

const emit = defineEmits<{
  (event: 'update:scope', value: KeywordSearchScope): void
  (event: 'update:timeRange', value: KeywordSearchTimeRange): void
  (event: 'update:focusPreset', value: KeywordSearchFocusPreset): void
  (event: 'update:customPrompt', value: string): void
  (event: 'update:xSort', value: 'top' | 'live'): void
  (event: 'update:useLlm', value: boolean): void
  (event: 'update:hideAds', value: boolean): void
  (event: 'toggle-channel', channel: KeywordSearchChannel): void
  (event: 'reset'): void
}>()

const SCOPE_OPTIONS: Array<{ value: KeywordSearchScope; label: string; tip: string }> = [
  { value: 'all', label: '全部', tip: '同时覆盖海外与国内通道' },
  { value: 'overseas', label: '海外', tip: '仅搜 X、GitHub 与 HN' },
  { value: 'domestic', label: '国内', tip: '仅搜国内新闻与中文攻略' }
]

const TIME_OPTIONS: Array<{ value: KeywordSearchTimeRange; label: string; short: string }> = [
  { value: '24h', label: '24小时内', short: '24h' },
  { value: '7d', label: '近 7 天', short: '近7天' },
  { value: '30d', label: '近 30 天', short: '近30天' },
  { value: '90d', label: '近 3 个月', short: '近3月' },
  { value: 'all', label: '不限时间', short: '不限' }
]

const open = ref(false)
const rootRef = ref<HTMLElement | null>(null)

const triggerSummary = computed(() => {
  const scopeLabel = SCOPE_OPTIONS.find((s) => s.value === props.scope)?.label ?? '全部'
  const timeShort = TIME_OPTIONS.find((t) => t.value === props.timeRange)?.short ?? '近30天'
  return `${scopeLabel} · ${timeShort}`
})

const activeFocusOption = computed(
  () => SEARCH_FOCUS_OPTIONS.find((opt) => opt.value === props.focusPreset) ?? SEARCH_FOCUS_OPTIONS[0]
)

const triggerTitle = computed(() => {
  const focus = activeFocusOption.value
  if (props.focusPreset !== 'auto' && focus) {
    return `当前视角：${focus.label}（${focus.tip}）`
  }
  return '筛选检索范围、时间窗、通道与 AI 提炼偏好'
})

const extraCount = computed(() => {
  let count = 0
  if (props.focusPreset !== 'auto') count += 1
  if (props.customPrompt.trim()) count += 1
  if (props.channels.length < SEARCH_CHANNEL_META.length) count += 1
  if (props.xSort === 'live') count += 1
  if (!props.useLlm) count += 1
  if (!props.hideAds) count += 1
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
  <div ref="rootRef" class="sf-pop">
    <button
      type="button"
      class="ks-btn sf-trigger"
      :class="{ 'is-active': open || extraCount > 0 }"
      :title="triggerTitle"
      @click="open = !open"
    >
      <span>{{ triggerSummary }}</span>
      <span v-if="extraCount > 0" class="sf-badge">+{{ extraCount }}</span>
      <span class="sf-caret" aria-hidden="true">▾</span>
    </button>

    <div v-if="open" class="sf-panel" role="dialog" aria-label="检索范围与选项">
      <div class="sf-sec">
        <span class="sf-label">范围</span>
        <div class="sf-pills">
          <button
            v-for="item in SCOPE_OPTIONS"
            :key="item.value"
            type="button"
            class="sf-pill"
            :class="{ 'is-active': scope === item.value }"
            :disabled="disabled"
            :title="item.tip"
            @click="emit('update:scope', item.value)"
          >
            {{ item.label }}
          </button>
        </div>
      </div>

      <div class="sf-sec">
        <span class="sf-label">时间</span>
        <div class="sf-pills">
          <button
            v-for="item in TIME_OPTIONS"
            :key="item.value"
            type="button"
            class="sf-pill"
            :class="{ 'is-active': timeRange === item.value }"
            :disabled="disabled"
            @click="emit('update:timeRange', item.value)"
          >
            {{ item.label }}
          </button>
        </div>
      </div>

      <div class="sf-sec">
        <div class="sf-sec__head">
          <span class="sf-label">AI 提炼视角</span>
          <label class="sf-check">
            <input
              type="checkbox"
              :checked="useLlm"
              :disabled="disabled"
              @change="emit('update:useLlm', ($event.target as HTMLInputElement).checked)"
            />
            <span>启用提炼</span>
          </label>
        </div>
        <div class="sf-pills">
          <button
            v-for="opt in SEARCH_FOCUS_OPTIONS"
            :key="opt.value"
            type="button"
            class="sf-pill"
            :class="{ 'is-active': focusPreset === opt.value }"
            :disabled="disabled"
            :title="opt.tip"
            @click="emit('update:focusPreset', opt.value)"
          >
            {{ opt.label }}
          </button>
        </div>
        <input
          type="text"
          class="sf-input"
          :value="customPrompt"
          :disabled="disabled"
          placeholder="补充提炼要求（可选，如：只看官方渠道与地区限制）"
          @input="emit('update:customPrompt', ($event.target as HTMLInputElement).value)"
        />
      </div>

      <div class="sf-sec">
        <div class="sf-sec__head">
          <span class="sf-label">检索通道</span>
          <div class="sf-inline">
            <button
              type="button"
              class="sf-mini"
              :class="{ 'is-active': xSort === 'top' }"
              :disabled="disabled"
              @click="emit('update:xSort', 'top')"
            >
              X 热门
            </button>
            <button
              type="button"
              class="sf-mini"
              :class="{ 'is-active': xSort === 'live' }"
              :disabled="disabled"
              @click="emit('update:xSort', 'live')"
            >
              X 最新
            </button>
          </div>
        </div>
        <div class="sf-checks">
          <label v-for="ch in SEARCH_CHANNEL_META" :key="ch.id" class="sf-check">
            <input
              type="checkbox"
              :checked="channels.includes(ch.id)"
              :disabled="disabled"
              @change="emit('toggle-channel', ch.id)"
            />
            <span>{{ ch.label }}</span>
          </label>
        </div>
      </div>

      <div class="sf-foot">
        <label class="sf-check">
          <input
            type="checkbox"
            :checked="hideAds"
            @change="emit('update:hideAds', ($event.target as HTMLInputElement).checked)"
          />
          <span>隐藏代过广告</span>
        </label>
        <button type="button" class="sf-reset" :disabled="disabled" @click="emit('reset')">
          恢复默认
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.sf-pop { position: relative; }
.sf-trigger {
  display: inline-flex; align-items: center; gap: 6px;
  height: 34px; padding: 0 12px; border: 1px solid var(--os-border); border-radius: 8px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 12.5px; cursor: pointer; white-space: nowrap;
}
.sf-trigger:hover { border-color: var(--os-primary); color: var(--os-text); }
.sf-trigger.is-active { border-color: var(--os-primary); color: var(--os-primary); }
.sf-badge {
  padding: 0 5px; border-radius: 999px; font-size: 11px; font-weight: 600;
  background: var(--gn-accent-soft); color: var(--os-primary);
}
.sf-caret { font-size: 10px; opacity: 0.65; }
.sf-panel {
  position: absolute; top: calc(100% + 6px); right: 0; z-index: 40;
  width: min(360px, 92vw); max-height: 75vh; overflow-y: auto;
  padding: 12px; border: 1px solid var(--os-border); border-radius: 12px;
  background: var(--gn-card); box-shadow: 0 12px 32px rgba(15, 23, 42, 0.14);
  display: flex; flex-direction: column; gap: 11px;
}
.sf-sec { display: flex; flex-direction: column; gap: 6px; }
.sf-sec__head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.sf-label { font-size: 11.5px; font-weight: 600; color: var(--os-text-3); }
.sf-pills { display: flex; flex-wrap: wrap; gap: 5px; }
.sf-pill {
  height: 26px; padding: 0 9px; border: 1px solid var(--os-border-soft); border-radius: 7px;
  background: var(--os-bg-subtle); color: var(--os-text-2); font-size: 12px; cursor: pointer;
}
.sf-pill:hover:not(:disabled) { border-color: var(--os-border); color: var(--os-text); }
.sf-pill.is-active {
  border-color: var(--os-primary); background: var(--gn-accent-soft);
  color: var(--os-primary); font-weight: 500;
}
.sf-input {
  height: 30px; padding: 0 9px; border: 1px solid var(--os-border); border-radius: 7px;
  background: var(--os-bg); color: var(--os-text); font-size: 12px; outline: none;
}
.sf-input:focus { border-color: var(--os-primary); }
.sf-inline { display: inline-flex; gap: 4px; }
.sf-mini {
  height: 22px; padding: 0 8px; border: 1px solid var(--os-border-soft); border-radius: 6px;
  background: var(--os-bg); color: var(--os-text-3); font-size: 11px; cursor: pointer;
}
.sf-mini.is-active { border-color: var(--os-primary); color: var(--os-primary); }
.sf-checks { display: flex; flex-wrap: wrap; gap: 8px 12px; }
.sf-check {
  display: inline-flex; align-items: center; gap: 5px;
  font-size: 12px; color: var(--os-text-2); cursor: pointer;
}
.sf-foot {
  display: flex; align-items: center; justify-content: space-between;
  padding-top: 8px; border-top: 1px solid var(--os-border-soft);
}
.sf-reset {
  border: none; background: transparent; color: var(--os-text-3); font-size: 12px; cursor: pointer;
}
.sf-reset:hover:not(:disabled) { color: var(--os-primary); }
</style>
