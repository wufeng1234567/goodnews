<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import type { ManagedSource } from '@/api/resources'

defineProps<{
  sources: ManagedSource[]
  enabledCount: number
  collecting: string | null
}>()

const emit = defineEmits<{
  (event: 'toggle-source', source: ManagedSource): void
  (event: 'collect-one', source: ManagedSource): void
}>()

const open = ref(false)
const rootRef = ref<HTMLElement | null>(null)

function formatTime(value: string | null): string {
  if (!value) return '未采集'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '未采集'
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getMonth() + 1}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function onDocPointerDown(event: MouseEvent) {
  if (!open.value || !rootRef.value) return
  if (!rootRef.value.contains(event.target as Node)) open.value = false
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
  <div ref="rootRef" class="ds-pop">
    <button
      type="button"
      class="ds-trigger"
      :class="{ 'is-open': open }"
      title="勾选国内订阅源与热搜榜，也可单源立即采集"
      @click="open = !open"
    >
      <span>信源 {{ enabledCount }}/{{ sources.length }}</span>
    </button>

    <div v-if="open" class="ds-panel" role="dialog" aria-label="国内信源配置">
      <div class="ds-head">
        <span>国内采集源（免登录）</span>
        <span class="ds-sub">已启用 {{ enabledCount }}</span>
      </div>

      <ul class="ds-list">
        <li v-for="source in sources" :key="source.id" class="ds-row">
          <label class="ds-row__check">
            <input
              type="checkbox"
              :checked="source.enabled"
              :disabled="collecting !== null"
              @change="emit('toggle-source', source)"
            />
            <span class="ds-row__main">
              <span class="ds-row__name">{{ source.name }}</span>
              <span class="ds-row__meta">
                {{ source.kind === 'rss' ? 'RSS' : '热搜榜' }} · {{ formatTime(source.lastRunAt) }}
                <span v-if="source.lastStatus === 'failed'" class="is-error" :title="source.lastError ?? ''">
                  · 异常
                </span>
              </span>
            </span>
          </label>
          <button
            type="button"
            class="ds-run"
            :disabled="!source.enabled || collecting !== null"
            @click="emit('collect-one', source)"
          >
            {{ collecting === source.id ? '采集中' : '采集' }}
          </button>
        </li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
.ds-pop { position: relative; }
.ds-trigger {
  display: inline-flex; align-items: center; gap: 6px;
  height: 30px; padding: 0 11px; border: 1px solid var(--os-border); border-radius: 8px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 12.5px; cursor: pointer;
  white-space: nowrap;
}
.ds-trigger.is-open { border-color: var(--os-primary); color: var(--os-text); }
.ds-panel {
  position: absolute; top: calc(100% + 6px); right: 0; z-index: 40;
  width: min(340px, 92vw); padding: 12px; border: 1px solid var(--os-border); border-radius: 12px;
  background: var(--gn-card); box-shadow: 0 12px 32px rgba(15, 23, 42, 0.14);
  display: flex; flex-direction: column; gap: 8px;
}
.ds-head {
  display: flex; align-items: center; justify-content: space-between;
  font-size: 11.5px; font-weight: 600; color: var(--os-text-3);
}
.ds-sub { font-weight: 500; color: var(--os-text-4); }
.ds-list {
  display: flex; flex-direction: column; gap: 4px; list-style: none; margin: 0; padding: 0;
  max-height: 260px; overflow-y: auto; overflow-x: hidden;
}
.ds-list::-webkit-scrollbar { width: 3.5px; }
.ds-list::-webkit-scrollbar-track { background: transparent; }
.ds-list::-webkit-scrollbar-thumb { background: transparent; border-radius: 999px; }
.ds-list:hover::-webkit-scrollbar-thumb { background: rgba(22, 29, 41, 0.15); }
.ds-row {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 5px 6px; border-radius: 7px;
}
.ds-row:hover { background: var(--os-bg-subtle); }
.ds-row__check { display: flex; align-items: center; gap: 7px; min-width: 0; flex: 1; cursor: pointer; }
.ds-row__main { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.ds-row__name {
  font-size: 12.5px; color: var(--os-text);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.ds-row__meta { font-size: 11px; color: var(--os-text-4); }
.ds-row__meta .is-error { color: var(--os-danger); }
.ds-run {
  height: 24px; padding: 0 8px; border: 1px solid var(--os-border); border-radius: 6px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 11px; cursor: pointer; flex: none;
}
.ds-run:hover:not(:disabled) { border-color: var(--os-primary); color: var(--os-primary); }
.ds-run:disabled { opacity: 0.45; cursor: not-allowed; }
</style>
