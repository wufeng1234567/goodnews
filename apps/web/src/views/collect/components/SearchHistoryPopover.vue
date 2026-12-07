<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import type { KeywordSearchHistoryEntry } from '@/api/search'
import {
  formatSearchTime,
  SEARCH_SCENE_CATEGORIES,
  type SearchScenePreset
} from '../composables/keyword-search-presets'

const props = defineProps<{
  history: KeywordSearchHistoryEntry[]
  activeId?: string | null
  disabled?: boolean
}>()

const emit = defineEmits<{
  (event: 'select-history', id: string): void
  (event: 'select-preset', preset: SearchScenePreset): void
  (event: 'open-history-menu', entry: KeywordSearchHistoryEntry, mouseEvent: MouseEvent): void
}>()

const open = ref(false)
const tab = ref<'history' | 'scenes'>('history')
const activeCat = ref(SEARCH_SCENE_CATEGORIES[0]?.id ?? 'deals')
const rootRef = ref<HTMLElement | null>(null)

const currentPresets = computed(
  () => SEARCH_SCENE_CATEGORIES.find((c) => c.id === activeCat.value)?.presets ?? []
)

function toggleOpen() {
  if (!open.value) {
    tab.value = props.history.length > 0 ? 'history' : 'scenes'
  }
  open.value = !open.value
}

function chooseHistory(id: string) {
  open.value = false
  emit('select-history', id)
}

function choosePreset(preset: SearchScenePreset) {
  open.value = false
  emit('select-preset', preset)
}

function onDocPointerDown(ev: MouseEvent) {
  if (!open.value || !rootRef.value) return
  const target = ev.target as HTMLElement | null
  if (target?.closest('.gn-ctx-menu')) return
  if (!rootRef.value.contains(target)) open.value = false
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
  <div ref="rootRef" class="sh-pop">
    <button
      type="button"
      class="ks-btn sh-trigger"
      :class="{ 'is-active': open }"
      title="查看历史搜索记录或一键套用场景模板"
      @click="toggleOpen"
    >
      <span>模板 · 历史</span>
      <span v-if="history.length > 0" class="sh-count">{{ history.length }}</span>
    </button>

    <div v-if="open" class="sh-panel" role="dialog" aria-label="场景模板与历史搜索">
      <div class="sh-tabs">
        <button
          type="button"
          class="sh-tab"
          :class="{ 'is-active': tab === 'history' }"
          @click="tab = 'history'"
        >
          最近搜索 ({{ history.length }})
        </button>
        <button
          type="button"
          class="sh-tab"
          :class="{ 'is-active': tab === 'scenes' }"
          @click="tab = 'scenes'"
        >
          场景模板
        </button>
      </div>

      <div v-if="tab === 'history'" class="sh-list">
        <p v-if="history.length === 0" class="sh-empty">暂无历史搜索记录</p>
        <div
          v-for="entry in history"
          :key="entry.id"
          class="sh-row"
          :class="{ 'is-current': activeId === entry.id }"
          @contextmenu.prevent="emit('open-history-menu', entry, $event)"
        >
          <button type="button" class="sh-row__btn" @click="chooseHistory(entry.id)">
            <strong>{{ entry.query }}</strong>
            <span>{{ entry.methodCount }} 法 · {{ entry.itemCount }} 条 · {{ formatSearchTime(entry.createdAt) }}</span>
          </button>
          <button
            type="button"
            class="sh-row__more"
            title="复制记录 ID 或删除（支持右键）"
            @click.stop="emit('open-history-menu', entry, $event)"
          >
            ⋯
          </button>
        </div>
      </div>

      <div v-else class="sh-scenes">
        <div class="sh-cats" role="tablist" aria-label="场景分类">
          <button
            v-for="cat in SEARCH_SCENE_CATEGORIES"
            :key="cat.id"
            type="button"
            class="sh-cat"
            :class="{ 'is-active': activeCat === cat.id }"
            @click="activeCat = cat.id"
          >
            {{ cat.label }}
          </button>
        </div>
        <div class="sh-chips">
          <button
            v-for="preset in currentPresets"
            :key="preset.label"
            type="button"
            class="sh-chip"
            :disabled="disabled"
            :title="preset.customPrompt ?? preset.query"
            @click="choosePreset(preset)"
          >
            {{ preset.label }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.sh-pop { position: relative; }
.sh-trigger {
  display: inline-flex; align-items: center; gap: 5px;
  height: 34px; padding: 0 12px; border: 1px solid var(--os-border); border-radius: 8px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 12.5px; cursor: pointer; white-space: nowrap;
}
.sh-trigger:hover { border-color: var(--os-primary); color: var(--os-text); }
.sh-trigger.is-active { border-color: var(--os-primary); color: var(--os-primary); }
.sh-count { font-size: 11px; color: var(--os-text-3); }
.sh-panel {
  position: absolute; top: calc(100% + 6px); right: 0; z-index: 40;
  width: min(380px, 92vw); padding: 10px; border: 1px solid var(--os-border); border-radius: 12px;
  background: var(--gn-card); box-shadow: 0 12px 32px rgba(15, 23, 42, 0.14);
  display: flex; flex-direction: column; gap: 9px;
}
.sh-tabs {
  display: grid; grid-template-columns: repeat(2, 1fr); gap: 3px;
  padding: 2px; border-radius: 8px; background: var(--os-bg-subtle);
}
.sh-tab {
  height: 27px; border: none; border-radius: 6px; background: transparent;
  color: var(--os-text-3); font-size: 12px; cursor: pointer;
}
.sh-tab.is-active { background: var(--gn-card); color: var(--os-text); font-weight: 500; }
.sh-list {
  display: flex; flex-direction: column; gap: 2px;
  max-height: 240px; overflow-y: auto;
}
.sh-list::-webkit-scrollbar { width: 4px; }
.sh-list::-webkit-scrollbar-track { background: transparent; }
.sh-list::-webkit-scrollbar-thumb { background: transparent; border-radius: 999px; }
.sh-list:hover::-webkit-scrollbar-thumb { background: rgba(22, 29, 41, 0.18); }
.sh-empty { margin: 16px 0; text-align: center; font-size: 12px; color: var(--os-text-4); }
.sh-row {
  display: flex; align-items: center; justify-content: space-between; gap: 6px;
  padding: 5px 8px; border-radius: 7px;
}
.sh-row:hover { background: var(--os-bg-subtle); }
.sh-row.is-current { background: var(--gn-accent-soft); }
.sh-row__btn {
  display: flex; flex-direction: column; gap: 2px; flex: 1; min-width: 0; text-align: left;
  border: none; background: transparent; color: var(--os-text); font-size: 12.5px; cursor: pointer;
}
.sh-row__btn strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sh-row__btn span { font-size: 11px; color: var(--os-text-4); }
.sh-row__more {
  border: none; background: transparent; color: var(--os-text-4); cursor: pointer;
  padding: 2px 6px; font-size: 14px; line-height: 1; opacity: 0.5;
}
.sh-row:hover .sh-row__more { opacity: 1; color: var(--os-text-2); }
.sh-scenes { display: flex; flex-direction: column; gap: 8px; }
.sh-cats { display: flex; flex-wrap: wrap; gap: 4px; }
.sh-cat {
  height: 26px; padding: 0 9px; border: none; border-radius: 999px;
  background: var(--os-bg-subtle); color: var(--os-text-3); font-size: 11.5px; cursor: pointer;
}
.sh-cat.is-active { background: var(--os-text); color: var(--gn-card); font-weight: 500; }
.sh-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.sh-chip {
  height: 27px; padding: 0 10px; border: 1px solid var(--os-border-soft); border-radius: 999px;
  background: var(--os-bg); color: var(--os-text-2); font-size: 12px; cursor: pointer;
}
.sh-chip:hover:not(:disabled) { border-color: var(--os-primary); color: var(--os-primary); }
</style>
