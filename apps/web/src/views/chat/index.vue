<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import MessageBubble from './components/MessageBubble.vue'
import ChatComposer from './components/ChatComposer.vue'
import OsIcon from '@/components/OsIcon.vue'
import ImagePreview from '@/components/ImagePreview.vue'
import { useAgentChat } from '@/composables/useAgentChat'
import { useImagePreview } from '@/composables/useImagePreview'
import { alertAction } from '@/composables/useDialog'
import {
  activateModelProfile,
  createExport,
  downloadUrl,
  getExport,
  getModelConfig,
  getModelProfiles,
  type ModelProfile,
  type UploadedFile
} from '@/api/resources'
import type { UiBlock } from '@/types/agent'

const {
  messages,
  running,
  stage,
  elapsed,
  sessionId,
  hasMessages,
  send,
  stop,
  reset,
  loadSession,
  retry
} = useAgentChat()
const scroller = ref<HTMLElement | null>(null)
const modelName = ref('')
const profiles = ref<ModelProfile[]>([])
const activeProfile = ref<'local' | 'deepseek' | 'custom'>('custom')
const { previewSrc, previewOpen, openPreview, closePreview } = useImagePreview()

async function loadProfiles() {
  try {
    const result = await getModelProfiles()
    profiles.value = result.profiles
    activeProfile.value = result.active
  } catch {
    profiles.value = []
  }
}

async function handleSelectProfile(id: string) {
  const previousProfile = activeProfile.value
  const previousModel = modelName.value
  const selected = profiles.value.find((item) => item.id === id)

  if (selected) {
    activeProfile.value = selected.id
    modelName.value = selected.model
  }

  try {
    const result = await activateModelProfile(id)
    profiles.value = result.profiles
    activeProfile.value = result.active
  } catch {
    activeProfile.value = previousProfile
    modelName.value = previousModel
  }
}

const suggestions = [
  { title: '今天都有什么科技热点，帮我找找来源原文。' },
  { title: '帮我查查“四天工作制试点”的原始出处和官方通报。' },
  { title: '评价：“每天喝三杯咖啡能延寿十年”。' },
  { title: '怎么判断“某明星去世”这类消息到底可不可信？' }
]

const order = ref(0)

const visibleSuggestions = computed(() => {
  const items = suggestions
  const start = order.value % items.length
  return [...items.slice(start), ...items.slice(0, start)]
})

function rotateSuggestions() {
  order.value = (order.value + 1) % suggestions.length
}

async function scrollToBottom() {
  await nextTick()
  const element = scroller.value
  if (element) element.scrollTop = element.scrollHeight
}

async function handleSend(text: string, attachments: UploadedFile[] = []) {
  await send(text, attachments)
  await scrollToBottom()
  window.dispatchEvent(new CustomEvent('goodnews:session-updated'))
}

function onSuggestion(text: string) {
  void handleSend(text)
}

function onNewChat() {
  reset()
}

async function handleAction(actionId: string, block: UiBlock) {
  try {
    if (actionId === 'download') {
      const exportId = String(block.payload.exportId ?? '')
      if (exportId) window.open(downloadUrl(exportId), '_blank')
      return
    }

    if (actionId === 'export_md' || actionId === 'export_xlsx') {
      const contentId = String(block.payload.contentId ?? '')
      const format = actionId === 'export_xlsx' ? 'xlsx' : 'md'
      if (!contentId) {
        await handleSend(`导出 ${format === 'xlsx' ? 'Excel' : 'Markdown'} 报告`)
        return
      }

      const created = await createExport({ targetType: 'content', targetId: contentId, format })
      for (let attempt = 0; attempt < 20; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 400))
        const view = await getExport(created.id)
        if (view.status === 'completed') {
          window.open(downloadUrl(created.id), '_blank')
          return
        }
        if (view.status === 'failed') {
          await alertAction({ title: '导出失败', description: view.error ?? '未知错误' })
          return
        }
      }
    }
  } catch (error) {
    await alertAction({
      title: '操作失败',
      description: error instanceof Error ? error.message : '请稍后重试'
    })
  }
}

async function onSwitchSession(event: Event): Promise<void> {
  const detail = (event as CustomEvent<{ id?: string }>).detail
  if (!detail?.id) return
  try {
    await loadSession(detail.id)
    await scrollToBottom()
  } catch {
    // 会话加载失败时保留当前视图
  }
}

onMounted(async () => {
  window.addEventListener('goodnews:new-chat', onNewChat)
  window.addEventListener('goodnews:switch-session', onSwitchSession)
  void loadProfiles()
  try {
    const config = await getModelConfig()
    modelName.value = config.model
  } catch {
    modelName.value = ''
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('goodnews:new-chat', onNewChat)
  window.removeEventListener('goodnews:switch-session', onSwitchSession)
})
</script>

<template>
  <section class="agent-page">
    <div class="agent-main">
      <div ref="scroller" class="chat-messages">
        <div v-if="!hasMessages" class="hero">
          <div class="hero-mark">
            <img class="hero-logo" src="/goodnews.ico" alt="goodnews" />
          </div>
          <h2 class="hero-title">Hi，我是 goodnews</h2>
          <p class="hero-desc">贴一条消息，我帮你找来源、核对原文、标出可疑点。</p>

          <div class="hero-suggestions-head">
            <span>你可以这样问我</span>
            <button type="button" class="hero-refresh" title="换一批" @click="rotateSuggestions">
              <OsIcon name="refresh" :size="14" />
            </button>
          </div>

          <div class="hero-suggestions">
            <button
              v-for="item in visibleSuggestions"
              :key="item.title"
              type="button"
              class="hero-suggestion"
              @click="onSuggestion(item.title)"
            >
              <span class="hero-suggestion__dot" />
              <span class="hero-suggestion__text">{{ item.title }}</span>
            </button>
          </div>
        </div>

        <MessageBubble
          v-for="message in messages"
          :key="message.id"
          :message="message"
          @action="handleAction"
          @retry="retry(message.id)"
          @preview="openPreview"
        />

        <div v-if="stage" class="run-status">
          <span class="run-status__dot" />
          {{ stage.message }}
          <span v-if="elapsed >= 3" class="run-status__elapsed">{{ elapsed }}s</span>
        </div>
      </div>

      <ChatComposer
        :running="running"
        :model="modelName"
        :profiles="profiles"
        :active-profile="activeProfile"
        :session-id="sessionId ?? undefined"
        @send="handleSend"
        @stop="stop"
        @select-profile="handleSelectProfile"
        @preview="openPreview"
      />
    </div>

    <ImagePreview :src="previewSrc" :open="previewOpen" @close="closePreview" />
  </section>
</template>

<style scoped>
.agent-page {
  flex: 1;
  min-height: 0;
  display: flex;
  padding: 0;
  background: var(--os-bg);
}

.agent-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--os-bg);
}

.chat-messages {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 0 20px 8px;
  display: flex;
  flex-direction: column;
  background: var(--os-bg);
}

.chat-messages > * {
  flex: 0 0 auto;
}

.chat-messages > .message:first-child,
.chat-messages > .run-status:first-child {
  margin-top: 24px;
}

.hero {
  width: 100%;
  max-width: 760px;
  margin: auto;
  padding: 24px 20px;
  text-align: center;
}

.hero-mark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 0;
}

.hero-logo {
  width: 44px;
  height: 44px;
  border-radius: 12px;
}

.hero-title {
  margin: 20px 0 12px;
  font-size: 30px;
  font-weight: 650;
  line-height: 1.25;
  letter-spacing: -0.025em;
  color: var(--os-text);
}

.hero-desc {
  margin: 0 auto;
  max-width: 620px;
  font-size: 14.5px;
  line-height: 1.8;
  color: var(--os-text-3);
  text-wrap: balance;
  white-space: nowrap;
}

.hero-suggestions-head {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  margin-top: 28px;
  color: var(--os-text-3);
  font-size: 12px;
}

.hero-refresh {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 23px;
  height: 23px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--os-text-4);
  cursor: pointer;
  transition:
    color 0.18s ease,
    background-color 0.18s ease;
}

.hero-refresh:hover {
  color: var(--os-primary);
  background: rgba(184, 66, 45, 0.07);
}

.hero-suggestions {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  width: 100%;
  margin: 12px auto 0;
}

.hero-suggestion {
  display: flex;
  width: fit-content;
  max-width: min(100%, 760px);
  align-items: center;
  gap: 10px;
  padding: 12px 18px;
  border: 1px solid transparent;
  border-radius: 15px;
  background:
    linear-gradient(135deg, #fffdf8 0%, #fbf5ef 100%) padding-box,
    linear-gradient(135deg, rgba(203, 191, 174, 0.5), rgba(184, 66, 45, 0.16)) border-box;
  color: var(--os-text-2);
  font-family: inherit;
  font-size: 14.5px;
  line-height: 1.55;
  text-align: left;
  box-shadow:
    0 5px 16px rgba(60, 42, 24, 0.05),
    0 1px 2px rgba(60, 42, 24, 0.03);
  transition:
    transform 0.18s ease,
    box-shadow 0.18s ease,
    background 0.18s ease;
}

.hero-suggestion:hover {
  transform: translateY(-1px);
  background:
    linear-gradient(135deg, #fffdf8 0%, #faf0ea 100%) padding-box,
    linear-gradient(135deg, rgba(184, 66, 45, 0.34), rgba(63, 107, 84, 0.22)) border-box;
  box-shadow:
    0 9px 24px rgba(184, 66, 45, 0.1),
    0 2px 4px rgba(60, 42, 24, 0.04);
}

.hero-suggestion__dot {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--gn-accent);
  box-shadow: 0 0 0 3px rgba(184, 66, 45, 0.1);
}

.hero-suggestion__text {
  overflow: visible;
  white-space: normal;
  text-wrap: balance;
}

.run-status {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: 820px;
  width: 100%;
  margin: 0 auto 10px;
  padding-left: 2px;
  color: var(--os-text-3);
  font-size: 12.5px;
}

.run-status__dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--os-accent);
  animation: run-blink 1.2s infinite ease-in-out;
}

.run-status__elapsed {
  color: var(--os-text-4);
  font-variant-numeric: tabular-nums;
}

@keyframes run-blink {
  0%,
  100% {
    opacity: 0.3;
  }
  50% {
    opacity: 1;
  }
}

@media (max-width: 720px) {
  .hero {
    padding: 24px 4px 0;
  }

  .hero-title {
    font-size: 21px;
  }
}
</style>
