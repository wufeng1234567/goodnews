<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import OsIcon from '@/components/OsIcon.vue'
import ImagePreview from '@/components/ImagePreview.vue'
import { uploadFile, type ModelProfile, type UploadedFile } from '@/api/resources'

const props = defineProps<{
  running: boolean
  model: string
  profiles: ModelProfile[]
  activeProfile: string
}>()

const emit = defineEmits<{
  (event: 'send', text: string, attachments: UploadedFile[]): void
  (event: 'stop'): void
  (event: 'select-profile', id: string): void
}>()

const draft = ref('')
const textarea = ref<HTMLTextAreaElement | null>(null)
const menuOpen = ref(false)
const menuRoot = ref<HTMLElement | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)
const attachments = ref<UploadedFile[]>([])
const uploading = ref(false)
const previewOpen = ref(false)
const previewIndex = ref(0)

const activeLabel = computed(() => {
  const active = props.profiles.find((profile) => profile.id === props.activeProfile)
  return active?.label ?? (props.model || '选择模型')
})

const previewSrc = computed(() => attachments.value[previewIndex.value]?.url ?? '')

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

async function addFiles(files: File[]) {
  const filesToUpload = files.filter(
    (file) => file.type.startsWith('image/') || /\.(pdf|docx|md|markdown|txt)$/i.test(file.name)
  )
  if (filesToUpload.length === 0) return

  uploading.value = true
  try {
    for (const file of filesToUpload) {
      attachments.value.push(await uploadFile(file))
    }
  } finally {
    uploading.value = false
  }
}

function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  void addFiles(Array.from(input.files ?? []))
  input.value = ''
}

function onPaste(event: ClipboardEvent) {
  const files = Array.from(event.clipboardData?.files ?? []).filter((file) =>
    file.type.startsWith('image/')
  )
  if (files.length === 0) return

  event.preventDefault()
  void addFiles(files)
}

function removeAttachment(index: number) {
  attachments.value.splice(index, 1)
}

function openPreview(index: number) {
  previewIndex.value = index
  previewOpen.value = true
}

function submit() {
  const text = draft.value.trim()
  if ((!text && attachments.value.length === 0) || props.running || uploading.value) return

  emit('send', text, [...attachments.value])
  draft.value = ''
  attachments.value = []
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
        @paste="onPaste"
      />

      <div v-if="attachments.length > 0" class="attachments">
        <div v-for="(item, index) in attachments" :key="item.id" class="attachment">
          <img
            v-if="item.kind === 'image'"
            :src="item.url"
            :alt="item.name"
            @click="openPreview(index)"
          />
          <div v-else class="attachment__doc" :title="item.name">
            <span class="attachment__doc-kind">{{ item.docKind ?? '文档' }}</span>
            <span class="attachment__doc-name">{{ item.name }}</span>
          </div>
          <button
            type="button"
            class="attachment__remove"
            :aria-label="`移除 ${item.name}`"
            @click="removeAttachment(index)"
          >
            ✕
          </button>
        </div>
        <span v-if="uploading" class="attachments__hint">文件上传中…</span>
      </div>

      <div class="input-bottom">
        <div class="input-bottom-left">
          <button type="button" class="toolbar-btn" title="上传图片" @click="fileInput?.click()">
            <OsIcon name="paperclip" :size="15" />
          </button>
          <input
            ref="fileInput"
            type="file"
            accept="image/*,.pdf,.docx,.md,.markdown,.txt"
            multiple
            class="file-input"
            @change="onFileChange"
          />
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
            :disabled="(!draft.trim() && attachments.length === 0) || uploading"
            title="发送"
            @click="submit"
          >
            <OsIcon name="send" :size="15" />
          </button>
        </div>
      </div>
    </div>

    <ImagePreview :src="previewSrc" :open="previewOpen" @close="previewOpen = false" />
  </div>
</template>

<style scoped>
.attachments {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px 2px 2px;
}

.attachments__hint {
  align-self: center;
  color: var(--os-text-4);
  font-size: 11.5px;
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

.file-input {
  display: none;
}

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
