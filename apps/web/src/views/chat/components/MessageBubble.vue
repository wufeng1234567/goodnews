<script setup lang="ts">
import { computed } from 'vue'
import BlockRenderer from './BlockRenderer.vue'
import ReasoningBlock from './ReasoningBlock.vue'
import MarkdownBody from './MarkdownBody.vue'
import ChatAttachmentList from '@/components/ChatAttachmentList.vue'
import CopyButton from '@/components/CopyButton.vue'
import type { UploadedFile } from '@/api/resources'
import type { ChatMessage, ChatMessagePart, UiBlock } from '@/types/agent'

const props = defineProps<{
  message: ChatMessage
}>()

const orderedParts = computed<ChatMessagePart[]>(() => props.message.parts ?? [])

const emit = defineEmits<{
  (event: 'action', actionId: string, block: UiBlock): void
  (event: 'retry'): void
  (event: 'preview', item: UploadedFile): void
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

      <template v-if="message.role === 'user'">
        <p v-if="message.text" class="message-text">{{ message.text }}</p>

        <ChatAttachmentList
          v-if="message.attachments?.length"
          class="message-attachments"
          :attachments="message.attachments"
          align="end"
          size="lg"
          @preview="emit('preview', $event)"
        />
      </template>

      <template v-else>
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
  margin-top: 6px;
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
