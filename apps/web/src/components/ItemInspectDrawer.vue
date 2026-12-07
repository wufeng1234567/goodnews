<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { INSPECT_VERDICT_LABELS, type InspectStep, type InspectVerdict } from '@/api/inspect'
import { useBookmarks } from '@/composables/useBookmarks'
import { useItemInspector } from '@/composables/useItemInspector'
import { useSourceReader } from '@/composables/useSourceReader'

const WIDTH_KEY = 'gn_inspect_drawer_w'
const DEFAULT_WIDTH = 390
const MIN_WIDTH = 320
const MAX_WIDTH = 540

const STEPS: Array<{ id: InspectStep; label: string }> = [
  { id: 'page', label: '① 读原文' },
  { id: 'community', label: '② 查口碑' },
  { id: 'synthesize', label: '③ 提干货' }
]
const STEP_ORDER: Record<InspectStep, number> = { page: 0, community: 1, synthesize: 2 }

const VERDICT_CLASS: Record<InspectVerdict, string> = {
  real_perk: 'is-perk',
  useful_tool: 'is-tool',
  hype_pr: 'is-hype',
  reseller_ad: 'is-ad',
  expired: 'is-expired',
  unverified: 'is-unverified'
}

const SENTIMENT_LABEL: Record<string, string> = {
  warning: '踩坑',
  positive: '好评',
  mixed: '讨论'
}

function clampWidth(val: number): number {
  return Number.isFinite(val) ? Math.min(Math.max(val, MIN_WIDTH), MAX_WIDTH) : DEFAULT_WIDTH
}

function readSavedWidth(): number {
  try {
    return clampWidth(Number(localStorage.getItem(WIDTH_KEY)) || DEFAULT_WIDTH)
  } catch {
    return DEFAULT_WIDTH
  }
}

const router = useRouter()
const {
  isOpen,
  target,
  loading,
  activeStep,
  progressMessage,
  error,
  current,
  openInspect,
  closeInspect,
  inspectToChat
} = useItemInspector()
const { ensureLoaded: ensureBookmarksLoaded, isBookmarked, toggleBookmark } = useBookmarks()
const { openReader } = useSourceReader()

const drawerWidth = ref(readSavedWidth())
const resizing = ref(false)
let startX = 0
let startW = 0

const drawerStyle = computed(() => ({ '--gn-inspect-w': `${drawerWidth.value}px` }))

function stepState(id: InspectStep): string {
  const cur = STEP_ORDER[activeStep.value]
  const idx = STEP_ORDER[id]
  if (cur > idx) return 'is-done'
  if (cur === idx) return 'is-active'
  return ''
}

function startResize(event: MouseEvent) {
  resizing.value = true
  startX = event.clientX
  startW = drawerWidth.value
  document.addEventListener('mousemove', onResize, { passive: false })
  document.addEventListener('mouseup', stopResize)
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'
}

function onResize(event: MouseEvent) {
  if (!resizing.value) return
  event.preventDefault()
  drawerWidth.value = clampWidth(startW + (startX - event.clientX))
}

function stopResize() {
  if (!resizing.value) return
  resizing.value = false
  try {
    localStorage.setItem(WIDTH_KEY, String(drawerWidth.value))
  } catch {
    // 忽略受限环境
  }
  document.removeEventListener('mousemove', onResize)
  document.removeEventListener('mouseup', stopResize)
  document.body.style.cursor = ''
  document.body.style.userSelect = ''
}

function resetWidth() {
  drawerWidth.value = DEFAULT_WIDTH
  try {
    localStorage.setItem(WIDTH_KEY, String(DEFAULT_WIDTH))
  } catch {
    // 忽略受限环境
  }
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && isOpen.value) {
    closeInspect()
  }
}

function toggleSaveCurrent() {
  const t = target.value
  if (!t) return
  const item = current.value
  void toggleBookmark({
    url: t.url,
    title: t.title,
    summary: item?.summary || t.summary || '',
    sourceName: item?.sourceName || t.sourceName || '',
    sourceType: 'search',
    ...(item?.verdict === 'real_perk' ? { tag: '羊毛' as const } : {}),
    ...(item?.verdict === 'useful_tool' ? { tag: '工具' as const } : {}),
    ...(item?.verdict === 'reseller_ad' ? { tag: '避坑' as const } : {})
  })
}

watch(isOpen, (open) => {
  if (open) void ensureBookmarksLoaded()
})

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  stopResize()
})
</script>

<template>
  <div v-if="isOpen" class="inspect-backdrop" @click="closeInspect" />

  <aside
    v-if="isOpen"
    class="inspect-drawer"
    :class="{ 'is-resizing': resizing }"
    :style="drawerStyle"
    aria-label="AI 鉴定面板"
  >
    <div
      class="inspect-resize"
      title="拖动调整宽度，双击复位"
      @mousedown.stop="startResize"
      @dblclick.stop="resetWidth"
    />

    <header class="inspect-head">
      <div class="inspect-head__meta">
        <span class="inspect-badge">AI 鉴定</span>
        <span v-if="target?.sourceName" class="inspect-source">{{ target.sourceName }}</span>
      </div>
      <div class="inspect-head__ops">
        <button
          v-if="target"
          type="button"
          class="inspect-btn"
          title="切换至原文深读查看完整正文与评论楼层"
          @click="void openReader(target.url, target.title)"
        >
          原文深读
        </button>
        <button
          v-if="target"
          type="button"
          class="inspect-btn"
          :disabled="loading"
          title="重新直读原文并检索最新口碑"
          @click="void openInspect(target, { forceRefresh: true })"
        >
          {{ loading ? '鉴定中…' : '重测' }}
        </button>
        <button
          type="button"
          class="inspect-close"
          aria-label="关闭鉴定面板"
          title="关闭（Esc）"
          @click="closeInspect"
        >
          ×
        </button>
      </div>
    </header>

    <div class="inspect-title-wrap">
      <a
        v-if="target?.url"
        :href="target.url"
        target="_blank"
        rel="noopener noreferrer"
        class="inspect-title"
      >
        {{ target.title }} ↗
      </a>
    </div>

    <div class="inspect-body">
      <div v-if="loading" class="inspect-loading" role="status">
        <div class="inspect-steps">
          <span v-for="step in STEPS" :key="step.id" class="inspect-step" :class="stepState(step.id)">
            {{ step.label }}
          </span>
        </div>
        <p class="inspect-progress">
          <span class="inspect-dot" aria-hidden="true" />
          <span>{{ progressMessage || '正在执行鉴定…' }}</span>
        </p>
        <div class="inspect-skeletons" aria-hidden="true">
          <div class="inspect-sk inspect-sk--lg" />
          <div class="inspect-sk inspect-sk--md" />
          <div class="inspect-sk inspect-sk--lg" />
        </div>
      </div>

      <p v-else-if="error" class="inspect-error">{{ error }}</p>

      <template v-else-if="current">
        <section class="inspect-sec">
          <div class="inspect-verdict-row">
            <span class="inspect-verdict" :class="VERDICT_CLASS[current.verdict]">
              {{ INSPECT_VERDICT_LABELS[current.verdict] }}
            </span>
            <span v-if="current.quotaAndPrice" class="inspect-quota">{{ current.quotaAndPrice }}</span>
            <span v-if="current.cached" class="inspect-cached">缓存命中</span>
          </div>
          <p class="inspect-reason">{{ current.verdictReason }}</p>
          <p v-if="current.summary" class="inspect-summary">{{ current.summary }}</p>
        </section>

        <section v-if="current.steps.length > 0" class="inspect-sec">
          <h3 class="inspect-sec__title">实操干货</h3>
          <ol class="inspect-steps-list">
            <li v-for="(step, idx) in current.steps" :key="idx">{{ step }}</li>
          </ol>
        </section>

        <section class="inspect-sec">
          <h3 class="inspect-sec__title">避坑与限制</h3>
          <ul class="inspect-pitfalls">
            <li v-for="(pit, idx) in current.pitfalls" :key="idx">{{ pit }}</li>
          </ul>

          <div v-if="current.communityNotes.length > 0" class="inspect-notes">
            <h4 class="inspect-notes__head">社区实测与口碑（Reddit / Linux.do / V2EX / HN）</h4>
            <ul class="inspect-notes__list">
              <li v-for="note in current.communityNotes" :key="note.url" class="inspect-note">
                <div class="inspect-note__top">
                  <span class="inspect-note__src">{{ note.source }}</span>
                  <span class="inspect-note__sent" :class="`is-${note.sentiment}`">
                    {{ SENTIMENT_LABEL[note.sentiment] ?? '讨论' }}
                  </span>
                </div>
                <a
                  :href="note.url"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inspect-note__title"
                >
                  {{ note.title }} ↗
                </a>
                <p v-if="note.snippet" class="inspect-note__snippet">{{ note.snippet }}</p>
              </li>
            </ul>
          </div>
          <p v-else class="inspect-empty-notes">暂未检索到关联社区讨论帖，已基于原文条款梳理风险点。</p>
        </section>
      </template>
    </div>

    <footer v-if="target" class="inspect-foot">
      <button
        type="button"
        class="inspect-btn"
        :class="{ 'is-saved': isBookmarked(target.url) }"
        @click="toggleSaveCurrent"
      >
        {{ isBookmarked(target.url) ? '已收藏' : '收藏条目' }}
      </button>
      <button type="button" class="inspect-btn inspect-btn--primary" @click="void inspectToChat(router)">
        转智能对话深聊 ↗
      </button>
    </footer>
  </aside>
</template>

<style scoped>
.inspect-backdrop { display: none; }
.inspect-drawer {
  position: relative;
  flex: none;
  width: var(--gn-inspect-w, 390px);
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--gn-card);
  border-left: 1px solid var(--os-border-soft);
  min-width: 0;
  z-index: 25;
}
.inspect-drawer.is-resizing { user-select: none; }
.inspect-resize {
  position: absolute; top: 0; left: -3px; bottom: 0; width: 6px;
  cursor: col-resize; z-index: 3;
}
.inspect-resize:hover { background: color-mix(in srgb, var(--os-primary) 24%, transparent); }

.inspect-head {
  flex: none; display: flex; align-items: center; justify-content: space-between;
  gap: 8px; padding: 11px 14px 8px;
}
.inspect-head__meta { display: flex; align-items: center; gap: 6px; min-width: 0; }
.inspect-badge {
  padding: 2px 7px; border-radius: 6px; font-size: 11px; font-weight: 600;
  background: color-mix(in srgb, var(--os-primary) 12%, transparent); color: var(--os-primary);
}
.inspect-source {
  font-size: 11.5px; color: var(--os-text-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.inspect-head__ops { display: flex; align-items: center; gap: 6px; flex: none; }
.inspect-close {
  width: 26px; height: 26px; border: none; border-radius: 6px; background: transparent;
  color: var(--os-text-3); font-size: 18px; line-height: 1; cursor: pointer;
}
.inspect-close:hover { background: var(--os-bg-hover); color: var(--os-text); }

.inspect-title-wrap {
  flex: none; padding: 0 14px 10px; border-bottom: 1px solid var(--os-border-soft);
}
.inspect-title {
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
  color: var(--os-text); font-size: 13.5px; font-weight: 600; line-height: 1.45; text-decoration: none;
}
.inspect-title:hover { color: var(--os-primary); text-decoration: underline; }

.inspect-body {
  flex: 1; min-height: 0; overflow-y: auto; padding: 12px 14px 18px;
  display: flex; flex-direction: column; gap: 14px;
}
.inspect-body::-webkit-scrollbar { width: 4px; }
.inspect-body::-webkit-scrollbar-track { background: transparent; }
.inspect-body::-webkit-scrollbar-thumb { background: transparent; border-radius: 999px; }
.inspect-body:hover::-webkit-scrollbar-thumb { background: rgba(22, 29, 41, 0.16); }

.inspect-loading { display: flex; flex-direction: column; gap: 10px; }
.inspect-steps { display: flex; flex-wrap: wrap; gap: 10px; font-size: 11.5px; }
.inspect-step { color: var(--os-text-4); font-weight: 500; }
.inspect-step.is-active { color: var(--os-primary); }
.inspect-step.is-done { color: var(--os-success); }
.inspect-progress { margin: 0; display: flex; align-items: center; gap: 7px; font-size: 12.5px; color: var(--os-text-2); }
.inspect-dot {
  width: 7px; height: 7px; border-radius: 50%; background: var(--os-primary);
  animation: inspect-pulse 1.2s ease-in-out infinite;
}
.inspect-skeletons { display: flex; flex-direction: column; gap: 8px; }
.inspect-sk {
  border-radius: 8px;
  background: linear-gradient(90deg, var(--os-bg-subtle) 25%, rgba(148, 163, 184, 0.14) 50%, var(--os-bg-subtle) 75%);
  background-size: 200% 100%; animation: inspect-shimmer 1.3s infinite;
}
.inspect-sk--lg { height: 74px; }
.inspect-sk--md { height: 52px; }

.inspect-error { margin: 0; font-size: 12.5px; color: var(--os-danger); }

.inspect-sec { display: flex; flex-direction: column; gap: 7px; padding-bottom: 12px; border-bottom: 1px solid var(--os-border-soft); }
.inspect-sec:last-child { border-bottom: none; padding-bottom: 0; }
.inspect-sec__title { margin: 0; font-size: 12px; font-weight: 600; color: var(--os-text-3); }

.inspect-verdict-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.inspect-verdict {
  padding: 2px 9px; border-radius: 999px; font-size: 11.5px; font-weight: 600;
  background: var(--os-bg-subtle); color: var(--os-text-2);
}
.inspect-verdict.is-perk { background: #e4f3e8; color: #246432; }
.inspect-verdict.is-tool { background: #e3effd; color: #1d579d; }
.inspect-verdict.is-hype { background: #f8ecd7; color: #9a5b14; }
.inspect-verdict.is-ad { background: #fde6e6; color: #b42318; }
.inspect-verdict.is-expired { background: var(--os-bg-subtle); color: var(--os-text-4); }
.inspect-quota {
  padding: 2px 8px; border-radius: 6px; font-size: 11.5px;
  background: var(--os-bg-subtle); color: var(--os-text-2);
}
.inspect-cached { font-size: 11px; color: var(--os-text-4); }
.inspect-reason { margin: 0; font-size: 13px; font-weight: 600; line-height: 1.5; color: var(--os-text); }
.inspect-summary { margin: 0; font-size: 12.5px; line-height: 1.55; color: var(--os-text-2); }

.inspect-steps-list { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 5px; font-size: 12.5px; line-height: 1.55; color: var(--os-text-2); }
.inspect-pitfalls {
  margin: 0; padding: 8px 10px 8px 24px; border-radius: 8px;
  background: color-mix(in srgb, #f8ecd7 55%, transparent); color: #8c5312;
  display: flex; flex-direction: column; gap: 4px; font-size: 12px; line-height: 1.5;
}

.inspect-notes { margin-top: 6px; display: flex; flex-direction: column; gap: 6px; }
.inspect-notes__head { margin: 0; font-size: 11.5px; font-weight: 500; color: var(--os-text-3); }
.inspect-notes__list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.inspect-note {
  padding: 8px 10px; border-radius: 8px; background: var(--os-bg-subtle);
  display: flex; flex-direction: column; gap: 3px;
}
.inspect-note__top { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: 11px; }
.inspect-note__src { color: var(--os-text-3); font-weight: 500; }
.inspect-note__sent { padding: 1px 6px; border-radius: 999px; background: var(--gn-card); color: var(--os-text-3); }
.inspect-note__sent.is-warning { color: #b42318; background: #fde6e6; }
.inspect-note__sent.is-positive { color: #246432; background: #e4f3e8; }
.inspect-note__title { font-size: 12px; font-weight: 500; color: var(--os-text); text-decoration: none; line-height: 1.4; }
.inspect-note__title:hover { color: var(--os-primary); text-decoration: underline; }
.inspect-note__snippet { margin: 0; font-size: 11.5px; color: var(--os-text-3); line-height: 1.45; }
.inspect-empty-notes { margin: 2px 0 0; font-size: 11.5px; color: var(--os-text-4); }

.inspect-foot {
  flex: none; display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 10px 14px; border-top: 1px solid var(--os-border-soft); background: var(--gn-card);
}
.inspect-btn {
  height: 30px; padding: 0 11px; border: 1px solid var(--os-border); border-radius: 8px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 12px; cursor: pointer; white-space: nowrap;
}
.inspect-btn:hover { background: var(--os-bg-hover); color: var(--os-text); }
.inspect-btn:disabled { opacity: 0.55; cursor: not-allowed; }
.inspect-btn.is-saved {
  border-color: transparent; background: var(--dsw-static-amber-100); color: var(--os-warn);
}
.inspect-btn--primary {
  flex: 1; border-color: transparent; background: var(--os-primary); color: #fff; font-weight: 500;
}
.inspect-btn--primary:hover { background: color-mix(in srgb, var(--os-primary) 90%, #000); color: #fff; }

@keyframes inspect-pulse { 0%, 100% { opacity: 0.35; } 50% { opacity: 1; } }
@keyframes inspect-shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }

@media (max-width: 960px) {
  .inspect-backdrop {
    display: block; position: fixed; inset: 0; z-index: 44;
    background: rgba(15, 17, 21, 0.28); backdrop-filter: blur(2px);
  }
  .inspect-drawer {
    position: fixed; top: 0; right: 0; bottom: 0; width: min(390px, 92vw); z-index: 48;
    box-shadow: -8px 0 28px rgba(0, 0, 0, 0.14);
  }
  .inspect-resize { display: none; }
}
</style>
