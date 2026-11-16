<script setup lang="ts">
import BlockRenderer from './BlockRenderer.vue'
import type { ChatMessage, UiBlock } from '@/types/agent'

defineProps<{
  message: ChatMessage
}>()

const emit = defineEmits<{
  (event: 'action', actionId: string, block: UiBlock): void
}>()
</script>

<template>
  <article class="msg" :class="`msg--${message.role}`">
    <div class="msg__avatar" aria-hidden="true">
      {{ message.role === 'user' ? '你' : 'GN' }}
    </div>
    <div class="msg__body">
      <p v-if="message.text" class="msg__text">{{ message.text }}</p>

      <details v-if="message.tools.length > 0" class="msg__tools">
        <summary>工具调用 {{ message.tools.length }} 次</summary>
        <ul>
          <li v-for="(tool, index) in message.tools" :key="index">
            <code>{{ tool.name }}</code>
            <span v-if="tool.ok !== null" class="msg__tool-state">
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

      <div v-if="message.error" class="msg__error" role="alert">
        <strong>{{ message.error.code }}</strong>
        <span>{{ message.error.message }}</span>
        <em>{{ message.error.suggestion }}</em>
      </div>
    </div>
  </article>
</template>

<style scoped>
.msg {
  display: flex;
  gap: var(--space-3);
  max-width: 860px;
  margin: 0 auto;
  padding: var(--space-3) var(--space-6);
}

.msg--user {
  flex-direction: row-reverse;
}

.msg__avatar {
  flex: 0 0 32px;
  height: 32px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  background: var(--color-surface-alt);
  color: var(--color-text-secondary);
  font-size: var(--font-xs);
  font-weight: 600;
}

.msg--user .msg__avatar {
  background: var(--color-primary-weak);
  color: var(--color-primary);
}

.msg__body {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.msg__text {
  margin: 0;
  white-space: pre-wrap;
  line-height: 1.7;
}

.msg--user .msg__text {
  justify-self: end;
  padding: var(--space-3) var(--space-4);
  border-radius: var(--radius-md);
  background: var(--color-primary-weak);
}

.msg__tools {
  font-size: var(--font-xs);
  color: var(--color-text-secondary);
}

.msg__tools summary {
  cursor: pointer;
}

.msg__tools ul {
  margin: var(--space-2) 0 0;
  padding-left: var(--space-4);
}

.msg__tools li {
  margin-bottom: var(--space-1);
}

.msg__tools code {
  color: var(--color-primary);
}

.msg__tool-state {
  margin-left: var(--space-2);
}

.msg__tools p {
  margin: 2px 0 0;
  color: var(--color-text-tertiary);
}

.msg__error {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: var(--space-3);
  border-radius: var(--radius-md);
  border: 1px solid color-mix(in srgb, var(--color-danger) 35%, transparent);
  background: color-mix(in srgb, var(--color-danger) 8%, transparent);
  color: var(--color-danger);
  font-size: var(--font-sm);
}

.msg__error em {
  color: var(--color-text-secondary);
  font-style: normal;
  font-size: var(--font-xs);
}
</style>
