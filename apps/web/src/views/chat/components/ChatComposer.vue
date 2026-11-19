<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import OsIcon from '@/components/OsIcon.vue'
import type { ModelProfile } from '@/api/resources'

const props = defineProps<{
  running: boolean
  model: string
  profiles: ModelProfile[]
  activeProfile: string
}>()

const emit = defineEmits<{
  (event: 'send', text: string): void
  (event: 'stop'): void
  (event: 'select-profile', id: string): void
}>()

const draft = ref('')
const textarea = ref<HTMLTextAreaElement | null>(null)
const menuOpen = ref(false)
const menuRoot = ref<HTMLElement | null>(null)

const activeLabel = computed(() => {
  const active = props.profiles.find((profile) => profile.id === props.activeProfile)
  return active?.label ?? (props.model || '选择模型')
})

function toggleMenu() {
  menuOpen.value = !menuOpen.value
}

function onDocumentClick(event: MouseEvent) {
  if (!menuRoot.value?.contains(event.target as Node)) menuOpen.value = false
}

onMounted(() => document.addEventListener('click', onDocumentClick))
onBeforeUnmount(() => document.removeEventListener('click', onDocumentClick))

function pickProfile(profile: ModelProfile) {
  if (!profile.available) return
  menuOpen.value = false
  emit('select-profile', profile.id)
}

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
          <div ref="menuRoot" class="model-select">
            <button
              type="button"
              class="model-trigger"
              :title="`当前模型：${activeLabel}`"
              @click="toggleMenu"
            >
              <span class="model-trigger__label">{{ activeLabel }}</span>
              <span class="model-trigger__caret" aria-hidden="true">▾</span>
            </button>

            <ul v-if="menuOpen" class="model-menu">
              <li v-for="profile in profiles" :key="profile.id">
                <button
                  type="button"
                  class="model-option"
                  :class="{
                    'is-active': profile.id === activeProfile,
                    'is-disabled': !profile.available
                  }"
                  :disabled="!profile.available"
                  @click="pickProfile(profile)"
                >
                  <span class="model-option__label">{{ profile.label }}</span>
                  <span class="model-option__model">{{ profile.model }}</span>
                </button>
              </li>
            </ul>
          </div>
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

.input-bottom-right {
  flex-shrink: 0;
  gap: 6px;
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

.model-select {
  position: relative;

  flex-shrink: 0;
}

.model-trigger {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  padding: 3px 6px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--os-text-3);
  font-size: 12.5px;
  cursor: pointer;
  transition: background 0.15s var(--ds-ease-in-out);
}

.model-trigger:hover {
  background: var(--os-bg-subtle);
}

.model-trigger__label {
  min-width: 0;
  overflow: hidden;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.model-trigger__caret {
  flex-shrink: 0;
  font-size: 10px;
  color: var(--os-text-4);
}

.model-menu {
  position: absolute;
  right: 0;
  bottom: calc(100% + 6px);
  left: auto;
  z-index: 20;
  width: 240px;
  margin: 0;
  padding: 4px;
  list-style: none;
  background: var(--gn-card);
  border: 1px solid var(--os-border);
  border-radius: 12px;
  box-shadow: 0 8px 24px rgb(0 0 0 / 8%);
}

.model-option {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  padding: 7px 9px;
  border: none;
  border-radius: 8px;
  background: transparent;
  text-align: left;
  cursor: pointer;
}

.model-option:hover {
  background: var(--os-bg-subtle);
}

.model-option.is-active {
  background: var(--os-bg-subtle);
}

.model-option.is-disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.model-option__label {
  color: var(--os-text);
  font-size: 12.5px;
}

.model-option__model {
  color: var(--os-text-4);
  font-size: 11px;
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
