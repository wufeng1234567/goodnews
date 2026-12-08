<script setup lang="ts">
import { computed, inject, onBeforeUnmount, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { analyzeCommentInsights, type CommentInsightsResult } from '@/api/resources'
import CommentInsightsPanel from '@/components/CommentInsightsPanel.vue'
import { COLLECT_RECORD_CTX_KEY } from './composables/collect-record-context'

type PerspectiveMode = 'auto' | 'discussion' | 'commerce' | 'daily_care'

const ctx = inject(COLLECT_RECORD_CTX_KEY)!
const router = useRouter()

const perspective = ref<PerspectiveMode>('auto')
const loading = ref(false)
const error = ref<string | null>(null)
const result = ref<CommentInsightsResult | null>(null)
let controller: AbortController | null = null

const record = computed(() => ctx.detail.value?.record ?? null)

function syncPerspectiveFromResult(res: CommentInsightsResult | null) {
  if (!res) return
  if (res.source.category === 'daily_care') perspective.value = 'daily_care'
  else if (res.source.scene === 'discussion') perspective.value = 'discussion'
  else if (res.source.scene === 'commerce') perspective.value = 'commerce'
}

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
    if (selected === 'auto') syncPerspectiveFromResult(res)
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
  () => ctx.detail.value,
  (next) => {
    controller?.abort()
    controller = null
    error.value = null
    if (!next) {
      result.value = null
      return
    }
    if (next.insights) {
      result.value = next.insights
      syncPerspectiveFromResult(next.insights)
      return
    }
    result.value = null
    if (next.record.commentCount > 0) {
      perspective.value = 'auto'
      void runAnalysis(false)
    }
  },
  { immediate: true }
)

function onChangePerspective(next: PerspectiveMode) {
  if (perspective.value === next || loading.value) return
  perspective.value = next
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
      <div class="cra__empty-ops">
        <button type="button" @click="void router.push(`/collect/records/${encodeURIComponent(record.id)}/raw`)">
          查看已提取正文
        </button>
        <button type="button" class="is-primary" @click="void router.push('/collect?tab=reviews')">
          去「评价文本导入」分析复制的评论 →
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
            @click="onChangePerspective('auto')"
          >
            自动识别
          </button>
          <button
            type="button"
            class="cra__pill"
            :class="{ 'is-active': perspective === 'discussion' }"
            :disabled="loading"
            @click="onChangePerspective('discussion')"
          >
            通用讨论
          </button>
          <button
            type="button"
            class="cra__pill"
            :class="{ 'is-active': perspective === 'commerce' }"
            :disabled="loading"
            @click="onChangePerspective('commerce')"
          >
            通用消费
          </button>
          <button
            type="button"
            class="cra__pill"
            :class="{ 'is-active': perspective === 'daily_care' }"
            :disabled="loading"
            @click="onChangePerspective('daily_care')"
          >
            日化洗护
          </button>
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
