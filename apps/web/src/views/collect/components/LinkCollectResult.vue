<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import {
  analyzeCommentInsights,
  type CollectResponse,
  type CommentInsightsResult,
  type CommentJobView
} from '@/api/resources'
import CommentInsightsPanel from '@/components/CommentInsightsPanel.vue'

type CommentFilterMode = 'all' | 'parent' | 'reply'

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
  autoAnalyze?: boolean
}>()

const emit = defineEmits<{
  (event: 'stop-job'): void
  (event: 'export', format: 'md' | 'xlsx' | 'txt'): void
  (event: 'go-review-import'): void
}>()

const insightOpen = ref(false)
const insightLoading = ref(false)
const insightError = ref<string | null>(null)
const insightResult = ref<CommentInsightsResult | null>(null)
const commentFilter = ref<CommentFilterMode>('all')
let insightController: AbortController | null = null

const hasComments = computed(
  () => props.tableRows.length > 0 && (props.result?.totalFetched ?? 0) > 0
)

const isEcommerceResult = computed(
  () => props.result?.content.platform === 'taobao' || props.result?.content.platform === 'jd'
)
const replyGroupLabel = computed(() => (isEcommerceResult.value ? '追评/回复' : '楼中楼'))

const fetchStats = computed(() => props.result?.fetchStats ?? null)

const parentRowCount = computed(
  () => props.tableRows.filter((row) => row.parentPlatformCommentId === null).length
)
const replyRowCount = computed(
  () => props.tableRows.filter((row) => row.parentPlatformCommentId !== null).length
)
const filteredRows = computed(() => {
  if (commentFilter.value === 'parent') {
    return props.tableRows.filter((row) => row.parentPlatformCommentId === null)
  }
  if (commentFilter.value === 'reply') {
    return props.tableRows.filter((row) => row.parentPlatformCommentId !== null)
  }
  return props.tableRows
})

const METRIC_LABELS: Record<string, string> = {
  likes: '赞',
  collects: '收藏',
  comments: '评论',
  shares: '分享'
}

function formatMetricCount(value: number): string {
  if (value >= 10000) return `${(value / 10000).toFixed(1).replace(/\.0$/, '')}万`
  return String(value)
}

const rawSummary = computed(() => {
  const raw = props.result?.content.raw
  if (!raw) return null
  const desc = typeof raw.desc === 'string' ? raw.desc.trim() : ''
  const tags = Array.isArray(raw.tags)
    ? raw.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
    : []
  const metricSource = raw.metrics ?? raw.stats
  const metrics = metricSource
    ? Object.entries(metricSource)
        .filter(([, val]) => typeof val === 'number' && Number.isFinite(val))
        .map(([key, val]) => ({
          key,
          label: METRIC_LABELS[key] ?? key,
          value: formatMetricCount(val)
        }))
    : []
  if (!desc && tags.length === 0 && metrics.length === 0) return null
  return { desc, tags, metrics }
})

function resetInsights() {
  insightController?.abort()
  insightController = null
  insightOpen.value = false
  insightLoading.value = false
  insightError.value = null
  insightResult.value = null
}

watch(
  () => props.result,
  (next) => {
    resetInsights()
    commentFilter.value = 'all'
    if (
      props.autoAnalyze &&
      next &&
      next.localContentId?.trim() &&
      next.totalFetched > 0 &&
      ((next.rows?.length ?? 0) > 0 || next.comments.length > 0)
    ) {
      void nextTick().then(() => runInsights())
    }
  }
)
onBeforeUnmount(() => insightController?.abort())

async function runInsights() {
  const contentId = props.result?.localContentId?.trim()
  const hasAny =
    hasComments.value ||
    (props.result?.comments.length ?? 0) > 0 ||
    (props.result?.rows?.length ?? 0) > 0
  if (!contentId || !hasAny) return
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
  if (insightLoading.value || !hasComments.value) return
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
  douyin_guest_mode: '抖音免登录访客模式：详情来自移动分享页，评论受匿名限制（安全无封号风险）',
  douyin_browser_assisted: '已通过本机隔离浏览器安全补齐抖音父热评与高赞楼中楼',
  douyin_rate_limited: '抖音触发频控保护（已自动进入 15 分钟冷却）',
  bilibili_rate_limited: 'B 站接口频控限流（-412/-352），已自动停机保留已采数据',
  bilibili_wbi_fallback: 'WBI 签名未就绪，已回退 classic 评论接口',
  bilibili_guest_top_preview:
    'B站匿名访客仅返回前 3–4 条置顶/父热评（楼中楼热评已完整展开）；设置页登录可解锁多页父评',
  xiaohongshu_detail_unavailable: '未捕获到小红书笔记详情，标题为占位',
  xiaohongshu_zero_login_note_only:
    '免登录安全模式：仅提取笔记正文、标签与公开互动，零封号风险；如需分析评论请用「评价文本导入」',
  xiaohongshu_risk_cooldown: '小红书触发风控冷却（6小时内自动禁用评论抓包，保护账号）',
  xiaohongshu_sub_comments_blocked:
    '小红书子评论接口触发风控（错误码 300013），本次仅保留已加载的楼中楼，请稍后降低频率重试',
  xiaohongshu_replies_partial: '小红书部分楼中楼未展开（页面未加载完）',
  xiaohongshu_truncated: '已达到评论数量上限',
  xiaohongshu_comments_empty: '未捕获到评论，可能该笔记已关闭评论',
  taobao_auth_or_paste_required:
    '未绑定淘宝/天猫小号：默认安全探测不发全量评接口，可在设置页小号登录或改用右侧零风控「评价文本/JSON导入」',
  taobao_risk_cooldown:
    '淘宝/天猫触发风控验证，已立即熔断保护并进入 6 小时冷却；请直接粘贴页面评价或 Network JSON 分析',
  jd_auth_or_paste_required:
    '京东匿名态受限未拉取全量评价，可在设置页登录小号、勾选小号低频取评，或改用零风控「评价文本/JSON导入」',
  jd_risk_cooldown: '京东触发频率/安全限制，已熔断冷却 2 小时保护账号'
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
      粘贴社媒链接后点击右上角按钮即可定向采集，结果与导出均展示在此处。
    </p>

    <div v-if="result" class="lcr__card">
      <header class="lcr__head">
        <div class="lcr__title-wrap">
          <h3>{{ result.content.title }}</h3>
          <p class="lcr__meta">
            {{ result.content.platform }} · {{ result.content.author ?? '未知作者' }} · 共
            {{ result.totalFetched }} 条评论 ·
            <a :href="result.content.url" target="_blank" rel="noreferrer">打开原链接 ↗</a>
          </p>
          <p v-if="fetchStats" class="lcr__stats-line">
            实际请求 {{ fetchStats.totalRequestsUsed }}/{{ fetchStats.requestBudget }} 次 · 父评
            {{ fetchStats.parentCommentsCount }} 条 · {{ replyGroupLabel }}
            {{ fetchStats.replyCommentsCount }} 条（{{
              fetchStats.sortMode === 'hot' ? '热评排序' : '最新排序'
            }}）
          </p>
        </div>
        <div class="lcr__exports">
          <button
            type="button"
            class="lcr__insight-btn"
            :disabled="insightLoading || !result.localContentId || !hasComments"
            :title="
              hasComments
                ? '提炼评论正负痛点、高频疑问与宣推选题'
                : '需有至少 1 条评论才可做口碑洞察，请改用「评价文本导入」'
            "
            @click="toggleInsights"
          >
            {{ insightLoading ? '洞察中…' : insightOpen ? '收起洞察' : '口碑洞察' }}
          </button>
          <button type="button" @click="emit('export', 'md')">导出 MD</button>
          <button type="button" @click="emit('export', 'xlsx')">导出 Excel</button>
          <button type="button" @click="emit('export', 'txt')">导出 TXT</button>
        </div>
      </header>

      <div v-if="rawSummary" class="lcr__summary">
        <div v-if="rawSummary.metrics.length > 0" class="lcr__metrics">
          <span v-for="m in rawSummary.metrics" :key="m.key" class="lcr__metric">
            {{ m.label }} <strong>{{ m.value }}</strong>
          </span>
        </div>
        <p v-if="rawSummary.desc" class="lcr__desc">{{ rawSummary.desc }}</p>
        <div v-if="rawSummary.tags.length > 0" class="lcr__tags">
          <span v-for="tag in rawSummary.tags" :key="tag" class="lcr__tag">#{{ tag }}</span>
        </div>
      </div>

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

      <div v-if="tableRows.length === 0" class="lcr__no-comments">
        <span>未抓取到评论数据（已提取正文与公开信息）；如需分析评论请使用评价文本导入。</span>
        <button type="button" class="lcr__go-import" @click="emit('go-review-import')">
          去评价文本导入分析评论 →
        </button>
      </div>

      <div v-else class="lcr__table-section">
        <div class="lcr__filter-bar" role="tablist" aria-label="评论层级筛选">
          <button
            type="button"
            class="lcr__filter-pill"
            :class="{ 'is-active': commentFilter === 'all' }"
            @click="commentFilter = 'all'"
          >
            全部 ({{ tableRows.length }})
          </button>
          <button
            type="button"
            class="lcr__filter-pill"
            :class="{ 'is-active': commentFilter === 'parent' }"
            @click="commentFilter = 'parent'"
          >
            仅父热评 ({{ parentRowCount }})
          </button>
          <button
            type="button"
            class="lcr__filter-pill"
            :class="{ 'is-active': commentFilter === 'reply' }"
            @click="commentFilter = 'reply'"
          >
            {{ isEcommerceResult ? `仅追评/回复 (${replyRowCount})` : `仅楼中楼热评 (${replyRowCount})` }}
          </button>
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
              <tr v-if="filteredRows.length === 0">
                <td colspan="3" class="lcr__filter-empty">当前筛选下暂无评论</td>
              </tr>
              <tr v-for="comment in filteredRows" :key="comment.platformCommentId">
                <td>{{ comment.likeCount }}</td>
                <td>{{ comment.replyCount }}</td>
                <td class="lcr__text" :class="{ 'is-reply': comment.parentPlatformCommentId !== null }">
                  <span v-if="comment.parentPlatformCommentId !== null" class="lcr__reply-tag">
                    ↳ {{ replyGroupLabel }}
                  </span>
                  {{ comment.text }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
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
.lcr__title-wrap { min-width: 0; flex: 1; }
.lcr__head h3 { margin: 0; font-size: 14.5px; color: var(--os-text); word-break: break-word; }
.lcr__meta { margin: 4px 0 0; font-size: 12px; color: var(--os-text-3); }
.lcr__meta a { color: var(--os-primary); text-decoration: none; }
.lcr__meta a:hover { text-decoration: underline; }
.lcr__stats-line {
  margin: 4px 0 0; padding: 3px 8px; border-radius: 6px; background: var(--os-bg-subtle);
  color: var(--os-text-2); font-size: 11.5px; font-variant-numeric: tabular-nums; display: inline-block;
}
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
.lcr__summary {
  display: flex; flex-direction: column; gap: 7px; padding: 9px 11px;
  border-radius: 8px; background: var(--os-bg-subtle);
}
.lcr__metrics { display: flex; flex-wrap: wrap; gap: 10px 14px; font-size: 12px; color: var(--os-text-3); }
.lcr__metric strong { color: var(--os-text); font-weight: 600; font-variant-numeric: tabular-nums; }
.lcr__desc {
  margin: 0; max-height: 150px; overflow-y: auto; white-space: pre-wrap; word-break: break-word;
  font-size: 12.5px; line-height: 1.55; color: var(--os-text-2);
}
.lcr__tags { display: flex; flex-wrap: wrap; gap: 5px; }
.lcr__tag {
  padding: 1px 7px; border-radius: 999px; background: var(--gn-card);
  border: 1px solid var(--os-border-soft); color: var(--os-text-3); font-size: 11px;
}
.lcr__insights { padding-top: 10px; border-top: 1px solid var(--os-border-soft); }
.lcr__warnings { margin: 0; padding-left: 18px; color: var(--os-warn); font-size: 12px; line-height: 1.5; }
.lcr__tip { margin: 0; font-size: 12px; color: var(--os-text-3); }
.lcr__no-comments {
  display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
  padding: 9px 12px; border-radius: 8px; border: 1px dashed var(--os-border);
  background: var(--os-bg-subtle); font-size: 12px; color: var(--os-text-2);
}
.lcr__go-import {
  height: 26px; padding: 0 10px; border: 1px solid var(--os-primary); border-radius: 6px;
  background: var(--gn-card); color: var(--os-primary); font-size: 12px; font-weight: 500; cursor: pointer; white-space: nowrap;
}
.lcr__go-import:hover { background: var(--gn-accent-soft); }
.lcr__table-section { display: flex; flex-direction: column; gap: 6px; border-top: 1px solid var(--os-border-soft); padding-top: 8px; }
.lcr__filter-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.lcr__filter-pill {
  height: 24px; padding: 0 9px; border: 1px solid var(--os-border-soft); border-radius: 999px;
  background: var(--os-bg-subtle); color: var(--os-text-3); font-size: 11.5px; cursor: pointer; white-space: nowrap;
}
.lcr__filter-pill:hover { border-color: var(--os-primary); color: var(--os-primary); }
.lcr__filter-pill.is-active {
  border-color: transparent; background: var(--gn-accent-soft); color: var(--os-primary); font-weight: 600;
}
.lcr__filter-empty { text-align: center; color: var(--os-text-4); padding: 16px 0; font-size: 12px; }
.lcr__table-wrap { max-height: 420px; overflow: auto; }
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
.lcr__reply-tag {
  display: inline-block; margin-right: 6px; padding: 0 5px; border-radius: 4px;
  background: var(--gn-accent-soft); color: var(--os-primary); font-size: 10.5px; font-weight: 600;
}
@keyframes lcr-shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
</style>
