<script setup lang="ts">
import CollapsibleCard from '@/components/CollapsibleCard.vue'

type WikiEntry = {
  source: 'wikipedia' | 'baidu'
  title: string
  summary: string
  url: string
  status: 'ok' | 'empty' | 'failed' | 'timeout'
  message: string | null
}

const props = defineProps<{
  payload: Record<string, unknown>
}>()

function entries(): WikiEntry[] {
  return (props.payload.entries as WikiEntry[] | undefined) ?? []
}

function sourceLabel(source: 'wikipedia' | 'baidu'): string {
  return source === 'wikipedia' ? '维基百科' : '百度百科'
}

function okCount(): number {
  return entries().filter((entry) => entry.status === 'ok').length
}
</script>

<template>
  <CollapsibleCard title="百科词条" :subtitle="`${okCount()} 条可用`" :default-open="true">
    <div class="wiki">
      <p class="wiki__note">百科内容由网友共同编辑，仅作背景参考，不作为一手来源。</p>
      <article v-for="entry in entries()" :key="entry.source" class="wiki__item">
        <header class="wiki__head">
          <strong>{{ entry.title }}</strong>
          <span class="wiki__source">{{ sourceLabel(entry.source) }}</span>
          <span v-if="entry.status !== 'ok'" class="wiki__state">{{ entry.message }}</span>
        </header>
        <p v-if="entry.summary" class="wiki__summary">{{ entry.summary }}</p>
        <a class="wiki__link" :href="entry.url" target="_blank" rel="noopener noreferrer">
          查看词条
        </a>
      </article>
    </div>
  </CollapsibleCard>
</template>

<style scoped>
.wiki {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.wiki__note {
  margin: 0;
  color: var(--color-text-tertiary);
  font-size: var(--font-xs);
}

.wiki__item {
  padding: 10px 12px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
}

.wiki__head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 8px;
}

.wiki__head strong {
  font-size: var(--font-sm);
  color: var(--color-text);
}

.wiki__source {
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--color-surface-alt);
  color: var(--color-text-secondary);
  font-size: 11px;
}

.wiki__state {
  color: #9a5b14;
  font-size: 11.5px;
}

.wiki__summary {
  margin: 6px 0 0;
  color: var(--color-text-secondary);
  font-size: var(--font-sm);
  line-height: 1.7;
  white-space: pre-wrap;
}

.wiki__link {
  display: inline-block;
  margin-top: 6px;
  color: var(--color-primary);
  font-size: var(--font-xs);
}
</style>