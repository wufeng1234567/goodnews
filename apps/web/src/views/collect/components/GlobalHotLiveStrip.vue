<script setup lang="ts">
import type { GlobalHotPreviewItem } from '@/api/global-hot'
import type { LiveSourceProgress, StreamStage } from '../composables/useGlobalHot'

defineProps<{
  expanded: boolean
  refreshing: boolean
  stage: StreamStage
  stageLabel: string
  sources: LiveSourceProgress[]
  previews: GlobalHotPreviewItem[]
}>()

const emit = defineEmits<{
  (event: 'toggle'): void
}>()

const STEPS: Array<{ id: StreamStage; label: string }> = [
  { id: 'fetch', label: '① 采集信源' },
  { id: 'triage', label: '② 去重打分' },
  { id: 'flash', label: '③ 中文速览' }
]

const ORDER: Record<StreamStage, number> = {
  idle: 0,
  prepare: 0,
  fetch: 1,
  triage: 2,
  flash: 3,
  done: 4
}

function stepState(stepId: StreamStage, current: StreamStage): 'done' | 'active' | 'todo' {
  const cur = ORDER[current]
  const idx = ORDER[stepId]
  if (cur > idx) return 'done'
  if (cur === idx) return 'active'
  return 'todo'
}
</script>

<template>
  <section class="gh-live" :class="{ 'is-expanded': expanded }">
    <div class="gh-live__head">
      <div class="gh-live__steps">
        <span
          v-for="step in STEPS"
          :key="step.id"
          class="gh-live__step"
          :class="`is-${stepState(step.id, stage)}`"
        >
          {{ step.label }}
        </span>
        <span v-if="stageLabel" class="gh-live__status">· {{ stageLabel }}</span>
      </div>

      <button type="button" class="gh-live__toggle" @click="emit('toggle')">
        {{ expanded ? '收起' : '展开过程' }}
      </button>
    </div>

    <div v-if="expanded" class="gh-live__body">
      <div v-if="sources.length > 0" class="gh-live__sources">
        <span
          v-for="s in sources"
          :key="s.id"
          class="gh-live__chip"
          :class="`is-${s.status}`"
          :title="s.error ?? `${s.name}`"
        >
          {{ s.name }}
          <template v-if="s.status === 'running'">…</template>
          <template v-else-if="s.status === 'ok'"> +{{ s.count }}</template>
          <template v-else-if="s.status === 'skipped'"> 跳过</template>
          <template v-else-if="s.status === 'failed'"> 失败</template>
        </span>
      </div>

      <ul v-if="previews.length > 0" class="gh-live__feed">
        <li v-for="(item, idx) in previews" :key="`${item.url}-${idx}`" class="gh-live__item">
          <span class="gh-live__src">{{ item.sourceName }}</span>
          <a :href="item.url" target="_blank" rel="noreferrer" class="gh-live__title">
            {{ item.title }}
          </a>
        </li>
      </ul>
      <p v-else-if="refreshing" class="gh-live__wait">等待首批外网信源返回…</p>
    </div>
  </section>
</template>

<style scoped>
.gh-live {
  background: transparent;
  border: none;
  border-radius: 0;
  padding: 0;
  border-bottom: 1px solid var(--os-border-soft);
}
.gh-live__head {
  position: sticky;
  top: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 4px;
  background: color-mix(in srgb, var(--os-bg) 94%, transparent);
  backdrop-filter: blur(8px);
}
.gh-live.is-expanded .gh-live__head {
  border-bottom: 1px solid var(--os-border-soft);
}
.gh-live__steps { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; font-size: 12px; }
.gh-live__step { color: var(--os-text-4); font-weight: 500; }
.gh-live__step.is-active { color: var(--os-primary); }
.gh-live__step.is-done { color: var(--os-success); }
.gh-live__status { color: var(--os-text-2); font-size: 12px; }
.gh-live__toggle {
  border: none;
  background: rgba(22, 29, 41, 0.04);
  color: var(--os-text-2);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  padding: 2px 8px;
  border-radius: 5px;
  flex: none;
  transition: background 0.12s ease, color 0.12s ease;
}
.gh-live__toggle:hover { background: rgba(22, 29, 41, 0.09); color: var(--os-text); }
.gh-live__body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 176px;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 6px 4px 10px 8px;
}
.gh-live__body::-webkit-scrollbar { width: 3.5px; }
.gh-live__body::-webkit-scrollbar-track { background: transparent; }
.gh-live__body::-webkit-scrollbar-thumb { background: transparent; border-radius: 999px; }
.gh-live__body:hover::-webkit-scrollbar-thumb { background: rgba(22, 29, 41, 0.15); }
.gh-live__body::-webkit-scrollbar-thumb:hover { background: rgba(22, 29, 41, 0.28); }
.gh-live__sources { display: flex; flex-wrap: wrap; gap: 6px; }
.gh-live__chip {
  padding: 2px 7px; border-radius: 6px; font-size: 11px;
  background: var(--gn-card); color: var(--os-text-3);
}
.gh-live__chip.is-running { color: var(--os-primary); }
.gh-live__chip.is-ok { color: var(--os-success); }
.gh-live__chip.is-skipped { color: var(--os-warn); }
.gh-live__chip.is-failed { color: var(--os-danger); }
.gh-live__feed {
  display: flex; flex-direction: column; gap: 5px;
  list-style: none; margin: 0; padding: 0;
}
.gh-live__item { display: flex; align-items: baseline; gap: 8px; font-size: 12px; line-height: 1.4; }
.gh-live__src {
  flex: none; color: var(--os-text-3); font-size: 11px;
  padding: 1px 5px; border-radius: 4px; background: var(--gn-card);
}
.gh-live__title {
  color: var(--os-text-2); text-decoration: none;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.gh-live__title:hover { color: var(--os-primary); text-decoration: underline; }
.gh-live__wait { margin: 2px 0 0; font-size: 12px; color: var(--os-text-4); }
</style>
