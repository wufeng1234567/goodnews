<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import {
  analyzeCommentInsights,
  type CollectResponse,
  type CommentInsightsResult,
  type CommentJobView
} from '@/api/resources'
import CommentInsightsPanel from '@/components/CommentInsightsPanel.vue'

const props = defineProps<{
  result: CollectResponse | null
  tableRows: Array<{
    platformCommentId: string
    parentPlatformCommentId: string | null
    text: string
    likeCount: number
    replyCount: number
  }>
  job: CommentJobView | null
  jobRunning: boolean
  loading: boolean
  error: string | null
  exportTip: string | null
}>()

const emit = defineEmits<{
  (event: 'stop-job'): void
  (event: 'export', format: 'md' | 'xlsx' | 'txt'): void
}>()

const insightOpen = ref(false)
const insightLoading = ref(false)
const insightError = ref<string | null>(null)
const insightResult = ref<CommentInsightsResult | null>(null)
let insightController: AbortController | null = null

function resetInsights() {
  insightController?.abort()
  insightController = null
  insightOpen.value = false
  insightLoading.value = false
  insightError.value = null
  insightResult.value = null
}

watch(() => props.result, resetInsights)
onBeforeUnmount(() => insightController?.abort())

async function runInsights() {
  const contentId = props.result?.localContentId?.trim()
  if (!contentId) return
  insightController?.abort()
  const controller = new AbortController()
  insightController = controller
  insightOpen.value = true
  insightLoading.value = true
  insightError.value = null
  try {
    const res = await analyzeCommentInsights({ contentId }, { signal: controller.signal })
    if (controller.signal.aborted) return
    insightResult.value = res
  } catch (cause) {
    if (cause instanceof Error && cause.name === 'AbortError') return
    insightError.value = cause instanceof Error ? cause.message : '口碑洞察分析失败'
  } finally {
    if (insightController === controller) {
      insightLoading.value = false
      insightController = null
    }
  }
}

function toggleInsights() {
  if (insightLoading.value) return
  if (insightOpen.value) {
    insightOpen.value = false
    return
  }
  if (insightResult.value) {
    insightOpen.value = true
    return
  }
  void runInsights()
}

const WARNING_TEXT: Record<string, string> = {
  douyin_detail_unavailable: '抖音详情接口未启用，标题为分享页尽力获取结果',
  douyin_replies_need_login: '抖音楼中楼需要登录态，本次仅采集一级评论',
  douyin_replies_failed: '部分抖音楼中楼采集失败',
  xiaohongshu_detail_unavailable: '未捕获到小红书笔记详情，标题为占位',
  xiaohongshu_sub_comments_blocked:
    '小红书子评论接口触发风控（错误码 300013），本次仅保留已加载的楼中楼，请稍后降低频率重试',
  xiaohongshu_replies_partial: '小红书部分楼中楼未展开（页面未加载完）',
  xiaohongshu_truncated: '已达到评论数量上限',
  xiaohongshu_comments_empty: '未捕获到评论，可能该笔记已关闭评论'
}

function warningText(key: string): string {
  return WARNING_TEXT[key] ?? key
}
</script>

<template>
  <section class="lcr">
    <div v-if="job" class="lcr__job" role="status">
      <span v-if="jobRunning">后台采集中：已采集 {{ job.total }} 条（进度 {{ job.progress }}%）</span>
      <span v-else-if="job.status === 'completed'">全量采集完成：共 {{ job.total }} 条</span>
      <span v-else-if="job.status === 'cancelled'">已停止采集，已采集的数据仍保存在本地</span>
      <span v-else-if="job.status === 'failed'">{{ job.error ?? '采集失败' }}</span>
      <button v-if="jobRunning" type="button" class="lcr__stop" @click="emit('stop-job')">
        停止采集
      </button>
    </div>

    <p v-if="error" class="lcr__error">{{ error }}</p>

    <div v-if="loading && !result && !jobRunning" class="lcr__skeletons" aria-busy="true">
      <div v-for="n in 4" :key="n" class="lcr__sk" />
    </div>

    <p v-else-if="!result && !job && !error" class="lcr__empty">
      已识别内容链接，点击右上角「采评论」或「全量」开始抓取评论。
    </p>

    <div v-if="result" class="lcr__card">
      <header class="lcr__head">
        <div>
          <h3>{{ result.content.title }}</h3>
          <p class="lcr__meta">
            {{ result.content.platform }} · {{ result.content.author ?? '未知作者' }} · 共
            {{ result.totalFetched }} 条 ·
            <a :href="result.content.url" target="_blank" rel="noreferrer">打开原链接 ↗</a>
          </p>
        </div>
        <div class="lcr__exports">
          <button
            type="button"
            class="lcr__insight-btn"
            :disabled="insightLoading || !result.localContentId"
            title="提炼评论正负痛点、高频疑问与宣推选题"
            @click="toggleInsights"
          >
            {{ insightLoading ? '洞察中…' : insightOpen ? '收起洞察' : '口碑洞察' }}
          </button>
          <button type="button" @click="emit('export', 'md')">导出 MD</button>
          <button type="button" @click="emit('export', 'xlsx')">导出 Excel</button>
          <button type="button" @click="emit('export', 'txt')">导出 TXT</button>
        </div>
      </header>

      <ul v-if="result.warnings.length > 0" class="lcr__warnings">
        <li v-for="warning in result.warnings" :key="warning">{{ warningText(warning) }}</li>
      </ul>

      <p v-if="exportTip" class="lcr__tip">{{ exportTip }}</p>

      <div v-if="insightOpen" class="lcr__insights">
        <CommentInsightsPanel
          :result="insightResult"
          :loading="insightLoading"
          :error="insightError"
          closable
          retryable
          @close="insightOpen = false"
          @retry="void runInsights()"
        />
      </div>

      <div class="lcr__table-wrap">
        <table class="lcr__table">
          <thead>
            <tr>
              <th>点赞</th>
              <th>回复</th>
              <th>评论内容</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="comment in tableRows" :key="comment.platformCommentId">
              <td>{{ comment.likeCount }}</td>
              <td>{{ comment.replyCount }}</td>
              <td class="lcr__text" :class="{ 'is-reply': comment.parentPlatformCommentId !== null }">
                {{ comment.text }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </section>
</template>

<style scoped>
.lcr { display: flex; flex-direction: column; gap: 10px; }
.lcr__job {
  display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
  padding: 8px 12px; border: 1px solid var(--os-border-soft); border-radius: 9px;
  background: var(--os-bg-subtle); color: var(--os-text-2); font-size: 12.5px;
}
.lcr__stop {
  height: 26px; padding: 0 10px; border: 1px solid var(--os-border); border-radius: 6px;
  background: var(--gn-card); color: var(--os-danger); font-size: 12px; cursor: pointer;
}
.lcr__error { margin: 0; color: var(--os-danger); font-size: 12.5px; }
.lcr__empty { margin: 22px 0; text-align: center; color: var(--os-text-4); font-size: 13px; }
.lcr__skeletons { display: flex; flex-direction: column; gap: 8px; }
.lcr__sk {
  height: 46px; border-radius: 8px;
  background: linear-gradient(90deg, var(--os-bg-subtle) 25%, rgba(148, 163, 184, 0.14) 50%, var(--os-bg-subtle) 75%);
  background-size: 200% 100%; animation: lcr-shimmer 1.3s infinite linear;
}
.lcr__card {
  border: 1px solid var(--os-border-soft); border-radius: 10px;
  background: var(--gn-card); padding: 13px 15px; display: flex; flex-direction: column; gap: 10px;
}
.lcr__head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
.lcr__head h3 { margin: 0; font-size: 14.5px; color: var(--os-text); }
.lcr__meta { margin: 4px 0 0; font-size: 12px; color: var(--os-text-3); }
.lcr__meta a { color: var(--os-primary); text-decoration: none; }
.lcr__meta a:hover { text-decoration: underline; }
.lcr__exports { display: flex; gap: 6px; flex-wrap: wrap; }
.lcr__exports button {
  height: 28px; padding: 0 10px; border: 1px solid var(--os-border); border-radius: 7px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 12px; cursor: pointer;
}
.lcr__exports button:hover { border-color: var(--os-primary); color: var(--os-primary); }
.lcr__exports .lcr__insight-btn {
  border-color: transparent; background: var(--os-primary); color: #fff; font-weight: 500;
}
.lcr__exports .lcr__insight-btn:hover:not(:disabled) { background: var(--os-primary-hover); color: #fff; }
.lcr__exports .lcr__insight-btn:disabled { opacity: 0.55; cursor: not-allowed; }
.lcr__insights { padding-top: 10px; border-top: 1px solid var(--os-border-soft); }
.lcr__warnings { margin: 0; padding-left: 18px; color: var(--os-warn); font-size: 12px; }
.lcr__tip { margin: 0; font-size: 12px; color: var(--os-text-3); }
.lcr__table-wrap { max-height: 420px; overflow: auto; border-top: 1px solid var(--os-border-soft); }
.lcr__table-wrap::-webkit-scrollbar { width: 4px; height: 4px; }
.lcr__table-wrap::-webkit-scrollbar-track { background: transparent; }
.lcr__table-wrap::-webkit-scrollbar-thumb { background: transparent; border-radius: 999px; }
.lcr__table-wrap:hover::-webkit-scrollbar-thumb { background: rgba(22, 29, 41, 0.16); }
.lcr__table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
.lcr__table th, .lcr__table td {
  padding: 8px 6px; border-bottom: 1px solid var(--os-border-soft); text-align: left; vertical-align: top;
}
.lcr__table th {
  position: sticky; top: 0; background: var(--gn-card); color: var(--os-text-4); font-weight: 500; font-size: 11.5px;
}
.lcr__table th:nth-child(1), .lcr__table td:nth-child(1),
.lcr__table th:nth-child(2), .lcr__table td:nth-child(2) { width: 56px; white-space: nowrap; }
.lcr__text { white-space: pre-wrap; color: var(--os-text); line-height: 1.45; }
.lcr__text.is-reply { padding-left: 20px; color: var(--os-text-2); }
@keyframes lcr-shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
</style>
