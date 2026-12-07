<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import type { GlobalHotSource, HotCategory } from '@/api/global-hot'

const props = defineProps<{
  sources: GlobalHotSource[]
  enabledCount: number
  includeX: boolean
  useLlm: boolean
  xLoggedIn: boolean
  togglingId: string | null
  disabled: boolean
}>()

const emit = defineEmits<{
  (event: 'toggle-source', source: GlobalHotSource): void
  (event: 'update:includeX', value: boolean): void
  (event: 'update:useLlm', value: boolean): void
}>()

const open = ref(false)
const rootRef = ref<HTMLElement | null>(null)

const xSources = computed(() => props.sources.filter((s) => s.requiresXAuth))
const publicSources = computed(() => props.sources.filter((s) => !s.requiresXAuth))

const CAT_TAG: Record<HotCategory, string> = {
  ai: 'AI',
  tech: '科技',
  politics: '时政',
  other: '其他'
}

function onDocPointerDown(event: MouseEvent) {
  if (!open.value || !rootRef.value) return
  if (!rootRef.value.contains(event.target as Node)) {
    open.value = false
  }
}

function onDocKeyDown(event: KeyboardEvent) {
  if (event.key === 'Escape' && open.value) open.value = false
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
  <div ref="rootRef" class="gh-src-pop">
    <button
      type="button"
      class="gh-src-trigger"
      :class="{ 'is-open': open }"
      title="勾选本次要抓取的 X 频道与免登录外网公开源"
      @click="open = !open"
    >
      <span>信源 {{ enabledCount }}/{{ sources.length }}</span>
    </button>

    <div v-if="open" class="gh-src-pop__panel" role="dialog" aria-label="外网信源配置">
      <div class="gh-src-group">
        <div class="gh-src-group__head">
          <span>X 频道{{ xLoggedIn ? '' : '（未登录）' }}</span>
          <label class="gh-src-switch" title="取消勾选时跳过 X 仅抓公开源">
            <input
              type="checkbox"
              :checked="includeX"
              :disabled="disabled"
              @change="emit('update:includeX', ($event.target as HTMLInputElement).checked)"
            />
            <span>参与抓取</span>
          </label>
        </div>
        <ul class="gh-src-list">
          <li v-for="source in xSources" :key="source.id" class="gh-src-row">
            <label>
              <input
                type="checkbox"
                :checked="source.enabled"
                :disabled="togglingId === source.id || disabled"
                @change="emit('toggle-source', source)"
              />
              <span class="gh-src-name">{{ source.name }}</span>
            </label>
            <span class="gh-src-tag">{{ CAT_TAG[source.categoryHint] }}</span>
          </li>
        </ul>
      </div>

      <div class="gh-src-group">
        <div class="gh-src-group__head">
          <span>公开源（免登录）</span>
        </div>
        <ul class="gh-src-list">
          <li v-for="source in publicSources" :key="source.id" class="gh-src-row">
            <label>
              <input
                type="checkbox"
                :checked="source.enabled"
                :disabled="togglingId === source.id || disabled"
                @change="emit('toggle-source', source)"
              />
              <span class="gh-src-name">{{ source.name }}</span>
            </label>
            <span v-if="source.lastStatus === 'failed'" class="gh-src-err" :title="source.lastError ?? ''">
              异常
            </span>
            <span class="gh-src-tag">{{ CAT_TAG[source.categoryHint] }}</span>
          </li>
        </ul>
      </div>

      <div class="gh-src-foot">
        <label class="gh-src-switch" title="调用轻量模型补充中文一句话速览并复核噪声">
          <input
            type="checkbox"
            :checked="useLlm"
            :disabled="disabled"
            @change="emit('update:useLlm', ($event.target as HTMLInputElement).checked)"
          />
          <span>自动生成中文速览</span>
        </label>
      </div>
    </div>
  </div>
</template>

<style scoped>
.gh-src-pop { position: relative; }
.gh-src-trigger {
  display: inline-flex; align-items: center; gap: 6px;
  height: 30px; padding: 0 11px; border: 1px solid var(--os-border); border-radius: 8px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 12.5px; cursor: pointer;
  white-space: nowrap;
}
.gh-src-trigger.is-open { border-color: var(--os-primary); color: var(--os-text); }
.gh-src-pop__panel {
  position: absolute; top: calc(100% + 6px); right: 0; z-index: 40;
  width: min(320px, 90vw); padding: 12px; border: 1px solid var(--os-border); border-radius: 12px;
  background: var(--gn-card); box-shadow: 0 12px 32px rgba(15, 23, 42, 0.14);
  display: flex; flex-direction: column; gap: 10px;
}
.gh-src-group__head {
  display: flex; align-items: center; justify-content: space-between;
  font-size: 11.5px; font-weight: 600; color: var(--os-text-3); margin-bottom: 5px;
}
.gh-src-list {
  display: flex; flex-direction: column; gap: 4px; list-style: none; margin: 0; padding: 0;
  max-height: 150px; overflow-y: auto; overflow-x: hidden;
}
.gh-src-list::-webkit-scrollbar { width: 3.5px; }
.gh-src-list::-webkit-scrollbar-track { background: transparent; }
.gh-src-list::-webkit-scrollbar-thumb { background: transparent; border-radius: 999px; }
.gh-src-list:hover::-webkit-scrollbar-thumb { background: rgba(22, 29, 41, 0.15); }
.gh-src-list::-webkit-scrollbar-thumb:hover { background: rgba(22, 29, 41, 0.28); }
.gh-src-row {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 4px 6px; border-radius: 6px; font-size: 12px;
}
.gh-src-row:hover { background: var(--os-bg-subtle); }
.gh-src-row label { display: flex; align-items: center; gap: 6px; min-width: 0; cursor: pointer; flex: 1; }
.gh-src-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--os-text); }
.gh-src-tag { font-size: 11px; color: var(--os-text-4); flex: none; }
.gh-src-err { font-size: 11px; color: var(--os-danger); flex: none; }
.gh-src-foot {
  padding-top: 8px; border-top: 1px solid var(--os-border-soft);
  display: flex; align-items: center; justify-content: space-between;
}
.gh-src-switch {
  display: inline-flex; align-items: center; gap: 5px; font-size: 12px; color: var(--os-text-2); cursor: pointer;
}
</style>
