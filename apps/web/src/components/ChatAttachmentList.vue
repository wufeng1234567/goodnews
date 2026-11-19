<script setup lang="ts">
import type { UploadedFile } from '@/api/resources'

withDefaults(
  defineProps<{
    attachments: UploadedFile[]
    removable?: boolean
    align?: 'start' | 'end'
    size?: 'sm' | 'lg'
  }>(),
  {
    removable: false,
    align: 'start',
    size: 'sm'
  }
)

const emit = defineEmits<{
  (event: 'remove', item: UploadedFile, index: number): void
  (event: 'preview', item: UploadedFile): void
}>()

const DOC_KIND_LABELS: Record<string, string> = {
  pdf: 'PDF',
  docx: 'DOCX',
  markdown: 'MD',
  text: 'TXT'
}

function docKindLabel(kind?: string): string {
  if (!kind) return '文档'
  return DOC_KIND_LABELS[kind] ?? kind
}
</script>

<template>
  <div class="attachments" :class="[`is-size-${size}`, { 'is-end': align === 'end' }]">
    <div v-for="(item, index) in attachments" :key="item.id" class="attachment">
      <img
        v-if="item.kind === 'image'"
        :src="item.url"
        :alt="item.name"
        role="button"
        tabindex="0"
        @click="emit('preview', item)"
        @keydown.enter.prevent="emit('preview', item)"
        @keydown.space.prevent="emit('preview', item)"
      />
      <div v-else class="attachment__doc" :title="item.name">
        <span class="attachment__doc-kind">{{ docKindLabel(item.docKind) }}</span>
        <span class="attachment__doc-name">{{ item.name }}</span>
      </div>

      <button
        v-if="removable"
        type="button"
        class="attachment__remove"
        :aria-label="`移除 ${item.name}`"
        @click="emit('remove', item, index)"
      >
        ✕
      </button>
    </div>
  </div>
</template>

<style scoped>
.attachments {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.attachments.is-end {
  justify-content: flex-end;
}

.attachment {
  position: relative;
}

.attachment img {
  width: 64px;
  height: 64px;
  object-fit: cover;
  border: 1px solid var(--os-border);
  border-radius: 10px;
  cursor: zoom-in;
}

.attachment img:focus-visible {
  outline: 2px solid var(--os-accent);
  outline-offset: 2px;
}

.attachments.is-size-lg {
  gap: 6px;
}

.attachments.is-size-lg .attachment img {
  width: 120px;
  height: 120px;
}

.attachment__doc {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
  width: 120px;
  height: 64px;
  padding: 6px 8px;
  border: 1px solid var(--os-border);
  border-radius: 10px;
  background: var(--os-bg-subtle);
}

.attachments.is-size-lg .attachment__doc {
  width: 140px;
  height: auto;
  padding: 8px 10px;
}

.attachment__doc-kind {
  color: var(--os-text-4);
  font-size: 10.5px;
  text-transform: uppercase;
}

.attachment__doc-name {
  overflow: hidden;
  color: var(--os-text-2);
  font-size: 11.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.attachment__remove {
  position: absolute;
  top: -6px;
  right: -6px;
  width: 18px;
  height: 18px;
  border: none;
  border-radius: 999px;
  background: rgb(0 0 0 / 62%);
  color: #fff;
  font-size: 10px;
  line-height: 1;
  cursor: pointer;
}
</style>