<script setup lang="ts">
import BlockRenderer from './BlockRenderer.vue'
import ReasoningBlock from './ReasoningBlock.vue'
import MarkdownBody from './MarkdownBody.vue'
import CopyButton from '@/components/CopyButton.vue'
import type { ChatMessage, UiBlock } from '@/types/agent'

defineProps<{
  message: ChatMessage
}>()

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
      <MarkdownBody v-if="message.role === 'assistant' && message.text" :content="message.text" />
      <p v-else-if="message.text" class="message-text">{{ message.text }}</p>

      <details v-if="message.tools.length > 0" class="msg-tools">
        <summary>工具调用 {{ message.tools.length }} 次</summary>
        <ul>
          <li v-for="(tool, index) in message.tools" :key="index">
            <code>{{ tool.name }}</code>
            <span v-if="tool.ok !== null" class="msg-tool-state">
              {{ tool.ok ? '成功' : '失败' }}
            </span>
            <p v-if="tool.summary">{{ tool.summary }}</p>
          </li>
        </ul>
      </details>

      <BlockRenderer
        v-for="(block, index) in message.blocks"
        :key="index"
        :block="block"
        @action="(actionId, target) => emit('action', actionId, target)"
      />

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
