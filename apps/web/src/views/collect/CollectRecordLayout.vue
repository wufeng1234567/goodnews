<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, provide, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  cancelCommentJob,
  createCommentJob,
  getCommentJob,
  getCollectRecord,
  type CollectRecordDetail,
  type CommentInsightsResult,
  type CommentSortMode
} from '@/api/resources'
import {
  COLLECT_RECORD_CTX_KEY,
  copyPlainText,
  formatCollectWarning,
  formatPlatformLabel,
  formatShortTime
} from './composables/collect-record-context'

const BUDGET_STORAGE_KEY = 'goodnews:collect:budget:v1'
const GUARDED_PLATFORMS = new Set(['xiaohongshu', 'taobao', 'jd'])

const route = useRoute()
const router = useRouter()

const recordId = computed(() => String(route.params.id ?? '').trim())
const detail = ref<CollectRecordDetail | null>(null)
const loading = ref(false)
const error = ref<string | null>(null)
const copiedId = ref(false)
const recollecting = ref(false)
const recollectNeedsHuman = ref(false)
const recollectProgress = ref<string | null>(null)
const recollectError = ref<string | null>(null)
let copyTimer: ReturnType<typeof setTimeout> | null = null
let pollTimer: ReturnType<typeof setTimeout> | null = null
let activeJobId: string | null = null

function clearPollTimer() {
  if (pollTimer) {
    clearTimeout(pollTimer)
    pollTimer = null
  }
}

function readSavedBudget(): {
  sortMode: CommentSortMode
  maxComments: number
  maxParentPages: number
  includeReplies: boolean
  maxReplyRoots: number
  maxReplyPagesPerRoot: number
} {
  const clamp = (raw: unknown, min: number, max: number, fallback: number) => {
    const n = typeof raw === 'number' ? raw : Number(raw)
    return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback
  }
  try {
    const raw = localStorage.getItem(BUDGET_STORAGE_KEY)
    if (!raw) throw new Error('empty')
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const maxParentPages = clamp(parsed.maxParentPages, 1, 25, 3)
    const fallbackMax = clamp(maxParentPages * 20, 1, 2000, 60)
    return {
      sortMode: parsed.sortMode === 'latest' ? 'latest' : 'hot',
      maxComments: clamp(parsed.maxComments, 1, 2000, fallbackMax),
      maxParentPages,
      includeReplies: typeof parsed.includeReplies === 'boolean' ? parsed.includeReplies : true,
      maxReplyRoots: clamp(parsed.maxReplyRoots, 0, 30, 5),
      maxReplyPagesPerRoot: clamp(parsed.maxReplyPagesPerRoot, 1, 5, 1)
    }
  } catch {
    return { sortMode: 'hot', maxComments: 60, maxParentPages: 3, includeReplies: true, maxReplyRoots: 5, maxReplyPagesPerRoot: 1 }
  }
}

async function loadRecord(silent = false) {
  const id = recordId.value
  if (!id || !route.path.startsWith('/collect/records/')) return
  if (!silent) loading.value = true
  error.value = null
  try {
    detail.value = await getCollectRecord(id)
  } catch (cause) {
    if (!silent) detail.value = null
    error.value = cause instanceof Error ? cause.message : '加载采集记录失败'
  } finally {
    if (!silent) loading.value = false
  }
}

watch(
  () => recordId.value,
  (nextId, prevId) => {
    if (!nextId || !route.path.startsWith('/collect/records/')) return
    if (nextId !== prevId || !detail.value) {
      clearPollTimer()
      activeJobId = null
      recollecting.value = false
      recollectNeedsHuman.value = false
      recollectProgress.value = null
      recollectError.value = null
      detail.value = null
      void loadRecord(false)
    }
  },
  { immediate: true }
)

onActivated(() => {
  if (recordId.value && route.path.startsWith('/collect/records/')) {
    void loadRecord(true)
  }
})

async function pollRecollectJob(jobId: string) {
  if (activeJobId !== jobId) return
  try {
    const view = await getCommentJob(jobId)
    if (activeJobId !== jobId) return

    if (view.status === 'queued' || view.status === 'running') {
      recollectNeedsHuman.value = Boolean(view.cursor.needsHuman)
      if (view.cursor.needsHuman) {
        recollectProgress.value = `请在弹出窗口操作：${view.cursor.humanReason || view.cursor.statusMessage || '完成登录/验证后自动继续'}`
      } else {
        const stage = view.cursor.statusMessage || '采集中'
        recollectProgress.value = view.total > 0
          ? `${stage} ${view.progress}% · ${view.total} 条`
          : `${stage} ${view.progress}%`
      }
      pollTimer = setTimeout(() => {
        void pollRecollectJob(jobId)
      }, 1000)
      return
    }

    activeJobId = null
    recollecting.value = false
    recollectNeedsHuman.value = false
    recollectProgress.value = null
    if (view.status === 'completed') {
      await loadRecord(true)
      return
    }
    if (view.status === 'cancelled') {
      recollectError.value = '已停止重新采集'
      return
    }
    recollectError.value = view.error || '重新采集失败'
  } catch (cause) {
    if (activeJobId !== jobId) return
    activeJobId = null
    recollecting.value = false
    recollectNeedsHuman.value = false
    recollectProgress.value = null
    recollectError.value = cause instanceof Error ? cause.message : '查询重新采集进度失败'
  }
}

async function recollect() {
  const rec = detail.value?.record
  if (recollecting.value || !rec?.url) return

  clearPollTimer()
  recollecting.value = true
  recollectNeedsHuman.value = false
  recollectError.value = null
  recollectProgress.value = '准备重新采集…'
  try {
    const budget = readSavedBudget()
    const isGuarded = GUARDED_PLATFORMS.has(rec.platform)
    const targetMax = rec.platform === 'xiaohongshu' ? Math.min(60, budget.maxComments) : budget.maxComments
    const pagesNeeded =
      rec.platform === 'xiaohongshu'
        ? Math.min(10, Math.max(1, Math.ceil(targetMax / 10)))
        : Math.min(25, Math.max(budget.maxParentPages, Math.ceil(targetMax / 10) + 1))
    const created = await createCommentJob({
      url: rec.url,
      maxComments: targetMax,
      includeReplies: budget.includeReplies,
      sortMode: budget.sortMode,
      maxParentPages: isGuarded ? pagesNeeded : budget.maxParentPages,
      maxReplyRoots: budget.maxReplyRoots,
      maxReplyPagesPerRoot: budget.maxReplyPagesPerRoot,
      ...(rec.platform === 'xiaohongshu' ? { xhsMode: 'guarded_comments' as const, interactive: true } : {}),
      ...(rec.platform === 'taobao' || rec.platform === 'jd'
        ? { ecomMode: 'guarded_comments' as const, interactive: true }
        : {})
    })
    activeJobId = created.id
    void pollRecollectJob(created.id)
  } catch (cause) {
    activeJobId = null
    recollecting.value = false
    recollectNeedsHuman.value = false
    recollectProgress.value = null
    recollectError.value = cause instanceof Error ? cause.message : '启动重新采集失败'
  }
}

async function stopRecollect() {
  const jobId = activeJobId
  clearPollTimer()
  activeJobId = null
  recollecting.value = false
  recollectNeedsHuman.value = false
  recollectProgress.value = null
  if (!jobId) return
  try {
    await cancelCommentJob(jobId)
  } catch {
    // 忽略任务已结束情况
  }
}

function setCachedInsights(res: CommentInsightsResult) {
  if (!detail.value) return
  detail.value = {
    ...detail.value,
    insights: res,
    insightsUpdatedAt: res.generatedAt,
    record: {
      ...detail.value.record,
      hasInsights: true,
      scene: res.source.scene ?? detail.value.record.scene
    }
  }
}

provide(COLLECT_RECORD_CTX_KEY, {
  recordId,
  detail,
  loading,
  error,
  refresh: loadRecord,
  setCachedInsights,
  recollecting,
  recollectProgress,
  recollectError,
  recollect,
  stopRecollect
})

async function copyCurrentId() {
  if (!recordId.value) return
  const ok = await copyPlainText(recordId.value)
  if (!ok) {
    window.prompt('复制采集记录 ID', recordId.value)
    return
  }
  copiedId.value = true
  if (copyTimer) clearTimeout(copyTimer)
  copyTimer = setTimeout(() => {
    copiedId.value = false
  }, 1600)
}

const activeTab = computed<'raw' | 'analysis'>(() =>
  route.name === 'collect-record-analysis' ? 'analysis' : 'raw'
)
const replyTerm = computed(() => {
  const p = detail.value?.record.platform
  return p === 'taobao' || p === 'jd' ? '追评/回复' : '楼中楼'
})

function switchTab(target: 'raw' | 'analysis') {
  if (!recordId.value) return
  void router.push(`/collect/records/${encodeURIComponent(recordId.value)}/${target}`)
}

onBeforeUnmount(() => {
  if (copyTimer) clearTimeout(copyTimer)
  clearPollTimer()
})
</script>

<template>
  <section class="crl">
    <header class="crl__head">
      <div class="crl__nav-row">
        <button type="button" class="crl__back" @click="void router.push('/collect')">
          ← 返回采集
        </button>

        <div class="crl__tabs" role="tablist" aria-label="采集记录子视图">
          <button
            type="button"
            role="tab"
            class="crl__tab"
            :class="{ 'is-active': activeTab === 'raw' }"
            :aria-selected="activeTab === 'raw'"
            @click="switchTab('raw')"
          >
            原始数据
            <span v-if="detail" class="crl__tab-n">{{ detail.record.commentCount }}</span>
          </button>
          <button
            type="button"
            role="tab"
            class="crl__tab"
            :class="{ 'is-active': activeTab === 'analysis' }"
            :aria-selected="activeTab === 'analysis'"
            @click="switchTab('analysis')"
          >
            分析报告
          </button>
        </div>

        <div class="crl__actions">
          <template v-if="detail?.record.url">
            <span v-if="recollecting" class="crl__progress" :class="{ 'is-human': recollectNeedsHuman }">{{ recollectProgress || '采集中…' }}</span>
            <button
              v-if="recollecting"
              type="button"
              class="crl__stop-btn"
              @click="void stopRecollect()"
            >
              停止
            </button>
            <button
              v-else
              type="button"
              class="crl__recollect-btn"
              title="重新采集以刷新评论并补全昵称/UID/IP"
              @click="void recollect()"
            >
              重新采集
            </button>
          </template>
          <button
            type="button"
            class="crl__copy-id"
            title="复制采集记录 ID，发给 AI 可直接查看本次采集与分析"
            @click="void copyCurrentId()"
          >
            {{ copiedId ? '已复制 ID' : `复制 ID · ${recordId.slice(0, 8)}` }}
          </button>
        </div>
      </div>

      <p v-if="recollectError" class="crl__err">{{ recollectError }}</p>

      <div v-if="detail" class="crl__summary">
        <div class="crl__title-line">
          <span class="crl__plat">{{ formatPlatformLabel(detail.record.platform) }}</span>
          <h2 class="crl__title">{{ detail.record.title || detail.record.contentId }}</h2>
          <a
            v-if="detail.record.url"
            :href="detail.record.url"
            target="_blank"
            rel="noreferrer"
            class="crl__ext"
          >
            原链接 ↗
          </a>
        </div>
        <div class="crl__meta">
          <span :title="detail.record.authorUid ? `原作者 UID: ${detail.record.authorUid}` : ''">
            {{ detail.record.author || '未知作者' }}<template v-if="detail.record.authorUid"> (UID {{ detail.record.authorUid }})</template>
          </span>
          <span>共 {{ detail.record.commentCount }} 条（父评 {{ detail.record.parentCount }} · {{ replyTerm }} {{ detail.record.replyCount }}）</span>
          <span v-if="detail.record.fetchStats">
            请求 {{ detail.record.fetchStats.totalRequestsUsed }}/{{ detail.record.fetchStats.requestBudget }} 次
          </span>
          <span>采集于 {{ formatShortTime(detail.record.collectedAt) }}</span>
        </div>
        <div v-if="detail.record.warnings.length > 0" class="crl__warns" role="note">
          <span v-for="w in detail.record.warnings" :key="w" class="crl__warn-chip">
            {{ formatCollectWarning(w) }}
          </span>
        </div>
      </div>

      <div v-else-if="loading" class="crl__sk" aria-busy="true" />
      <p v-else-if="error" class="crl__err">{{ error }}</p>
    </header>

    <main class="crl__body">
      <RouterView />
    </main>
  </section>
</template>

<style scoped>
.crl {
  height: 100%; overflow-y: auto; padding: 12px 20px 40px;
  max-width: 1040px; margin: 0 auto; display: flex; flex-direction: column; gap: 12px;
}
.crl::-webkit-scrollbar { width: 4px; }
.crl::-webkit-scrollbar-track { background: transparent; }
.crl::-webkit-scrollbar-thumb { background: transparent; border-radius: 999px; }
.crl:hover::-webkit-scrollbar-thumb { background: rgba(22, 29, 41, 0.16); }

.crl__head {
  display: flex; flex-direction: column; gap: 10px;
  padding: 12px 14px; border: 1px solid var(--os-border-soft); border-radius: 10px;
  background: var(--gn-card);
}
.crl__nav-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.crl__back {
  height: 30px; padding: 0 10px; border: 1px solid var(--os-border); border-radius: 7px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 12px; cursor: pointer; white-space: nowrap;
}
.crl__back:hover { border-color: var(--os-primary); color: var(--os-primary); }

.crl__tabs {
  display: inline-flex; gap: 3px; padding: 3px; border-radius: 8px;
  background: var(--os-bg-subtle);
}
.crl__tab {
  display: inline-flex; align-items: center; gap: 5px; height: 26px; padding: 0 12px;
  border: none; border-radius: 6px; background: transparent; color: var(--os-text-3);
  font-size: 12.5px; font-weight: 500; cursor: pointer; white-space: nowrap;
}
.crl__tab:hover { color: var(--os-text); }
.crl__tab.is-active { background: var(--gn-card); color: var(--os-text); box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08); }
.crl__tab-n {
  padding: 0 5px; border-radius: 999px; background: var(--os-bg-subtle);
  color: var(--os-text-3); font-size: 10.5px; font-variant-numeric: tabular-nums;
}

.crl__actions {
  margin-left: auto; display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap;
}
.crl__recollect-btn, .crl__stop-btn {
  height: 28px; padding: 0 10px; border: 1px solid var(--os-border); border-radius: 7px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 12px; cursor: pointer; white-space: nowrap;
}
.crl__recollect-btn:hover { border-color: var(--os-primary); color: var(--os-primary); }
.crl__stop-btn { border-color: var(--os-danger); color: var(--os-danger); }
.crl__progress { font-size: 11.5px; color: var(--os-primary); font-variant-numeric: tabular-nums; white-space: nowrap; }
.crl__progress.is-human { color: var(--os-warn); font-weight: 500; }
.crl__copy-id {
  height: 28px; padding: 0 10px;
  border: 1px solid color-mix(in srgb, var(--os-primary) 35%, transparent); border-radius: 7px;
  background: var(--gn-accent-soft); color: var(--os-primary);
  font-size: 11.5px; font-weight: 500; font-family: ui-monospace, monospace; cursor: pointer; white-space: nowrap;
}
.crl__copy-id:hover { background: var(--os-primary); color: #fff; }

.crl__summary { display: flex; flex-direction: column; gap: 5px; }
.crl__title-line { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.crl__plat {
  flex: none; padding: 1px 8px; border-radius: 999px; background: var(--os-bg-subtle);
  color: var(--os-text-2); font-size: 11px; font-weight: 500;
}
.crl__title { margin: 0; font-size: 15px; color: var(--os-text); line-height: 1.4; word-break: break-word; flex: 1; min-width: 180px; }
.crl__ext { font-size: 12px; color: var(--os-primary); text-decoration: none; white-space: nowrap; }
.crl__ext:hover { text-decoration: underline; }
.crl__meta {
  display: flex; flex-wrap: wrap; gap: 6px 14px; font-size: 11.5px;
  color: var(--os-text-3); font-variant-numeric: tabular-nums;
}
.crl__warns { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 2px; }
.crl__warn-chip {
  padding: 2px 8px; border-radius: 6px; background: var(--dsw-static-amber-100);
  color: var(--os-warn); font-size: 11.5px; line-height: 1.4;
}
.crl__sk {
  height: 44px; border-radius: 8px;
  background: linear-gradient(90deg, var(--os-bg-subtle) 25%, rgba(148, 163, 184, 0.14) 50%, var(--os-bg-subtle) 75%);
  background-size: 200% 100%; animation: crl-shimmer 1.3s infinite linear;
}
.crl__err { margin: 0; font-size: 12.5px; color: var(--os-danger); }
.crl__body { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
@keyframes crl-shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
</style>
