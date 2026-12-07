<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import MessageBubble from './components/MessageBubble.vue'
import ChatComposer from './components/ChatComposer.vue'
import OsIcon from '@/components/OsIcon.vue'
import ImagePreview from '@/components/ImagePreview.vue'
import { useAgentChat } from '@/composables/useAgentChat'
import { PENDING_CHAT_KEY } from '@/composables/useDeepDive'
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

type PromptScenario = {
  id: string
  label: string
  items: Array<{ title: string; prompt: string }>
}

const PROMPT_SCENARIOS: PromptScenario[] = [
  {
    id: 'deals',
    label: '薅 AI 羊毛',
    items: [
      {
        title: 'Gemini 免费额度与学生认证最新渠道',
        prompt: '帮我全网搜最近 30 天 Gemini 免费额度、学生认证和白嫖活动，列出操作步骤与地区限制'
      },
      {
        title: 'ChatGPT / Claude 低价订阅方案（排除代充）',
        prompt: '帮我搜 ChatGPT Plus 和 Claude 跨区低价订阅最新可行方案，对比官方渠道与风控风险'
      },
      {
        title: 'DeepSeek / 豆包 / 通义近期免费 Token 活动',
        prompt: '汇总 DeepSeek、豆包、通义千问近期最新免费 API 额度、开发者补贴或限时福利'
      }
    ]
  },
  {
    id: 'bloggers',
    label: '关注博主干货',
    items: [
      {
        title: '抓取重点博主近 7 天羊毛与工具干货',
        prompt: '帮我抓取并汇总重点关注的 X 博主最近 7 天动态，按羊毛福利、新工具发布与避坑整理要点'
      },
      {
        title: '总结我的 X 关注流近期新发布与实操',
        prompt: '看看我的 X 关注流最近 3 天有哪些值得看的新模型发布、开源项目与实操教程并附原帖'
      },
      {
        title: '筛出关注博主里的封号风控预警',
        prompt: '从我关注的 X 博主最近 7 天动态里筛选账号封号、风控与 API 停服预警并附原帖链接'
      }
    ]
  },
  {
    id: 'hot',
    label: '外网科技时政',
    items: [
      {
        title: '今天外网 AI 与 GitHub 最热 8 条动态',
        prompt: '抓一轮今天外网 AI 大模型、GitHub 与 HN 热门动态，用中文梳理最值得看的 8 条并附原文'
      },
      {
        title: '近 7 天 AI 芯片出口与算力政策进展',
        prompt: '搜一下最近 7 天 AI 芯片出口管制与算力政策的最新官方表态和主流媒体原文'
      },
      {
        title: '今天 X 与 HN 上讨论最多的开发工具',
        prompt: '看看今天 X 与 Hacker News 上讨论最多的 AI 编程工具、MCP 生态或开源项目争议'
      }
    ]
  },
  {
    id: 'verify',
    label: '避坑核查',
    items: [
      {
        title: '辨别 AI 会员/API 羊毛优惠是不是代充或套路',
        prompt: '帮我查证一条最新的 AI 工具免费额度/学生优惠消息，排查是否需要海外信用卡、有无封号风控以及 Linux.do/Reddit 上的真实踩坑反馈'
      },
      {
        title: '实测开源工具 GitHub 仓库与社区真实口碑',
        prompt: '帮我调研近期热门开源 AI 工具的 GitHub 活跃度、实操安装门槛，以及 Reddit 和 Hacker News 上的真实评价与局限'
      },
      {
        title: '核查截图或传言里的模型额度/价格调整通知',
        prompt: '请帮我核实并解读 AI 厂商近期定价或免费额度调整的官方原文与生效限制，列出最划算的替代方案'
      }
    ]
  }
]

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
const route = useRoute()
const router = useRouter()
const scroller = ref<HTMLElement | null>(null)
const modelName = ref('')
const profiles = ref<ModelProfile[]>([])
const activeProfile = ref<'local' | 'deepseek' | 'custom'>('custom')
const activeScenarioId = ref(PROMPT_SCENARIOS[0]?.id ?? 'deals')
const quickMenuOpen = ref(false)
const quickRoot = ref<HTMLElement | null>(null)
const { previewSrc, previewOpen, openPreview, closePreview } = useImagePreview()

const activeScenarioItems = computed(
  () =>
    (PROMPT_SCENARIOS.find((s) => s.id === activeScenarioId.value) ?? PROMPT_SCENARIOS[0])?.items ?? []
)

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

function firePrompt(prompt: string) {
  if (running.value) return
  quickMenuOpen.value = false
  void handleSend(prompt)
}

function onNewChat() {
  reset()
}

function onDocPointerDown(event: MouseEvent) {
  if (!quickMenuOpen.value || !quickRoot.value) return
  if (!quickRoot.value.contains(event.target as Node)) {
    quickMenuOpen.value = false
  }
}

function onDocKeyDown(event: KeyboardEvent) {
  if (event.key === 'Escape' && quickMenuOpen.value) {
    quickMenuOpen.value = false
  }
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

function consumePendingDeepDive() {
  if (route.query.run !== '1') return
  const pending = sessionStorage.getItem(PENDING_CHAT_KEY)
  sessionStorage.removeItem(PENDING_CHAT_KEY)
  void router.replace({ path: '/' })
  if (pending) {
    reset()
    void handleSend(pending)
  }
}

watch(() => route.query.run, consumePendingDeepDive)

onMounted(async () => {
  window.addEventListener('goodnews:new-chat', onNewChat)
  window.addEventListener('goodnews:switch-session', onSwitchSession)
  window.addEventListener('pointerdown', onDocPointerDown)
  window.addEventListener('keydown', onDocKeyDown)
  void loadProfiles()
  consumePendingDeepDive()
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
  window.removeEventListener('pointerdown', onDocPointerDown)
  window.removeEventListener('keydown', onDocKeyDown)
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
          <p class="hero-desc">输入问题、贴入链接或 Ctrl+V 粘贴截图，联网检索原文并排查实操细节与避坑点。</p>

          <div class="hero-tabs" role="tablist" aria-label="快捷场景">
            <button
              v-for="cat in PROMPT_SCENARIOS"
              :key="cat.id"
              type="button"
              class="hero-tab"
              :class="{ 'is-active': activeScenarioId === cat.id }"
              @click="activeScenarioId = cat.id"
            >
              {{ cat.label }}
            </button>
          </div>

          <div class="hero-suggestions">
            <button
              v-for="item in activeScenarioItems"
              :key="item.title"
              type="button"
              class="hero-suggestion"
              :title="item.prompt"
              @click="firePrompt(item.prompt)"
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

      <div class="chat-composer-wrap">
        <div ref="quickRoot" class="quick-bar">
          <button
            type="button"
            class="quick-btn"
            :class="{ 'is-open': quickMenuOpen }"
            :disabled="running"
            @click="quickMenuOpen = !quickMenuOpen"
          >
            <OsIcon name="sparkle" :size="13" />
            <span>常用指令</span>
          </button>

          <div v-if="quickMenuOpen" class="quick-menu" role="menu" aria-label="常用指令">
            <div class="quick-menu__tabs">
              <button
                v-for="cat in PROMPT_SCENARIOS"
                :key="cat.id"
                type="button"
                class="quick-menu__tab"
                :class="{ 'is-active': activeScenarioId === cat.id }"
                @click="activeScenarioId = cat.id"
              >
                {{ cat.label }}
              </button>
            </div>
            <ul class="quick-menu__list">
              <li v-for="item in activeScenarioItems" :key="item.title">
                <button
                  type="button"
                  class="quick-menu__item"
                  :disabled="running"
                  @click="firePrompt(item.prompt)"
                >
                  <strong>{{ item.title }}</strong>
                  <span>{{ item.prompt }}</span>
                </button>
              </li>
            </ul>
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
.chat-messages > * { flex: 0 0 auto; }
.chat-messages > .message:first-child,
.chat-messages > .run-status:first-child { margin-top: 24px; }
.hero {
  width: 100%;
  max-width: 760px;
  margin: auto;
  padding: 24px 20px;
  text-align: center;
}
.hero-mark { display: inline-flex; align-items: center; justify-content: center; line-height: 0; }
.hero-logo { width: 44px; height: 44px; border-radius: 12px; }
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
  max-width: 620px;
  font-size: 14.5px;
  line-height: 1.7;
  color: var(--os-text-3);
  text-wrap: balance;
}
.hero-tabs {
  display: inline-flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 6px;
  margin-top: 22px;
  padding: 4px;
  border-radius: 999px;
  background: var(--os-bg-subtle);
  border: 1px solid var(--os-border-soft);
}
.hero-tab {
  height: 28px;
  padding: 0 13px;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: var(--os-text-3);
  font-size: 12.5px;
  cursor: pointer;
  white-space: nowrap;
}
.hero-tab:hover { color: var(--os-text); }
.hero-tab.is-active {
  background: var(--gn-card);
  color: var(--os-primary);
  font-weight: 600;
  box-shadow: 0 1px 3px rgba(60, 42, 24, 0.08);
}
.hero-suggestions {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  width: 100%;
  margin: 14px auto 0;
}
.hero-suggestion {
  display: flex;
  width: fit-content;
  max-width: min(100%, 760px);
  align-items: center;
  gap: 10px;
  padding: 11px 18px;
  border: 1px solid transparent;
  border-radius: 15px;
  background:
    linear-gradient(135deg, #fffdf8 0%, #fbf5ef 100%) padding-box,
    linear-gradient(135deg, rgba(203, 191, 174, 0.5), rgba(184, 66, 45, 0.16)) border-box;
  color: var(--os-text-2);
  font-family: inherit;
  font-size: 14px;
  line-height: 1.5;
  text-align: left;
  cursor: pointer;
  box-shadow: 0 5px 16px rgba(60, 42, 24, 0.05), 0 1px 2px rgba(60, 42, 24, 0.03);
  transition: transform 0.18s ease, box-shadow 0.18s ease;
}
.hero-suggestion:hover {
  transform: translateY(-1px);
  box-shadow: 0 9px 24px rgba(184, 66, 45, 0.1), 0 2px 4px rgba(60, 42, 24, 0.04);
}
.hero-suggestion__dot {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--gn-accent);
  box-shadow: 0 0 0 3px rgba(184, 66, 45, 0.1);
}
.hero-suggestion__text { white-space: normal; text-wrap: balance; }
.chat-composer-wrap { position: relative; flex-shrink: 0; }
.quick-bar {
  position: relative;
  max-width: 820px;
  margin: 0 auto;
  padding: 0 20px;
  display: flex;
  align-items: center;
}
.quick-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 25px;
  padding: 0 10px;
  border: 1px solid var(--os-border-soft);
  border-radius: 999px;
  background: var(--gn-card);
  color: var(--os-text-3);
  font-size: 11.5px;
  cursor: pointer;
}
.quick-btn:hover:not(:disabled),
.quick-btn.is-open { border-color: var(--os-primary); color: var(--os-primary); }
.quick-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.quick-menu {
  position: absolute;
  left: 20px;
  bottom: calc(100% + 6px);
  z-index: 30;
  width: min(500px, calc(100% - 40px));
  padding: 10px;
  border: 1px solid var(--os-border);
  border-radius: 12px;
  background: var(--gn-card);
  box-shadow: var(--os-shadow-2);
}
.quick-menu__tabs { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 8px; }
.quick-menu__tab {
  height: 24px;
  padding: 0 9px;
  border: none;
  border-radius: 999px;
  background: var(--os-bg-subtle);
  color: var(--os-text-3);
  font-size: 11.5px;
  cursor: pointer;
}
.quick-menu__tab.is-active { background: var(--os-primary); color: #fff; font-weight: 500; }
.quick-menu__list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
.quick-menu__item {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 7px 9px;
  border: none;
  border-radius: 8px;
  background: transparent;
  text-align: left;
  cursor: pointer;
}
.quick-menu__item:hover:not(:disabled) { background: var(--os-bg-subtle); }
.quick-menu__item strong { font-size: 12.5px; color: var(--os-text); }
.quick-menu__item span { font-size: 11px; color: var(--os-text-3); line-height: 1.4; }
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
.run-status__elapsed { color: var(--os-text-4); font-variant-numeric: tabular-nums; }
@keyframes run-blink { 0%, 100% { opacity: 0.3; } 50% { opacity: 1; } }
@media (max-width: 720px) {
  .hero { padding: 20px 4px 0; }
  .hero-title { font-size: 21px; }
  .quick-bar { padding: 0 12px; }
  .quick-menu { left: 12px; width: calc(100% - 24px); }
}
</style>
