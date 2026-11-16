<script setup lang="ts">
import { ref } from 'vue'

defineProps<{
  running: boolean
  model: string
}>()

const emit = defineEmits<{
  (event: 'send', text: string): void
  (event: 'stop'): void
}>()

const draft = ref('')

function submit() {
  const text = draft.value.trim()
  if (!text) return
  emit('send', text)
  draft.value = ''
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault()
    submit()
  }
}
</script>

<template>
  <div class="composer">
    <div class="composer__box">
      <textarea
        v-model="draft"
        class="composer__input"
        rows="1"
        placeholder="输入链接或问题，例如：采集这个 B 站视频的评论 https://www.bilibili.com/video/BV..."
        aria-label="消息输入"
        @keydown="onKeydown"
      />
      <div class="composer__bar">
        <span class="composer__model">模型：{{ model }}</span>
        <div class="composer__actions">
          <button
            v-if="running"
            type="button"
            class="composer__btn composer__btn--stop"
            @click="emit('stop')"
          >
            停止
          </button>
          <button v-else type="button" class="composer__btn" @click="submit">发送</button>
        </div>
      </div>
    </div>
    <p class="composer__hint">Enter 发送，Shift + Enter 换行。所有数据保存在本机。</p>
  </div>
</template>

<style scoped>
.composer {
  padding: var(--space-3) var(--space-6) var(--space-5);
  background: linear-gradient(to top, var(--color-bg) 70%, transparent);
}

.composer__box {
  max-width: 860px;
  margin: 0 auto;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
  box-shadow: var(--shadow-sm);
  padding: var(--space-3);
}

.composer__box:focus-within {
  border-color: var(--color-primary);
}

.composer__input {
  width: 100%;
  border: none;
  outline: none;
  resize: none;
  background: transparent;
  color: var(--color-text);
  font-size: var(--font-sm);
  line-height: 1.6;
  max-height: 160px;
}

.composer__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  margin-top: var(--space-2);
}

.composer__model {
  color: var(--color-text-tertiary);
  font-size: var(--font-xs);
}

.composer__btn {
  border: none;
  border-radius: var(--radius-md);
  background: var(--color-primary);
  color: #fff;
  padding: 6px 16px;
  font-size: var(--font-sm);
  font-weight: 600;
}

.composer__btn--stop {
  background: var(--color-danger);
}

.composer__btn:disabled {
  opacity: 0.5;
}

.composer__hint {
  max-width: 860px;
  margin: var(--space-2) auto 0;
  color: var(--color-text-tertiary);
  font-size: var(--font-xs);
  text-align: center;
}
</style>
