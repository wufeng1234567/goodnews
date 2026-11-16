<script setup lang="ts">
import { computed } from 'vue'
import { renderMarkdown } from '@/utils/markdown'

const props = defineProps<{
  content: string
}>()

const html = computed(() => renderMarkdown(props.content))
</script>

<template>
  <!-- v-html 内容已经过 DOMPurify 白名单清洗，禁止直接渲染未清洗文本 -->
  <div class="markdown-body" v-html="html" />
</template>

<style scoped>
.markdown-body {
  font-size: 14.5px;
  line-height: 1.78;
  color: var(--os-text);
  word-break: break-word;
  overflow-wrap: anywhere;
}

.markdown-body :deep(> *:first-child) {
  margin-top: 0;
}

.markdown-body :deep(> *:last-child) {
  margin-bottom: 0;
}

.markdown-body :deep(p) {
  margin: 0 0 10px;
}

.markdown-body :deep(h1),
.markdown-body :deep(h2),
.markdown-body :deep(h3),
.markdown-body :deep(h4) {
  margin: 16px 0 8px;
  font-weight: 600;
  line-height: 1.4;
  letter-spacing: -0.01em;
}

.markdown-body :deep(h1) {
  font-size: 19px;
}

.markdown-body :deep(h2) {
  font-size: 17px;
}

.markdown-body :deep(h3) {
  font-size: 15.5px;
}

.markdown-body :deep(h4) {
  font-size: 14.5px;
}

.markdown-body :deep(ul),
.markdown-body :deep(ol) {
  margin: 0 0 10px;
  padding-left: 22px;
}

.markdown-body :deep(li) {
  margin: 3px 0;
}

.markdown-body :deep(li > p) {
  margin: 0;
}

.markdown-body :deep(a) {
  color: var(--os-accent);
  text-decoration: none;
  border-bottom: 1px solid color-mix(in srgb, var(--os-accent) 35%, transparent);
}

.markdown-body :deep(a:hover) {
  border-bottom-color: var(--os-accent);
}

.markdown-body :deep(strong) {
  font-weight: 600;
  color: var(--os-text);
}

.markdown-body :deep(em) {
  font-style: italic;
}

.markdown-body :deep(del) {
  color: var(--os-text-3);
}

.markdown-body :deep(code) {
  padding: 1px 5px;
  border-radius: 5px;
  background: var(--gn-paper-deep);
  font-family: var(--os-font-code);
  font-size: 12.5px;
  color: var(--os-text);
}

.markdown-body :deep(pre) {
  margin: 10px 0;
  padding: 12px 14px;
  border: 1px solid var(--os-border-soft);
  border-radius: var(--radius-sm);
  background: #1f1c18;
  overflow-x: auto;
}

.markdown-body :deep(pre code) {
  padding: 0;
  background: transparent;
  color: #f5efe3;
  font-size: 12.5px;
  line-height: 1.65;
}

.markdown-body :deep(blockquote) {
  margin: 10px 0;
  padding: 6px 12px;
  border-left: 3px solid var(--gn-accent-soft);
  color: var(--os-text-2);
  background: color-mix(in srgb, var(--gn-paper) 60%, transparent);
  border-radius: 0 var(--radius-sm) var(--radius-sm) 0;
}

.markdown-body :deep(blockquote p) {
  margin: 0;
}

.markdown-body :deep(hr) {
  margin: 16px 0;
  border: none;
  border-top: 1px solid var(--os-border);
}

.markdown-body :deep(table) {
  width: 100%;
  margin: 10px 0;
  border-collapse: collapse;
  font-size: 13px;
}

.markdown-body :deep(th),
.markdown-body :deep(td) {
  padding: 6px 10px;
  border: 1px solid var(--os-border);
  text-align: left;
  vertical-align: top;
}

.markdown-body :deep(th) {
  background: var(--gn-paper);
  font-weight: 600;
}

.markdown-body :deep(img) {
  max-width: 100%;
  border-radius: var(--radius-sm);
}
</style>