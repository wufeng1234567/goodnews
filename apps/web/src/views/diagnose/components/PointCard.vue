<script setup lang="ts">
import { computed } from 'vue'
import CopyButton from '@/components/CopyButton.vue'
import {
  DIAGNOSIS_IDENTITY_LABELS,
  DIAGNOSIS_RELATION_LABELS,
  type DiagnosisPoint
} from '@/api/resources'

const props = defineProps<{
  point: DiagnosisPoint
  feedback?: 'confirmed' | 'false_positive'
}>()

const selfCheckUrl = computed(
  () => `https://www.bing.com/search?q=${encodeURIComponent(props.point.summary)}`
)

const emit = defineEmits<{
  (event: 'feedback', verdict: 'confirmed' | 'false_positive'): void
}>()

function formatTime(value: string | null): string {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString()
}
</script>

<template>
  <article class="point">
    <header class="point__head">
      <span class="point__identity">{{ DIAGNOSIS_IDENTITY_LABELS[point.sourceIdentity] }}</span>
      <span class="point__relation" :class="`is-${point.relation}`">
        {{ DIAGNOSIS_RELATION_LABELS[point.relation] }}
      </span>
      <span
        v-if="Number.isInteger(point.claimIndex) && (point.claimIndex ?? -1) >= 0"
        class="point__claim"
      >
        陈述 #{{ (point.claimIndex ?? 0) + 1 }}
      </span>
      <span
        v-if="point.reviewBlockers && point.reviewBlockers.length > 0"
        class="point__blocker"
        :title="point.reviewBlockers.join('；')"
      >
        专家阻断 {{ point.reviewBlockers.length }}
      </span>
      <a
        class="point__self-check"
        :href="selfCheckUrl"
        target="_blank"
        rel="noopener noreferrer"
        title="用这条观点去搜索引擎自查"
      >
        自查
      </a>
    </header>

    <p class="point__summary">{{ point.summary }}</p>
    <p v-if="point.excerpt" class="point__excerpt">{{ point.excerpt }}</p>

    <footer class="point__foot">
      <a :href="point.url" target="_blank" rel="noopener noreferrer">{{ point.sourceName }}</a>
      <span v-if="point.publishedAt" class="point__time">{{ formatTime(point.publishedAt) }}</span>
      <CopyButton :text="`${point.summary}\n${point.sourceName} ${point.url}`" label="复制观点" />
      <em v-if="feedback">{{ feedback === 'confirmed' ? '已确认' : '已标记误报' }}</em>
      <template v-else>
        <button type="button" title="确认这条观点" @click="emit('feedback', 'confirmed')">
          确认
        </button>
        <button type="button" title="标记为误报" @click="emit('feedback', 'false_positive')">
          误报
        </button>
      </template>
    </footer>
  </article>
</template>

<style scoped>
.point {
  padding: 12px 14px;
  border: 1px solid var(--os-border-soft);
  border-radius: var(--os-radius-sm);
  background: #fffdf8;
}

.point + .point {
  margin-top: 8px;
}

.point__head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
}

.point__identity {
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--gn-accent-soft);
  color: var(--os-primary);
  font-size: 11px;
}

.point__relation {
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--os-bg-subtle);
  color: var(--os-text-3);
  font-size: 11px;
}

.point__relation.is-supports {
  background: #e4f3e8;
  color: #2f6b3a;
}

.point__relation.is-refutes {
  background: #f6e3de;
  color: #b8422d;
}

.point__blocker {
  padding: 1px 7px;
  border-radius: 999px;
  background: #f6e3de;
  color: #b8422d;
  font-size: 11px;
  cursor: help;
}

.point__self-check {
  margin-left: auto;
  color: var(--os-text-4);
  font-size: 11.5px;
  text-decoration: none;
}

.point__claim {
  color: var(--os-text-4);
  font-size: 11px;
}

.point__self-check:hover {
  color: var(--os-primary);
}

.point__summary {
  margin: 0 0 4px;
  font-size: 13.5px;
  line-height: 1.6;
  color: var(--os-text);
}

.point__excerpt {
  margin: 0 0 8px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--os-text-3);
}

.point__foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  font-size: 12px;
}

.point__foot a {
  color: var(--os-primary);
  text-decoration: none;
}

.point__foot a:hover {
  text-decoration: underline;
}

.point__time,
.point__foot em {
  color: var(--os-text-4);
  font-size: 11px;
  font-style: normal;
}

.point__foot button {
  padding: 2px 6px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--os-text-4);
  font-size: 11px;
  cursor: pointer;
}

.point__foot button:hover {
  background: var(--os-bg-hover);
  color: var(--os-text-2);
}
</style>