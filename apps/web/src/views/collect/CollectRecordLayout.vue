<script setup lang="ts">
import { computed, onBeforeUnmount, provide, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  getCollectRecord,
  type CollectRecordDetail,
  type CommentInsightsResult
} from '@/api/resources'
import {
  COLLECT_RECORD_CTX_KEY,
  copyPlainText,
  formatPlatformLabel,
  formatShortTime
} from './composables/collect-record-context'

const route = useRoute()
const router = useRouter()

const recordId = computed(() => String(route.params.id ?? '').trim())
const detail = ref<CollectRecordDetail | null>(null)
const loading = ref(false)
const error = ref<string | null>(null)
const copiedId = ref(false)
let copyTimer: ReturnType<typeof setTimeout> | null = null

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
      detail.value = null
      void loadRecord(false)
    }
  },
  { immediate: true }
)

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
  setCachedInsights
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

function switchTab(target: 'raw' | 'analysis') {
  if (!recordId.value) return
  void router.push(`/collect/records/${encodeURIComponent(recordId.value)}/${target}`)
}

onBeforeUnmount(() => {
  if (copyTimer) clearTimeout(copyTimer)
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

        <button
          type="button"
          class="crl__copy-id"
          title="复制采集记录 ID，发给 AI 可直接查看本次采集与分析"
          @click="void copyCurrentId()"
        >
          {{ copiedId ? '已复制 ID' : `复制 ID · ${recordId.slice(0, 8)}` }}
        </button>
      </div>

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
          <span>共 {{ detail.record.commentCount }} 条（父评 {{ detail.record.parentCount }} · 楼中楼 {{ detail.record.replyCount }}）</span>
          <span v-if="detail.record.fetchStats">
            请求 {{ detail.record.fetchStats.totalRequestsUsed }}/{{ detail.record.fetchStats.requestBudget }} 次
          </span>
          <span>采集于 {{ formatShortTime(detail.record.collectedAt) }}</span>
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

.crl__copy-id {
  margin-left: auto; height: 28px; padding: 0 10px;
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
.crl__sk {
  height: 44px; border-radius: 8px;
  background: linear-gradient(90deg, var(--os-bg-subtle) 25%, rgba(148, 163, 184, 0.14) 50%, var(--os-bg-subtle) 75%);
  background-size: 200% 100%; animation: crl-shimmer 1.3s infinite linear;
}
.crl__err { margin: 0; font-size: 12.5px; color: var(--os-danger); }
.crl__body { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
@keyframes crl-shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
</style>
