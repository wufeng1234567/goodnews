<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import MessageBubble from './components/MessageBubble.vue'
import ChatComposer from './components/ChatComposer.vue'
import OsIcon from '@/components/OsIcon.vue'
import { useAgentChat } from '@/composables/useAgentChat'
import { createExport, downloadUrl, getExport, getModelConfig } from '@/api/resources'
import type { UiBlock } from '@/types/agent'

const { messages, running, stage, hasMessages, send, stop, reset, loadSession, retry } =
  useAgentChat()
const scroller = ref<HTMLElement | null>(null)
const modelName = ref('')

const suggestions = [
  { title: '采集这条视频的评论', text: '采集评论 ' },
  { title: '看看最近大家都在聊什么，顺便找找来源', text: '热点 人工智能' },
  { title: '评价一条信息的质量', text: '评价 ' },
  { title: '回看历史评价记录', text: '查看历史评价' }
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

async function handleSend(text: string) {
  await send(text)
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
          window.alert(view.error ?? '导出失败')
          return
        }
      }
    }
  } catch (error) {
    window.alert(error instanceof Error ? error.message : '操作失败')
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
              @click="onSuggestion(item.text)"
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
        />

        <div v-if="stage" class="run-status">
          <span class="run-status__dot" />
          {{ stage.message }}
        </div>
      </div>

      <ChatComposer :running="running" :model="modelName" @send="handleSend" @stop="stop" />
    </div>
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
  padding: 24px 20px 8px;
  display: flex;
  flex-direction: column;
  background: var(--os-bg);
}

.chat-messages > * {
  flex: 0 0 auto;
}

.hero {
  width: 100%;
  max-width: 720px;
  margin: auto;
  padding: 40px 20px 24px;
  text-align: center;
}

.hero-mark {
  display: inline-flex;
  line-height: 0;
}

.hero-logo {
  width: 40px;
  height: 40px;
  border-radius: 11px;
}

.hero-title {
  margin: 18px 0 10px;
  font-size: 30px;
  font-weight: 650;
  line-height: 1.25;
  letter-spacing: -0.025em;
  color: var(--os-text);
}

.hero-desc {
  margin: 0 auto;
  font-size: 13.5px;
  line-height: 1.8;
  color: var(--os-text-3);
  white-space: nowrap;
}

.hero-suggestions-head {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  margin-top: 40px;
  color: var(--os-text-4);
  font-size: 12px;
}

.hero-refresh {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--os-text-4);
  cursor: pointer;
}

.hero-refresh:hover {
  background: var(--os-bg-hover);
  color: var(--os-text-2);
}

.hero-suggestions {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 12px;
  width: 100%;
  max-width: 560px;
  margin: 18px auto 0;
  text-align: left;
}

.hero-suggestion {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  width: fit-content;
  max-width: 100%;
  padding: 14px 20px;
  border: 1px solid #e3d6c6;
  border-radius: 16px;
  background: #f6efe6;
  color: var(--os-text);
  font-family: inherit;
  font-size: 13px;
  line-height: 1.6;
  text-align: left;
  cursor: pointer;
  transition:
    border-color 0.16s ease,
    background-color 0.16s ease;
}

.hero-suggestion:nth-child(3) {
  margin-left: 28px;
}

.hero-suggestion:hover {
  border-color: rgba(184, 66, 45, 0.32);
  background: #fbf5ed;
}

.hero-suggestion__dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--os-primary);
}

.hero-suggestion__text {
  flex: 1;
  min-width: 0;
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
