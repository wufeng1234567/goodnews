<script setup lang="ts">
import { computed, inject, onBeforeUnmount, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { analyzeCommentInsights, type CommentInsightsResult } from '@/api/resources'
import CommentInsightsPanel from '@/components/CommentInsightsPanel.vue'
import { COLLECT_RECORD_CTX_KEY, formatCollectWarning } from './composables/collect-record-context'

type PerspectiveMode = 'auto' | 'discussion' | 'commerce' | 'daily_care'

const PERSPECTIVE_STORAGE_KEY = 'goodnews:collect:perspective:v1'
const MAX_SAVED_PERSPECTIVES = 50
const VALID_PERSPECTIVES = new Set<PerspectiveMode>(['auto', 'discussion', 'commerce', 'daily_care'])

function readPerspectiveMap(): Record<string, PerspectiveMode> {
  try {
    const raw = localStorage.getItem(PERSPECTIVE_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const map: Record<string, PerspectiveMode> = {}
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string' && VALID_PERSPECTIVES.has(v as PerspectiveMode)) {
        map[k] = v as PerspectiveMode
      }
    }
    return map
  } catch {
    return {}
  }
}

function readSavedPerspective(id: string): PerspectiveMode {
  if (!id) return 'auto'
  return readPerspectiveMap()[id] ?? 'auto'
}

function savePerspective(id: string, mode: PerspectiveMode): void {
  if (!id) return
  try {
    const map = readPerspectiveMap()
    delete map[id]
    if (mode !== 'auto') map[id] = mode
    const entries = Object.entries(map)
    const trimmed =
      entries.length > MAX_SAVED_PERSPECTIVES
        ? Object.fromEntries(entries.slice(entries.length - MAX_SAVED_PERSPECTIVES))
        : map
    localStorage.setItem(PERSPECTIVE_STORAGE_KEY, JSON.stringify(trimmed))
  } catch {
    // 忽略浏览器存储配额异常
  }
}

function doesCachedMatchPerspective(insights: CommentInsightsResult, mode: PerspectiveMode): boolean {
  if (mode === 'auto') return true
  if (mode === 'daily_care') return insights.source.category === 'daily_care'
  if (mode === 'discussion') {
    return insights.source.scene === 'discussion' && insights.source.category !== 'daily_care'
  }
  return insights.source.scene === 'commerce' && insights.source.category !== 'daily_care'
}

const ctx = inject(COLLECT_RECORD_CTX_KEY)!
const router = useRouter()

const perspective = ref<PerspectiveMode>('auto')
const loading = ref(false)
const error = ref<string | null>(null)
const result = ref<CommentInsightsResult | null>(null)
let controller: AbortController | null = null

const record = computed(() => ctx.detail.value?.record ?? null)

const detectedSceneLabel = computed(() => {
  const src = result.value?.source
  if (!src) return ''
  if (src.category === 'daily_care') return '日化洗护'
  return src.scene === 'discussion' ? '通用讨论' : '通用消费'
})

async function runAnalysis(force = false) {
  const rec = record.value
  if (!rec || rec.commentCount === 0) return

  controller?.abort()
  const ac = new AbortController()
  controller = ac
  loading.value = true
  error.value = null

  const selected = perspective.value
  const category = selected === 'daily_care' ? 'daily_care' : selected === 'auto' ? 'auto' : 'general'
  const sceneOverride = selected === 'discussion' ? 'discussion' : selected === 'commerce' || selected === 'daily_care' ? 'commerce' : 'auto'

  try {
    const res = await analyzeCommentInsights(
      {
        contentId: rec.id,
        category,
        sceneOverride,
        ...(force ? { forceRefresh: true } : {})
      },
      { signal: ac.signal }
    )
    if (ac.signal.aborted) return
    result.value = res
    ctx.setCachedInsights(res)
  } catch (cause) {
    if (cause instanceof Error && cause.name === 'AbortError') return
    error.value = cause instanceof Error ? cause.message : '评论分析失败'
  } finally {
    if (controller === ac) {
      loading.value = false
      controller = null
    }
  }
}

watch(
  () => [ctx.detail.value?.record.id ?? '', ctx.detail.value?.record.collectedAt ?? ''] as const,
  ([nextId, nextCollectedAt], prev) => {
    const [prevId, prevCollectedAt] = prev ?? ['', '']
    controller?.abort()
    controller = null
    loading.value = false
    error.value = null
    const detail = ctx.detail.value
    if (!nextId || !detail) {
      result.value = null
      return
    }

    // 同一条记录完成重新采集后，保留当前视角并立即刷新洞察
    if (nextId === prevId && prevCollectedAt && nextCollectedAt !== prevCollectedAt) {
      if (detail.record.commentCount > 0) {
        void runAnalysis(true)
      } else {
        result.value = null
      }
      return
    }

    const savedMode = readSavedPerspective(nextId)
    perspective.value = savedMode
    if (detail.insights && doesCachedMatchPerspective(detail.insights, savedMode)) {
      result.value = detail.insights
      return
    }
    result.value = null
    if (detail.record.commentCount > 0) {
      void runAnalysis(savedMode !== 'auto')
    }
  },
  { immediate: true }
)

function onChangePerspective(next: PerspectiveMode) {
  if (perspective.value === next || loading.value) return
  perspective.value = next
  if (record.value?.id) savePerspective(record.value.id, next)
  void runAnalysis(true)
}

onBeforeUnmount(() => {
  controller?.abort()
})
</script>

<template>
  <div v-if="record" class="cra">
    <div v-if="record.commentCount === 0" class="cra__empty">
      <p>当前记录暂无评论数据，无法生成评论分析报告。</p>
      <ul v-if="record.warnings.length > 0" class="cra__warns">
        <li v-for="w in record.warnings" :key="w">{{ formatCollectWarning(w) }}</li>
      </ul>
      <div class="cra__empty-ops">
        <button type="button" @click="void router.push(`/collect/records/${encodeURIComponent(record.id)}/raw`)">
          查看内容详情
        </button>
        <button v-if="record.url" type="button" :disabled="ctx.recollecting.value" @click="void ctx.recollect()">
          {{ ctx.recollecting.value ? '采集中…' : '重新采集' }}
        </button>
        <button type="button" class="is-primary" @click="void router.push('/collect?tab=reviews')">
          去「评价文本导入」分析 →
        </button>
      </div>
    </div>

    <template v-else>
      <div class="cra__bar">
        <div class="cra__persp" role="group" aria-label="分析视角切换">
          <span class="cra__label">分析视角</span>
          <button
            type="button"
            class="cra__pill"
            :class="{ 'is-active': perspective === 'auto' }"
            :disabled="loading"
            title="按标题与评论内容自动判断适用场景"
            @click="onChangePerspective('auto')"
          >
            自动识别
          </button>
          <button
            type="button"
            class="cra__pill"
            :class="{ 'is-active': perspective === 'discussion' }"
            :disabled="loading"
            title="适用于科普、时政、影视等非消费讨论"
            @click="onChangePerspective('discussion')"
          >
            通用讨论
          </button>
          <button
            type="button"
            class="cra__pill"
            :class="{ 'is-active': perspective === 'commerce' }"
            :disabled="loading"
            title="适用于数码、家电等商品口碑分析"
            @click="onChangePerspective('commerce')"
          >
            通用消费
          </button>
          <button
            type="button"
            class="cra__pill"
            :class="{ 'is-active': perspective === 'daily_care' }"
            :disabled="loading"
            title="套用洗护留香、去渍、成分安全维度"
            @click="onChangePerspective('daily_care')"
          >
            日化洗护
          </button>
          <span v-if="perspective === 'auto' && detectedSceneLabel" class="cra__detected">
            当前：{{ detectedSceneLabel }}
          </span>
        </div>

        <button
          type="button"
          class="cra__rerun"
          :disabled="loading"
          @click="void runAnalysis(true)"
        >
          {{ loading ? '分析中…' : '重新分析' }}
        </button>
      </div>

      <div class="cra__panel">
        <CommentInsightsPanel
          :result="result"
          :loading="loading"
          :error="error"
          retryable
          @retry="void runAnalysis(true)"
        />
      </div>
    </template>
  </div>
</template>

<style scoped>
.cra { display: flex; flex-direction: column; gap: 10px; }
.cra__bar {
  display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
  padding: 8px 12px; border: 1px solid var(--os-border-soft); border-radius: 9px; background: var(--gn-card);
}
.cra__persp { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; }
.cra__label { font-size: 12px; color: var(--os-text-3); margin-right: 4px; }
.cra__pill {
  height: 25px; padding: 0 10px; border: 1px solid var(--os-border-soft); border-radius: 999px;
  background: transparent; color: var(--os-text-3); font-size: 11.5px; cursor: pointer; white-space: nowrap;
}
.cra__pill:hover:not(:disabled) { border-color: var(--os-primary); color: var(--os-primary); }
.cra__pill.is-active { border-color: transparent; background: var(--os-text); color: var(--gn-card); font-weight: 500; }
.cra__pill:disabled { opacity: 0.5; cursor: not-allowed; }
.cra__warns {
  margin: 8px auto 0; max-width: 560px; padding-left: 18px; text-align: left;
  color: var(--os-warn); font-size: 12px; line-height: 1.5;
}
.cra__detected {
  padding: 2px 8px; border-radius: 999px; background: var(--os-bg-subtle);
  color: var(--os-text-3); font-size: 11px; white-space: nowrap;
}
.cra__rerun {
  height: 27px; padding: 0 11px; border: 1px solid var(--os-border); border-radius: 7px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 12px; cursor: pointer; white-space: nowrap;
}
.cra__rerun:hover:not(:disabled) { border-color: var(--os-primary); color: var(--os-primary); }
.cra__panel {
  padding: 12px 14px; border: 1px solid var(--os-border-soft); border-radius: 10px; background: var(--gn-card);
}
.cra__empty {
  padding: 24px 16px; border: 1px dashed var(--os-border); border-radius: 10px;
  background: var(--gn-card); text-align: center; font-size: 12.5px; color: var(--os-text-2);
}
.cra__empty-ops { display: flex; justify-content: center; gap: 8px; flex-wrap: wrap; margin-top: 10px; }
.cra__empty-ops button {
  height: 28px; padding: 0 12px; border: 1px solid var(--os-border); border-radius: 7px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 12px; cursor: pointer;
}
.cra__empty-ops button.is-primary { border-color: var(--os-primary); color: var(--os-primary); }
</style>
