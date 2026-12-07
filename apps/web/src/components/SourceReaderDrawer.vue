<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import {
  buildSourceArchiveMarkdown,
  formatExactTime,
  safeHttpUrl,
  searchIntelMemory,
  type AuthorHistoryPlatform,
  type IntelMemoryItem
} from '@/api/intel'
import ImageLightboxModal from '@/components/ImageLightboxModal.vue'
import SourceReaderEvidence from '@/components/SourceReaderEvidence.vue'
import SourceTracePanel from '@/components/SourceTracePanel.vue'
import { useBookmarks } from '@/composables/useBookmarks'
import { useItemInspector } from '@/composables/useItemInspector'
import { useSourceReader } from '@/composables/useSourceReader'

const WIDTH_KEY = 'gn_source_reader_w'
const DEFAULT_WIDTH = 430
const MIN_WIDTH = 340
const MAX_WIDTH = 640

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

const {
  isOpen,
  loading,
  followingLinks,
  error,
  currentUrl,
  fallbackTitle,
  result,
  canGoBack,
  openReader,
  followCurrentLinks,
  goBack,
  closeReader
} = useSourceReader()
const { openInspect } = useItemInspector()
const { ensureLoaded: ensureBookmarksLoaded, isBookmarked, toggleBookmark } = useBookmarks()

const drawerWidth = ref(readSavedWidth())
const resizing = ref(false)
const inputUrl = ref(currentUrl.value)
const urlInputRef = ref<HTMLInputElement | null>(null)
const copiedCite = ref(false)
const exportedMd = ref(false)

const lightboxImages = ref<string[]>([])
const lightboxIndex = ref(0)

const drawerMode = ref<'read' | 'memory' | 'trace' | 'author'>('read')
const traceTargetUrl = ref('')
const panelRunKey = ref(0)
const memoryQuery = ref('')
const memoryLoading = ref(false)
const memoryError = ref<string | null>(null)
const memoryItems = ref<IntelMemoryItem[]>([])
const memorySearched = ref(false)

let startX = 0
let startW = 0
let memoryController: AbortController | null = null

const drawerStyle = computed(() => ({ '--gn-reader-w': `${drawerWidth.value}px` }))

const provenanceSource = computed(() => {
  const r = result.value
  return r ? r.source?.trim() || r.platform?.trim() || '网页' : ''
})

const provenanceAuthor = computed(() => {
  const r = result.value
  if (!r?.author?.trim()) return '未署作者'
  const raw = r.author.trim()
  return r.kind === 'x' && !raw.startsWith('@') ? `@${raw}` : raw
})

const provenanceTime = computed(() => formatExactTime(result.value?.publishedAt))
const displayTitle = computed(() => result.value?.title?.trim() || fallbackTitle.value || '')
const activeTraceUrl = computed(() => (result.value?.url || currentUrl.value || inputUrl.value).trim())
const authorPrefill = computed(() => {
  const r = result.value
  const platform: AuthorHistoryPlatform =
    r?.kind === 'github' || r?.kind === 'v2ex' || r?.kind === 'reddit' || r?.kind === 'x'
      ? r.kind
      : 'x'
  return { platform, author: (r?.author ?? '').trim().replace(/^@/, '') }
})

const metricChips = computed(() => {
  const m = result.value?.metrics
  if (!m) return []
  const chips: string[] = []
  if (typeof m.stars === 'number') chips.push(`★ ${m.stars.toLocaleString()}`)
  if (typeof m.forks === 'number') chips.push(`Forks ${m.forks.toLocaleString()}`)
  if (typeof m.openIssues === 'number') chips.push(`Open Issues ${m.openIssues.toLocaleString()}`)
  if (typeof m.likes === 'number') chips.push(`${m.likes.toLocaleString()} 赞`)
  else if (typeof m.points === 'number') chips.push(`${m.points.toLocaleString()} 赞`)
  if (typeof m.comments === 'number') chips.push(`${m.comments.toLocaleString()} 评论/回复`)
  if (typeof m.views === 'number') chips.push(`${m.views.toLocaleString()} 浏览`)
  return chips
})

watch(
  currentUrl,
  (val) => {
    inputUrl.value = val
  },
  { immediate: true }
)

watch(isOpen, (open) => {
  if (!open) {
    memoryController?.abort()
    memoryController = null
    closeLightbox()
    return
  }
  void ensureBookmarksLoaded()
  if (!currentUrl.value) void nextTick(() => urlInputRef.value?.focus())
})

watch(loading, (isLoading) => {
  if (isLoading) drawerMode.value = 'read'
})

function openLightbox(images: string[], startIndex = 0) {
  lightboxImages.value = images
  lightboxIndex.value = startIndex
}

function closeLightbox() {
  lightboxImages.value = []
  lightboxIndex.value = 0
}

function submitUrl() {
  const target = inputUrl.value.trim()
  if (!target) return
  drawerMode.value = 'read'
  void openReader(target)
}

function openInReader(url: string, title?: string) {
  drawerMode.value = 'read'
  void openReader(url, title)
}

function openBranchTrace(url: string) {
  const target = url.trim()
  if (!target) return
  traceTargetUrl.value = target
  drawerMode.value = 'trace'
  panelRunKey.value += 1
}

function toggleTraceMode() {
  const target = activeTraceUrl.value
  if (drawerMode.value === 'trace' && (!target || traceTargetUrl.value === target)) {
    drawerMode.value = 'read'
    return
  }
  if (target) openBranchTrace(target)
}

function toggleAuthorMode() {
  if (drawerMode.value === 'author') {
    drawerMode.value = 'read'
    return
  }
  drawerMode.value = 'author'
  panelRunKey.value += 1
}

function clearInputUrl() {
  inputUrl.value = ''
  urlInputRef.value?.focus()
}

async function copyProvenance() {
  const r = result.value
  if (!r) return
  const citation = `[GoodNews · ${provenanceSource.value} | ${provenanceAuthor.value} | ${provenanceTime.value}] ${r.url}`
  try {
    await navigator.clipboard.writeText(citation)
    copiedCite.value = true
    window.setTimeout(() => {
      copiedCite.value = false
    }, 1600)
  } catch {
    window.prompt('复制溯源引用', citation)
  }
}

function exportArchiveMarkdown() {
  const r = result.value
  if (!r?.ok) return
  const { filename, content } = buildSourceArchiveMarkdown(r, fallbackTitle.value)
  const url = URL.createObjectURL(new Blob([content], { type: 'text/markdown;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  exportedMd.value = true
  window.setTimeout(() => { exportedMd.value = false }, 1600)
}

function toggleSaveCurrent() {
  const r = result.value
  if (!r) return
  void toggleBookmark({
    url: r.url,
    title: displayTitle.value || r.url,
    summary: (r.content ?? '').slice(0, 300),
    sourceName: provenanceSource.value || r.platform || '',
    sourceType: 'manual'
  })
}

async function runMemorySearch() {
  const q = memoryQuery.value.trim()
  if (!q) return
  memoryController?.abort()
  const controller = new AbortController()
  memoryController = controller
  memoryLoading.value = true
  memoryError.value = null
  memorySearched.value = true
  try {
    const res = await searchIntelMemory({ q, limit: 20 }, { signal: controller.signal })
    if (!controller.signal.aborted) memoryItems.value = res.items
  } catch (cause) {
    if (cause instanceof Error && cause.name === 'AbortError') return
    memoryError.value = cause instanceof Error ? cause.message : '检索失败'
  } finally {
    if (memoryController === controller) {
      memoryLoading.value = false
      memoryController = null
    }
  }
}

function selectMemoryItem(item: IntelMemoryItem) {
  drawerMode.value = 'read'
  void openReader(item.url, item.title)
}

function switchToInspect() {
  const url = (result.value?.url || currentUrl.value).trim()
  if (!url) return
  void openInspect({
    url,
    title: displayTitle.value || url,
    summary: result.value?.content?.slice(0, 600) ?? null,
    sourceName: provenanceSource.value || null
  })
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
    // 忽略受限存储环境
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
    // 忽略受限存储环境
  }
}

onBeforeUnmount(() => {
  stopResize()
  memoryController?.abort()
})
</script>

<template>
  <div v-if="isOpen" class="sr-backdrop" @click="closeReader" />

  <aside
    v-if="isOpen"
    class="sr-drawer"
    :class="{ 'is-resizing': resizing }"
    :style="drawerStyle"
    aria-label="原文深读面板"
  >
    <div
      class="sr-resize"
      title="拖动调整宽度，双击复位"
      @mousedown.stop="startResize"
      @dblclick.stop="resetWidth"
    />

    <header class="sr-head">
      <div class="sr-head__meta">
        <button
          v-if="canGoBack && drawerMode === 'read'"
          type="button"
          class="sr-back-btn"
          title="返回上一条深读记录"
          aria-label="返回上一条"
          @click="goBack"
        >
          ←
        </button>
        <span class="sr-badge">原文深读</span>
        <span v-if="result?.platform && drawerMode === 'read'" class="sr-kind">{{ result.platform }}</span>
      </div>
      <div class="sr-head__ops">
        <button type="button" class="sr-btn sr-btn--hd" :class="{ 'is-active': drawerMode === 'trace' }" :disabled="!activeTraceUrl" title="对当前链接执行上游、评论分支与博主过往溯源" @click="toggleTraceMode">
          溯源
        </button>
        <button type="button" class="sr-btn sr-btn--hd" :class="{ 'is-active': drawerMode === 'author' }" title="检索博主历史公开动态与溯源预警" @click="toggleAuthorMode">
          查博主
        </button>
        <button v-if="currentUrl && drawerMode === 'read'" type="button" class="sr-btn sr-btn--hd" title="切换至 AI 鉴定排查社区口碑与避坑点" @click="switchToInspect">
          AI 鉴定
        </button>
        <button type="button" class="sr-btn sr-btn--hd" :class="{ 'is-active': drawerMode === 'memory' }" title="检索本地已归档内容" @click="drawerMode = drawerMode === 'memory' ? 'read' : 'memory'">
          本地库
        </button>
        <button type="button" class="sr-close" aria-label="关闭深读面板" title="关闭（Esc）" @click="closeReader">×</button>
      </div>
    </header>

    <form class="sr-url-bar" @submit.prevent="submitUrl">
      <div class="sr-url-wrap">
        <input
          ref="urlInputRef"
          v-model="inputUrl"
          class="sr-url-input"
          placeholder="粘贴 X / GitHub / Reddit / V2EX / HN / Telegram / 网页链接…"
          aria-label="直读链接"
        />
        <button
          v-if="inputUrl"
          type="button"
          class="sr-url-clear"
          title="清空链接"
          aria-label="清空链接"
          @click="clearInputUrl"
        >
          ×
        </button>
      </div>
      <button
        type="submit"
        class="sr-btn sr-btn--primary"
        :disabled="loading || !inputUrl.trim()"
        title="直读原文正文与社区回复"
      >
        {{ loading ? '深读中…' : '深读' }}
      </button>
    </form>

    <div v-if="drawerMode === 'memory'" class="sr-body">
      <form class="sr-mem-bar" @submit.prevent="void runMemorySearch()">
        <input
          v-model="memoryQuery"
          class="sr-url-input"
          placeholder="搜已归档标题、正文或报错关键词…"
          aria-label="检索本地库"
        />
        <button
          type="submit"
          class="sr-btn"
          :disabled="memoryLoading || !memoryQuery.trim()"
          title="检索本地归档"
        >
          {{ memoryLoading ? '检索中…' : '检索' }}
        </button>
      </form>

      <p v-if="memoryError" class="sr-error">{{ memoryError }}</p>
      <div v-else-if="memoryLoading" class="sr-skeletons" aria-hidden="true">
        <div class="sr-sk sr-sk--md" />
        <div class="sr-sk sr-sk--md" />
      </div>
      <ul v-else-if="memoryItems.length > 0" class="sr-mem-list">
        <li v-for="item in memoryItems" :key="item.id" class="sr-mem-item">
          <div class="sr-mem-item__meta">
            <span class="sr-mem-item__src">{{ item.source || item.platform }}</span>
            <span v-if="item.author">· {{ item.author }}</span>
            <span>· {{ formatExactTime(item.publishedAt) }}</span>
          </div>
          <button type="button" class="sr-mem-item__title" @click="selectMemoryItem(item)">
            {{ item.title || item.url }}
          </button>
          <p v-if="item.contentSnippet || item.summary" class="sr-mem-item__snip">
            {{ item.contentSnippet || item.summary }}
          </p>
        </li>
      </ul>
      <p v-else class="sr-empty">
        {{ memorySearched ? '未找到匹配归档记录' : '输入关键词检索已深读归档的网页与讨论' }}
      </p>
    </div>

    <div v-else-if="drawerMode === 'trace' || drawerMode === 'author'" class="sr-body sr-body--flush">
      <SourceTracePanel
        :mode="drawerMode"
        :url="traceTargetUrl || activeTraceUrl"
        :initial-author="authorPrefill.author"
        :initial-platform="authorPrefill.platform"
        :auto-run-key="panelRunKey"
        @open-url="openInReader"
        @trace-url="openBranchTrace"
        @preview-images="openLightbox"
      />
    </div>

    <div v-else class="sr-body">
      <div v-if="loading" class="sr-loading" role="status">
        <p class="sr-progress">
          <span class="sr-dot" aria-hidden="true" />
          <span>{{ fallbackTitle ? `正在深读：${fallbackTitle}` : '正在直读原文与社区回复…' }}</span>
        </p>
        <div class="sr-skeletons" aria-hidden="true">
          <div class="sr-sk sr-sk--sm" />
          <div class="sr-sk sr-sk--lg" />
          <div class="sr-sk sr-sk--md" />
          <div class="sr-sk sr-sk--lg" />
        </div>
      </div>

      <div v-else-if="error && !result?.ok" class="sr-err-box">
        <p class="sr-error">{{ error }}</p>
        <div class="sr-err-ops">
          <button
            v-if="currentUrl"
            type="button"
            class="sr-btn"
            title="重新拉取该链接"
            @click="void openReader(currentUrl, fallbackTitle ?? undefined)"
          >
            重试
          </button>
          <a
            v-if="safeHttpUrl(currentUrl)"
            :href="safeHttpUrl(currentUrl)"
            target="_blank"
            rel="noopener noreferrer"
            class="sr-ext-link"
            title="在新标签页打开原链接"
          >
            原帖 ↗
          </a>
        </div>
      </div>

      <template v-else-if="result && result.ok">
        <section class="sr-meta-block">
          <h2 v-if="displayTitle" class="sr-title">{{ displayTitle }}</h2>

          <div class="sr-prov-row">
            <div class="sr-prov-pill" title="来源 · 作者 · 发布时间">
              <span class="sr-prov__src">{{ provenanceSource }}</span>
              <span class="sr-prov__sep">·</span>
              <span>{{ provenanceAuthor }}</span>
              <span class="sr-prov__sep">·</span>
              <span class="sr-prov__time">{{ provenanceTime }}</span>
            </div>

            <div class="sr-prov-ops">
              <button type="button" class="sr-btn sr-btn--xs" :class="{ 'is-active': isBookmarked(result.url) }" title="收藏到本地知识书签" @click="toggleSaveCurrent">
                {{ isBookmarked(result.url) ? '已收藏' : '收藏' }}
              </button>
              <button type="button" class="sr-btn sr-btn--xs" title="复制带来源、作者与完整日期的溯源引用" @click="void copyProvenance()">
                {{ copiedCite ? '已复制' : '复制溯源' }}
              </button>
              <button type="button" class="sr-btn sr-btn--xs" :disabled="!result?.ok" title="导出带溯源元信息的 Markdown，可直接放入 MyVibe 文档库" @click="exportArchiveMarkdown">
                {{ exportedMd ? '已导出' : '导出 MD' }}
              </button>
              <a v-if="safeHttpUrl(result.url)" :href="safeHttpUrl(result.url)" target="_blank" rel="noopener noreferrer" class="sr-ext-link" title="在新标签页打开原帖">
                原帖 ↗
              </a>
            </div>
          </div>

          <div v-if="metricChips.length > 0" class="sr-metrics">
            <span v-for="chip in metricChips" :key="chip" class="sr-metric">{{ chip }}</span>
          </div>
          <p v-if="error" class="sr-error">{{ error }}</p>
        </section>

        <SourceReaderEvidence
          :result="result"
          :following-links="followingLinks"
          @open-url="openInReader"
          @trace-url="openBranchTrace"
          @follow-links="void followCurrentLinks()"
          @preview-images="openLightbox"
        />
      </template>

      <p v-else class="sr-empty">粘贴上方任意公开链接，点击「深读」即可就地查看原文与评论</p>
    </div>
  </aside>

  <ImageLightboxModal
    v-model="lightboxIndex"
    :images="lightboxImages"
    @close="closeLightbox"
  />
</template>

<style scoped>
.sr-backdrop { display: none; }
.sr-drawer {
  position: relative; flex: none; width: var(--gn-reader-w, 430px); height: 100%;
  display: flex; flex-direction: column; background: var(--gn-card);
  border-left: 1px solid var(--os-border-soft); min-width: 0; z-index: 25; color: var(--os-text);
}
.sr-drawer.is-resizing { user-select: none; }
.sr-resize { position: absolute; top: 0; left: -3px; bottom: 0; width: 6px; cursor: col-resize; z-index: 3; }
.sr-resize:hover { background: color-mix(in srgb, var(--os-primary) 24%, transparent); }

.sr-head { flex: none; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 8px; padding: 11px 16px 8px; }
.sr-head__meta { display: flex; align-items: center; gap: 6px; min-width: 0; }
.sr-back-btn {
  width: 24px; height: 24px; padding: 0; border: 1px solid var(--os-border); border-radius: 6px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 13px; line-height: 1; cursor: pointer;
}
.sr-back-btn:hover { border-color: var(--os-primary); color: var(--os-primary); }
.sr-badge {
  padding: 2px 8px; border-radius: 6px; font-size: 11.5px; font-weight: 600; white-space: nowrap;
  background: color-mix(in srgb, var(--os-primary) 12%, transparent); color: var(--os-primary);
}
.sr-kind { font-size: 11.5px; color: var(--os-text-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sr-head__ops { display: flex; align-items: center; gap: 4px; flex: none; margin-left: auto; }
.sr-close {
  width: 28px; height: 28px; border: none; border-radius: 7px; background: transparent;
  color: var(--os-text-3); font-size: 18px; line-height: 1; cursor: pointer;
}
.sr-close:hover { background: var(--os-bg-hover); color: var(--os-text); }

.sr-url-bar, .sr-mem-bar {
  flex: none; display: flex; align-items: center; gap: 7px;
  padding: 0 16px 10px; border-bottom: 1px solid var(--os-border-soft);
}
.sr-mem-bar { padding: 0 0 10px; }
.sr-url-wrap { position: relative; flex: 1; min-width: 0; display: flex; align-items: center; }
.sr-url-input {
  width: 100%; height: 32px; padding: 0 26px 0 10px; border: 1px solid var(--os-border);
  border-radius: 8px; background: var(--os-bg); color: var(--os-text); font-size: 12.5px; outline: none;
}
.sr-url-input:focus { border-color: var(--os-primary); }
.sr-url-clear {
  position: absolute; right: 5px; width: 18px; height: 18px; padding: 0; border: none;
  border-radius: 999px; background: var(--os-bg-subtle); color: var(--os-text-3);
  font-size: 13px; line-height: 1; cursor: pointer;
}
.sr-url-clear:hover { color: var(--os-text); }

.sr-btn {
  height: 30px; padding: 0 11px; border: 1px solid var(--os-border); border-radius: 8px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 12px; cursor: pointer; white-space: nowrap;
}
.sr-btn:hover:not(:disabled) { border-color: var(--os-primary); color: var(--os-primary); }
.sr-btn.is-active { border-color: var(--os-primary); background: var(--gn-accent-soft); color: var(--os-primary); font-weight: 500; }
.sr-btn--primary { height: 32px; border-color: transparent; background: var(--os-primary); color: #fff; font-weight: 500; }
.sr-btn--primary:hover:not(:disabled) { background: var(--os-primary-hover); color: #fff; }
.sr-btn--xs { height: 25px; padding: 0 9px; font-size: 11.5px; border-radius: 6px; }
.sr-btn--hd { height: 26px; padding: 0 8px; font-size: 11.5px; border-radius: 7px; }
.sr-btn:disabled { opacity: 0.52; cursor: not-allowed; }

.sr-body {
  flex: 1; min-height: 0; overflow-y: auto; padding: 12px 16px 24px;
  display: flex; flex-direction: column; gap: 14px;
  scrollbar-width: thin; scrollbar-color: transparent transparent;
}
.sr-body--flush { padding-top: 0; }
.sr-body:hover { scrollbar-color: rgba(28, 25, 21, 0.18) transparent; }
.sr-body::-webkit-scrollbar { width: 4px; }
.sr-body::-webkit-scrollbar-track { background: transparent; }
.sr-body::-webkit-scrollbar-thumb { background: transparent; border-radius: 999px; }
.sr-body:hover::-webkit-scrollbar-thumb { background: rgba(28, 25, 21, 0.18); }
.sr-body::-webkit-scrollbar-thumb:hover { background: rgba(28, 25, 21, 0.3); }

.sr-loading { display: flex; flex-direction: column; gap: 10px; }
.sr-progress { margin: 0; display: flex; align-items: center; gap: 7px; font-size: 12.5px; color: var(--os-text-2); }
.sr-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--os-primary); flex: none; animation: sr-pulse 1.2s ease-in-out infinite; }
.sr-skeletons { display: flex; flex-direction: column; gap: 8px; }
.sr-sk {
  border-radius: 8px;
  background: linear-gradient(90deg, var(--os-bg-subtle) 25%, rgba(148, 163, 184, 0.14) 50%, var(--os-bg-subtle) 75%);
  background-size: 200% 100%; animation: sr-shimmer 1.3s infinite;
}
.sr-sk--sm { height: 28px; width: 68%; }
.sr-sk--md { height: 54px; }
.sr-sk--lg { height: 96px; }

.sr-err-box { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border-radius: 8px; background: var(--os-bg-subtle); }
.sr-error { margin: 0; font-size: 12.5px; color: var(--os-danger); line-height: 1.5; }
.sr-err-ops { display: flex; align-items: center; gap: 10px; }

.sr-meta-block { display: flex; flex-direction: column; gap: 8px; padding-bottom: 11px; border-bottom: 1px solid var(--os-border-soft); }
.sr-title { margin: 0; font-size: 14.5px; font-weight: 600; line-height: 1.45; color: var(--os-text); }
.sr-prov-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
.sr-prov-pill {
  display: inline-flex; flex-wrap: wrap; align-items: center; gap: 5px;
  padding: 3px 9px; border-radius: 999px; background: var(--os-bg-subtle); font-size: 11.5px; color: var(--os-text-2);
}
.sr-prov__src { font-weight: 600; color: var(--os-text); }
.sr-prov__sep { color: var(--os-text-4); }
.sr-prov__time { color: var(--os-text-3); font-variant-numeric: tabular-nums; }
.sr-prov-ops { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.sr-ext-link { font-size: 12px; font-weight: 500; color: var(--os-primary); text-decoration: none; white-space: nowrap; }
.sr-ext-link:hover { text-decoration: underline; }

.sr-metrics { display: flex; flex-wrap: wrap; gap: 6px; }
.sr-metric { padding: 2px 8px; border-radius: 6px; background: var(--os-bg-subtle); color: var(--os-text-2); font-size: 11.5px; font-variant-numeric: tabular-nums; }

.sr-mem-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.sr-mem-item { padding: 9px 11px; border-radius: 8px; background: var(--os-bg-subtle); display: flex; flex-direction: column; gap: 4px; }
.sr-mem-item__meta { font-size: 11px; color: var(--os-text-3); font-variant-numeric: tabular-nums; }
.sr-mem-item__src { font-weight: 600; color: var(--os-text-2); }
.sr-mem-item__title {
  padding: 0; border: none; background: transparent; text-align: left;
  font-size: 13px; font-weight: 600; color: var(--os-text); cursor: pointer;
}
.sr-mem-item__title:hover { color: var(--os-primary); text-decoration: underline; }
.sr-mem-item__snip { margin: 0; font-size: 12px; color: var(--os-text-2); line-height: 1.45; }
.sr-empty { margin: 22px 0; text-align: center; font-size: 12.5px; color: var(--os-text-4); }

@keyframes sr-pulse { 0%, 100% { opacity: 0.35; } 50% { opacity: 1; } }
@keyframes sr-shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
@media (max-width: 960px) {
  .sr-backdrop { display: block; position: fixed; inset: 0; z-index: 44; background: rgba(15, 17, 21, 0.28); backdrop-filter: blur(2px); }
  .sr-drawer { position: fixed; top: 0; right: 0; bottom: 0; width: min(430px, 92vw); z-index: 48; box-shadow: -8px 0 28px rgba(0, 0, 0, 0.14); }
  .sr-resize { display: none; }
}
</style>
