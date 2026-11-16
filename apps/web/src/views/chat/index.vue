<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import MessageBubble from './components/MessageBubble.vue'
import ChatComposer from './components/ChatComposer.vue'
import EmptyState from '@/components/EmptyState.vue'
import { useAgentChat } from '@/composables/useAgentChat'
import { createExport, downloadUrl, getExport, getModelConfig } from '@/api/resources'
import type { UiBlock } from '@/types/agent'

const { messages, running, stage, hasMessages, send, stop, reset } = useAgentChat()
const scroller = ref<HTMLElement | null>(null)
const modelName = ref('deepseek-flash')

async function scrollToBottom() {
  await nextTick()
  const element = scroller.value
  if (element) element.scrollTop = element.scrollHeight
}

async function handleSend(text: string) {
  await send(text)
  await scrollToBottom()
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

onMounted(async () => {
  window.addEventListener('goodnews:new-chat', onNewChat)
  try {
    const config = await getModelConfig()
    modelName.value = config.model
  } catch {
    modelName.value = 'deepseek-flash'
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('goodnews:new-chat', onNewChat)
})
</script>

<template>
  <section class="chat">
    <header class="chat__header">
      <div>
        <h1>对话</h1>
        <p>采集评论、获取热点、评价信息质量、导出报告</p>
      </div>
      <div v-if="stage" class="chat__stage">
        <span class="chat__dot" />
        {{ stage.message }}
      </div>
    </header>

    <div ref="scroller" class="chat__scroll">
      <EmptyState
        v-if="!hasMessages"
        title="从一句话开始"
        description="试试：采集 https://www.bilibili.com/video/BV... 的前 20 条评论；或：热点 人工智能；或：评价这段说法……"
      />
      <MessageBubble
        v-for="message in messages"
        :key="message.id"
        :message="message"
        @action="handleAction"
      />
    </div>

    <ChatComposer :running="running" :model="modelName" @send="handleSend" @stop="stop" />
  </section>
</template>

<style scoped>
.chat {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  height: 100vh;
}

.chat__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4);
  padding: var(--space-4) var(--space-6);
  border-bottom: 1px solid var(--color-border);
  background: color-mix(in srgb, var(--color-surface) 70%, transparent);
  backdrop-filter: blur(8px);
}

.chat__header h1 {
  margin: 0;
  font-size: var(--font-lg);
}

.chat__header p {
  margin: 2px 0 0;
  color: var(--color-text-tertiary);
  font-size: var(--font-xs);
}

.chat__stage {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  padding: 6px 12px;
  border-radius: 999px;
  background: var(--color-primary-weak);
  color: var(--color-primary);
  font-size: var(--font-xs);
}

.chat__dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: currentColor;
  animation: blink 1.2s infinite ease-in-out;
}

.chat__scroll {
  overflow-y: auto;
  padding: var(--space-4) 0 var(--space-6);
}

@keyframes blink {
  0%,
  100% {
    opacity: 0.35;
  }
  50% {
    opacity: 1;
  }
}
</style>
