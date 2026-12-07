<script setup lang="ts">
import { computed } from 'vue'
import CollapsibleCard from '@/components/CollapsibleCard.vue'
import type { KeywordSearchReport } from '@/api/search'
import type { UiBlock } from '@/types/agent'

const props = defineProps<{
  block: UiBlock
}>()

const report = computed(() => props.block.payload.report as KeywordSearchReport)
const visibleItems = computed(() =>
  (report.value.items ?? []).filter((item) => !item.isAdOrReseller).slice(0, 8)
)
</script>

<template>
  <CollapsibleCard
    :title="`全网搜 · ${report.query}`"
    :subtitle="`${report.methods.length} 条方法 · ${report.items.length} 条来源`"
  >
    <div class="sr">
      <p class="sr__summary">{{ report.summary }}</p>

      <div v-if="report.channelStats.length > 0" class="sr__stats">
        <span v-for="st in report.channelStats" :key="st.channel" class="sr__stat">
          {{ st.label }} {{ st.count }}
        </span>
      </div>

      <ul v-if="report.methods.length > 0" class="sr__methods">
        <li v-for="(m, idx) in report.methods" :key="idx" class="sr__method">
          <div class="sr__method-top">
            <span class="sr__tag">{{ m.product }}</span>
            <span class="sr__region">{{ m.regionOrChannel }}</span>
            <strong>{{ m.title }}</strong>
          </div>
          <p class="sr__how">{{ m.howTo }}</p>
          <p v-if="m.caveat" class="sr__caveat">注意：{{ m.caveat }}</p>
          <div class="sr__links">
            <a v-for="(u, uIdx) in m.sourceUrls" :key="u" :href="u" target="_blank" rel="noreferrer">
              来源{{ m.sourceUrls.length > 1 ? uIdx + 1 : '' }} ↗
            </a>
          </div>
        </li>
      </ul>

      <ul v-if="visibleItems.length > 0" class="sr__items">
        <li v-for="item in visibleItems" :key="item.id">
          <a :href="item.url" target="_blank" rel="noreferrer">{{ item.zhBrief || item.title }}</a>
          <em>{{ item.sourceName }}</em>
        </li>
      </ul>
    </div>
  </CollapsibleCard>
</template>

<style scoped>
.sr { display: flex; flex-direction: column; gap: 10px; font-size: var(--font-sm); }
.sr__summary { margin: 0; line-height: 1.6; color: var(--color-text); }
.sr__stats { display: flex; flex-wrap: wrap; gap: 6px; }
.sr__stat {
  padding: 1px 7px; border-radius: 999px; font-size: 11px;
  background: var(--color-surface-alt); color: var(--color-text-secondary);
}
.sr__methods { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 8px; }
.sr__method { padding-top: 8px; border-top: 1px solid var(--color-border-soft, rgba(148, 163, 184, 0.2)); }
.sr__method-top { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.sr__tag { padding: 1px 6px; border-radius: 4px; background: rgba(37, 99, 235, 0.1); color: var(--color-primary); font-size: 11px; }
.sr__region { padding: 1px 6px; border-radius: 4px; background: var(--color-surface-alt); font-size: 11px; color: var(--color-text-secondary); }
.sr__how { margin: 4px 0 2px; line-height: 1.55; color: var(--color-text-secondary); }
.sr__caveat { margin: 0 0 4px; font-size: 11.5px; color: #b45309; }
.sr__links { display: flex; gap: 8px; font-size: 11.5px; }
.sr__links a { color: var(--color-primary); text-decoration: none; }
.sr__items { margin: 0; padding-left: 16px; display: flex; flex-direction: column; gap: 4px; }
.sr__items a { color: var(--color-text); text-decoration: none; }
.sr__items a:hover { color: var(--color-primary); text-decoration: underline; }
.sr__items em { margin-left: 6px; font-style: normal; font-size: 11px; color: var(--color-text-tertiary); }
</style>
