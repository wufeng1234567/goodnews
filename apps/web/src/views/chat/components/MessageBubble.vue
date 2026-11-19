<script setup lang="ts">
import { computed, ref } from 'vue'
import BlockRenderer from './BlockRenderer.vue'
import ReasoningBlock from './ReasoningBlock.vue'
import MarkdownBody from './MarkdownBody.vue'
import ImagePreview from '@/components/ImagePreview.vue'
import CopyButton from '@/components/CopyButton.vue'
import type { ChatMessage, ChatMessagePart, UiBlock } from '@/types/agent'

const props = defineProps<{
  message: ChatMessage
}>()

const orderedParts = computed<ChatMessagePart[]>(() => props.message.parts ?? [])
const previewSrc = ref('')
const previewOpen = ref(false)

function openPreview(url: string) {
  previewSrc.value = url
  previewOpen.value = true
}

const emit = defineEmits<{
  (event: 'action', actionId: string, block: UiBlock): void
  (event: 'retry'): void
}>()
</script>

<template>
  <article class="message" :class="`message--${message.role}`">
    <div class="message-content">
      <ReasoningBlock
        v-if="message.reasoning"
        :content="message.reasoning"
        :secs="message.reasoningSecs"
      />

      <p v-if="message.role === 'user' && message.text" class="message-text">{{ message.text }}</p>

      <div
        v-if="message.role === 'user' && message.attachments?.length"
        class="message-attachments"
      >
        <template v-for="item in message.attachments" :key="item.id">
          <img
            v-if="item.kind === 'image'"
            :src="item.url"
            :alt="item.name"
            @click="openPreview(item.url)"
          />
          <div v-else class="message-attachment-doc">
            <span>{{ item.docKind ?? '文档' }}</span>
            <strong>{{ item.name }}</strong>
          </div>
        </template>
      </div>

      <template v-else-if="message.role === 'assistant'">
        <details v-if="message.tools.length > 0" class="msg-tools">
          <summary>工具调用 {{ message.tools.length }} 次</summary>
          <ul>
            <li v-for="(tool, index) in message.tools" :key="index">
              <code :title="tool.name">{{ tool.label ?? tool.name }}</code>
              <span v-if="tool.ok !== null" class="msg-tool-state">
                {{ tool.ok ? '成功' : '失败' }}
              </span>
              <p v-if="tool.summary">{{ tool.summary }}</p>
            </li>
          </ul>
        </details>

        <template v-if="orderedParts.length > 0">
          <template v-for="(part, index) in orderedParts" :key="index">
            <MarkdownBody v-if="part.kind === 'text'" :content="part.text" />
            <BlockRenderer
              v-else
              :block="part.block"
              @action="(actionId, target) => emit('action', actionId, target)"
            />
          </template>
        </template>

        <template v-else>
          <MarkdownBody v-if="message.text" :content="message.text" />
          <BlockRenderer
            v-for="(block, index) in message.blocks"
            :key="index"
            :block="block"
            @action="(actionId, target) => emit('action', actionId, target)"
          />
        </template>
      </template>

      <div v-if="message.error" class="msg-error" role="alert">
        <strong>{{ message.error.code }}</strong>
        <span>{{ message.error.message }}</span>
        <em>{{ message.error.suggestion }}</em>
        <button
          v-if="message.role === 'assistant'"
          type="button"
          class="msg-retry"
          @click="emit('retry')"
        >
          重试
        </button>
      </div>
    </div>

    <div v-if="message.text" class="message-actions">
      <CopyButton :text="message.text" label="复制" />
    </div>

    <ImagePreview :src="previewSrc" :open="previewOpen" @close="previewOpen = false" />
  </article>
</template>

<style scoped>
.message {
  position: relative;
  width: 100%;
  max-width: 820px;
  margin: 0 auto 18px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
}

.message--user {
  align-items: flex-end;
}

.message-attachments {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
  margin-top: 6px;
}

.message-attachments img {
  width: 120px;
  height: 120px;
  object-fit: cover;
  border: 1px solid var(--os-border);
  border-radius: 10px;
  cursor: zoom-in;
}

.message-attachment-doc {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 140px;
  padding: 8px 10px;
  border: 1px solid var(--os-border);
  border-radius: 10px;
  background: var(--os-bg-subtle);
}

.message-attachment-doc span {
  color: var(--os-text-4);
  font-size: 10.5px;
  text-transform: uppercase;
}

.message-attachment-doc strong {
  overflow: hidden;
  color: var(--os-text-2);
  font-size: 11.5px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.message--assistant {
  align-items: flex-start;
}

.message-content {
  min-width: 0;
  max-width: 100%;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--os-text);
}

.message--user .message-content {
  width: fit-content;
  min-width: 96px;
  max-width: 78%;
  padding: 10px 14px 8px;
  border-radius: 14px;
  background: var(--os-bg-bubble);
}

.message-actions {
  display: flex;
  margin-top: 2px;
  opacity: 0;
  transition: opacity 0.2s ease;
}

.message:hover .message-actions,
.message:focus-within .message-actions {
  opacity: 1;
}

@media (hover: none) {
  .message-actions {
    opacity: 1;
  }
}

.message-text {
  margin: 0;
  line-height: 1.75;
  font-size: 14.5px;
  white-space: pre-wrap;
  word-wrap: break-word;
  overflow-wrap: break-word;
}

.msg-tools {
  margin: 4px 0 10px;
  font-size: 12px;
  color: var(--os-text-3);
}

.msg-tools summary {
  cursor: pointer;
  color: var(--os-text-4);
}

.msg-tools ul {
  margin: 6px 0 0;
  padding-left: 16px;
}

.msg-tools li {
  margin-bottom: 4px;
}

.msg-tools code {
  color: var(--os-accent);
  font-family: var(--os-font-code);
  font-size: 11.5px;
}

.msg-tool-state {
  margin-left: 6px;
}

.msg-tools p {
  margin: 2px 0 0;
  color: var(--os-text-4);
}

.msg-error {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-top: 8px;
  padding: 10px 12px;
  border-radius: var(--os-radius-sm);
  border: 1px solid color-mix(in srgb, var(--os-danger) 28%, transparent);
  background: var(--dsw-static-red-50);
  color: var(--os-danger);
  font-size: 13px;
}

.msg-error em {
  color: var(--os-text-3);
  font-style: normal;
  font-size: 12px;
}
</style>
