<script setup lang="ts">
import { nextTick, ref } from 'vue'
import OsIcon from '@/components/OsIcon.vue'

const props = defineProps<{
  running: boolean
  model: string
}>()

const emit = defineEmits<{
  (event: 'send', text: string): void
  (event: 'stop'): void
}>()

const draft = ref('')
const textarea = ref<HTMLTextAreaElement | null>(null)

function resize() {
  const el = textarea.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${Math.min(el.scrollHeight, 120)}px`
}

function submit() {
  const text = draft.value.trim()
  if (!text || props.running) return
  emit('send', text)
  draft.value = ''
  void nextTick(() => {
    resize()
    textarea.value?.focus()
  })
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault()
    submit()
  }
}

function clearDraft() {
  draft.value = ''
  void nextTick(resize)
}
</script>

<template>
  <div class="chat-input-area">
    <div class="input-box">
      <textarea
        ref="textarea"
        v-model="draft"
        class="chat-textarea"
        rows="1"
        placeholder="把你的链接交给我，或者直接问一个问题…（Enter 发送，Shift + Enter 换行）"
        aria-label="消息输入"
        @input="resize"
        @keydown="onKeydown"
      />

      <div class="input-bottom">
        <div class="input-bottom-left">
          <button
            v-if="draft.length > 0"
            type="button"
            class="toolbar-btn"
            title="清空输入"
            @click="clearDraft"
          >
            <OsIcon name="x" :size="15" />
          </button>
          <span class="input-hint">Enter 发送 · Shift + Enter 换行</span>
        </div>

        <div class="input-bottom-right">
          <span v-if="props.model" class="model-name" :title="`当前模型：${props.model}`">
            {{ props.model }}
          </span>
          <button
            v-if="props.running"
            type="button"
            class="send-btn stop-btn"
            title="停止生成"
            @click="emit('stop')"
          >
            <OsIcon name="stop" :size="14" />
          </button>
          <button
            v-else
            type="button"
            class="send-btn"
            :disabled="!draft.trim()"
            title="发送"
            @click="submit"
          >
            <OsIcon name="send" :size="15" />
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.chat-input-area {
  position: relative;
  flex-shrink: 0;
  padding: 6px 20px 18px;
  background: transparent;
}

.input-box {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 820px;
  margin: 0 auto;
  padding: 12px 14px 8px;
  background: var(--gn-card);
  border: 1px solid var(--os-border);
  border-radius: 20px;
  transition: border-color 0.2s var(--ds-ease-in-out);
}

.input-box:hover {
  border-color: var(--os-border-strong);
}

.input-box:focus-within {
  border-color: var(--dsw-static-neutral-bluish-400);
}

.chat-textarea {
  width: 100%;
  min-height: 44px;
  max-height: 120px;
  padding: 4px 2px;
  border: none;
  outline: none;
  background: transparent;
  color: var(--os-text);
  font-size: 14.5px;
  line-height: 1.6;
  font-family: inherit;
  resize: none;
  overflow-y: auto;
}

.chat-textarea::placeholder {
  color: var(--os-text-4);
  font-size: 14px;
}

.input-bottom {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 2px;
  min-height: 34px;
}

.input-bottom-left,
.input-bottom-right {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.toolbar-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: none;
  border-radius: var(--os-radius-sm);
  background: transparent;
  color: var(--os-text-3);
  transition:
    background-color 0.15s ease,
    color 0.15s ease;
}

.toolbar-btn:hover {
  background: var(--os-bg-hover);
  color: var(--os-text);
}

.input-hint {
  color: var(--os-text-4);
  font-size: 11.5px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.model-name {
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--os-text-3);
  font-size: 12.5px;
}

.send-btn {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: none;
  border-radius: 10px;
  background: var(--os-primary);
  color: #fff;
  transition:
    background-color 0.2s ease,
    color 0.2s ease,
    transform 0.2s ease;
}

.send-btn:hover:not(:disabled) {
  background: var(--os-primary-hover);
}

.send-btn:active:not(:disabled) {
  transform: scale(0.95);
}

.send-btn:disabled {
  background: var(--dsw-static-neutral-bluish-75);
  color: var(--dsw-static-neutral-bluish-300);
  cursor: not-allowed;
}

.stop-btn {
  background: var(--dsw-static-red-50);
  color: var(--os-danger);
}

.stop-btn:hover {
  background: var(--os-danger);
  color: #fff;
}

@media (max-width: 720px) {
  .chat-input-area {
    padding: 6px 12px 12px;
  }

  .input-hint {
    display: none;
  }
}
</style>
