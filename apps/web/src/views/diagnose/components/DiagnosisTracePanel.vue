<script setup lang="ts">
import CollapsibleCard from '@/components/CollapsibleCard.vue'
import type { DiagnosisCard } from '@/api/resources'

defineProps<{
  card: DiagnosisCard
}>()

const STATUS_LABELS: Record<string, string> = {
  ok: '有结果',
  empty: '没有结果',
  failed: '出错',
  skipped: '未搜索'
}

const DETECTOR_LABELS: Record<string, string> = {
  input_parse: '问题理解',
  source_retrieval: '来源搜索',
  image_reverse: '图片反查',
  context_sampling: '评论抽样'
}
</script>

<template>
  <CollapsibleCard title="搜索过程" subtitle="来源类型、检查项与问题拆解" :default-open="false">
    <div class="trace">
      <ul class="trace__domains">
        <li v-for="domain in card.domains" :key="domain.key" :class="`is-${domain.status}`">
          <span class="trace__label">{{ domain.label }}</span>
          <span class="trace__meta">{{ STATUS_LABELS[domain.status] ?? domain.status }}</span>
          <span class="trace__meta">{{ domain.resultCount }} 条</span>
          <em v-if="domain.message">{{ domain.message }}</em>
        </li>
      </ul>

      <p class="trace__heading">提到的对象</p>
      <div class="trace__chips">
        <span v-for="entity in card.entities" :key="entity.id" class="trace__chip">
          {{ entity.name }}
        </span>
      </div>

      <p class="trace__heading">拆出的说法</p>
      <ol class="trace__list">
        <li v-for="claim in card.claims" :key="claim.id">
          {{ claim.text }}
          <em v-if="claim.verifiability === 'internal_policy'" class="trace__tag">
            组织内部规定{{ claim.scope ? `（${claim.scope}）` : '' }}，公开查不到
          </em>
          <em v-else-if="claim.verifiability === 'attributed_statement'" class="trace__tag">
            他人说法
          </em>
          <em v-else-if="claim.verifiability === 'explanation'" class="trace__tag">需要解释</em>
        </li>
      </ol>

      <p class="trace__heading">检查项</p>
      <ul class="trace__list">
        <li v-for="detector in card.detectors" :key="detector.key">
          {{ DETECTOR_LABELS[detector.key] ?? detector.key }} ·
          {{ STATUS_LABELS[detector.status] ?? detector.status }}
          <span v-if="detector.message"> · {{ detector.message }}</span>
        </li>
      </ul>
    </div>
  </CollapsibleCard>
</template>

<style scoped>
.trace {
  padding-top: 4px;
}

.trace__domains {
  margin: 0 0 4px;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.trace__domains li {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 8px;
  padding: 5px 8px;
  border-radius: var(--os-radius-sm);
  background: var(--os-bg-subtle);
  color: var(--os-text-2);
  font-size: 12px;
}

.trace__domains li.is-ok {
  background: #e4f3e8;
}

.trace__domains li.is-empty,
.trace__domains li.is-skipped {
  background: #f8ecd7;
}

.trace__domains li.is-failed {
  background: #f6e3de;
}

.trace__label {
  font-weight: 500;
}

.trace__meta {
  color: var(--os-text-4);
  font-size: 11.5px;
}

.trace__domains em {
  flex-basis: 100%;
  font-style: normal;
  color: var(--os-text-4);
  font-size: 11.5px;
}

.trace__heading {
  margin: 12px 0 6px;
  font-size: 12px;
  color: var(--os-text-4);
}

.trace__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.trace__chip {
  padding: 3px 9px;
  border-radius: 999px;
  background: var(--os-bg-subtle);
  color: var(--os-text-2);
  font-size: 12px;
}

.trace__tag {
  display: inline-block;
  margin-left: 6px;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--os-bg-subtle);
  color: var(--os-text-2);
  font-size: 11px;
  font-style: normal;
  white-space: nowrap;
}

.trace__list {
  margin: 0;
  padding-left: 18px;
  color: var(--os-text-3);
  font-size: 12px;
  line-height: 1.7;
}

.trace__list code {
  color: var(--os-text-2);
}
</style>