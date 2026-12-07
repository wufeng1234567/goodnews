<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type {
  CommentInsightDimensionSummary,
  CommentInsightSnippet,
  CommentInsightSourcePlatform,
  CommentInsightsResult
} from '@/api/resources'
import CommentThreadInsightsSection from './CommentThreadInsightsSection.vue'

type PromoTab = 'topics' | 'faq' | 'quotes'
type QuoteStanceTab = 'complaint' | 'praise' | 'question' | 'parentHot' | 'replyHot'

const PLATFORM_LABELS: Record<CommentInsightSourcePlatform, string> = {
  bilibili: 'B站',
  douyin: '抖音',
  xiaohongshu: '小红书',
  taobao: '淘宝',
  jd: '京东',
  pasted: '粘贴评价',
  other: '其他'
}

const props = defineProps<{
  result: CommentInsightsResult | null
  loading?: boolean
  error?: string | null
  closable?: boolean
  retryable?: boolean
}>()

const emit = defineEmits<{
  close: []
  retry: []
}>()

const openDims = ref<Record<string, boolean>>({})
const activeTab = ref<PromoTab>('topics')
const quoteTab = ref<QuoteStanceTab>('complaint')
const copiedMd = ref(false)
const exportedMd = ref(false)
const copiedIdeaIdx = ref<number | null>(null)

const timers: number[] = []

function scheduleFlagReset(fn: () => void, ms = 1600) {
  const id = window.setTimeout(fn, ms)
  timers.push(id)
}

onBeforeUnmount(() => {
  for (const id of timers) window.clearTimeout(id)
})

const sourceLabel = computed(() => {
  const src = props.result?.source
  if (!src) return ''
  return src.productName?.trim() || src.title?.trim() || PLATFORM_LABELS[src.platform]
})

const platformLabel = computed(() => {
  const platform = props.result?.source.platform
  return platform ? PLATFORM_LABELS[platform] : ''
})

const categoryLabel = computed(() =>
  props.result?.source.category === 'daily_care' ? '日化洗护' : '通用消费'
)

const totalSignalQuotes = computed(() => {
  const r = props.result
  if (!r) return 0
  return r.topComplaints.length + r.topPraises.length + r.topQuestions.length
})

const sentimentTotal = computed(() => {
  const s = props.result?.stats
  if (!s) return 0
  return s.praiseCount + s.complaintCount + s.questionCount
})

const dimsWithQuotes = computed(() =>
  (props.result?.dimensions ?? []).filter((d) => d.sampleQuotes.length > 0)
)

const allDimsOpen = computed(
  () => dimsWithQuotes.value.length > 0 && dimsWithQuotes.value.every((d) => openDims.value[d.key])
)

const activeQuotes = computed<CommentInsightSnippet[]>(() => {
  const r = props.result
  if (!r) return []
  if (quoteTab.value === 'praise') return r.topPraises
  if (quoteTab.value === 'question') return r.topQuestions
  if (quoteTab.value === 'parentHot') return r.topParentHot ?? []
  if (quoteTab.value === 'replyHot') return r.topReplyHot ?? []
  return r.topComplaints
})

const markdownContent = computed(() => {
  const r = props.result
  if (!r) return ''
  if (r.markdownBrief?.trim()) return r.markdownBrief
  return `# ${sourceLabel.value || '口碑洞察'}\n\n- 有效评论：${r.stats.effectiveCount}\n- 折叠水评：${r.stats.collapsedWaterCount}\n- 正向夸赞：${r.stats.praiseCount}\n- 负面吐槽：${r.stats.complaintCount}\n- 高频疑问：${r.stats.questionCount}\n`
})

watch(
  () => props.result,
  (next) => {
    openDims.value = {}
    if (!next) return
    const withQuotes = next.dimensions.filter((d) => d.sampleQuotes.length > 0)
    const defaultDim =
      withQuotes.find((d) => d.complaintCount > 0) ?? withQuotes[0]
    if (defaultDim) openDims.value = { [defaultDim.key]: true }

    if (next.topicIdeas.length > 0) activeTab.value = 'topics'
    else if (next.faqItems.length > 0) activeTab.value = 'faq'
    else activeTab.value = 'quotes'

    if (next.topComplaints.length > 0) quoteTab.value = 'complaint'
    else if (next.topPraises.length > 0) quoteTab.value = 'praise'
    else if (next.topQuestions.length > 0) quoteTab.value = 'question'
    else if (next.topParentHot?.length) quoteTab.value = 'parentHot'
    else if (next.topReplyHot?.length) quoteTab.value = 'replyHot'
    else quoteTab.value = 'question'
  },
  { immediate: true }
)

function toggleDim(key: string) {
  openDims.value = { ...openDims.value, [key]: !openDims.value[key] }
}

function toggleAllDims() {
  const target = !allDimsOpen.value
  const next: Record<string, boolean> = {}
  for (const dim of dimsWithQuotes.value) next[dim.key] = target
  openDims.value = next
}

function barPct(part: number, total: number): string {
  if (total <= 0 || part <= 0) return '0%'
  return `${Math.max(4, Math.round((part / total) * 100))}%`
}

function dimTotalSentiment(dim: CommentInsightDimensionSummary): number {
  return Math.max(dim.praiseCount + dim.complaintCount + dim.questionCount, dim.totalHits, 1)
}

function formatLocalYmd(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

async function copyMarkdown() {
  const text = markdownContent.value
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    copiedMd.value = true
    scheduleFlagReset(() => {
      copiedMd.value = false
    })
  } catch {
    window.prompt('复制 Markdown 简报', text)
  }
}

function exportMarkdown() {
  const text = markdownContent.value
  if (!text) return
  const filename = `goodnews-insights-${formatLocalYmd(new Date())}.md`
  const blobUrl = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = blobUrl
  link.download = filename
  link.click()
  scheduleFlagReset(() => URL.revokeObjectURL(blobUrl), 1000)
  exportedMd.value = true
  scheduleFlagReset(() => {
    exportedMd.value = false
  })
}

async function copyHookTitle(title: string, index: number) {
  try {
    await navigator.clipboard.writeText(title)
    copiedIdeaIdx.value = index
    scheduleFlagReset(() => {
      if (copiedIdeaIdx.value === index) copiedIdeaIdx.value = null
    })
  } catch {
    window.prompt('复制标题钩子', title)
  }
}
</script>

<template>
  <section class="cip" aria-label="评论口碑洞察">
    <div v-if="loading" class="cip-loading" role="status" aria-busy="true">
      <p class="cip-progress">
        <span class="cip-dot" aria-hidden="true" />
        <span>正在折叠水评并提炼维度痛点与宣推选题…</span>
      </p>
      <div class="cip-sk-row" aria-hidden="true">
        <div class="cip-sk cip-sk--stat" />
        <div class="cip-sk cip-sk--stat" />
        <div class="cip-sk cip-sk--stat" />
        <div class="cip-sk cip-sk--stat" />
      </div>
      <div class="cip-sk-col" aria-hidden="true">
        <div class="cip-sk cip-sk--line" />
        <div class="cip-sk cip-sk--line" />
        <div class="cip-sk cip-sk--block" />
      </div>
    </div>

    <div v-else-if="error" class="cip-err" role="alert">
      <p class="cip-err__msg">{{ error }}</p>
      <div class="cip-err__ops">
        <button v-if="retryable" type="button" class="cip-btn" @click="emit('retry')">重试</button>
        <button v-if="closable" type="button" class="cip-btn" @click="emit('close')">收起</button>
      </div>
    </div>

    <template v-else-if="result">
      <header class="cip-head">
        <div class="cip-head__info">
          <strong class="cip-head__title">口碑洞察</strong>
          <span v-if="sourceLabel" class="cip-tag">{{ sourceLabel }}</span>
          <span v-if="platformLabel && platformLabel !== sourceLabel" class="cip-tag is-soft">
            {{ platformLabel }}
          </span>
          <span class="cip-tag is-soft" title="自动识别的评价分析品类">{{ categoryLabel }}</span>
        </div>
        <div class="cip-head__ops">
          <button type="button" class="cip-btn" title="复制 Markdown 洞察简报，便于直接粘贴至协作文档" @click="void copyMarkdown()">
            {{ copiedMd ? '已复制' : '复制 MD' }}
          </button>
          <button type="button" class="cip-btn cip-btn--accent" title="下载 Markdown 简报，可直接存入 MyVibe 文档库" @click="exportMarkdown">
            {{ exportedMd ? '已导出' : '导出 MD' }}
          </button>
          <button v-if="closable" type="button" class="cip-btn" title="收起口碑洞察面板" @click="emit('close')">收起</button>
        </div>
      </header>

      <div class="cip-stats">
        <div class="cip-stats__items">
          <div class="cip-metric" title="去除水评与无效短句后进入分析的有效评价数">
            <span class="cip-metric__label">有效评论</span>
            <strong class="cip-metric__num">{{ result.stats.effectiveCount }}</strong>
          </div>
          <div class="cip-metric" title="自动折叠的纯表情、刷屏、无意义凑字数评论">
            <span class="cip-metric__label">折叠水评</span>
            <strong class="cip-metric__num is-muted">{{ result.stats.collapsedWaterCount }}</strong>
          </div>
          <div class="cip-metric" title="明确夸赞效果、体验或表示回购的正向评论">
            <span class="cip-metric__label">正向夸赞</span>
            <strong class="cip-metric__num is-praise">{{ result.stats.praiseCount }}</strong>
          </div>
          <div class="cip-metric" title="反馈踩雷、瑕疵、不满或劝退的负面吐槽">
            <span class="cip-metric__label">负面吐槽</span>
            <strong class="cip-metric__num is-complaint">{{ result.stats.complaintCount }}</strong>
          </div>
          <div class="cip-metric" title="咨询成分、用法、适用人群或售后的高频疑问">
            <span class="cip-metric__label">高频疑问</span>
            <strong class="cip-metric__num is-question">{{ result.stats.questionCount }}</strong>
          </div>
        </div>
        <div v-if="sentimentTotal > 0" class="cip-ratio" aria-hidden="true">
          <span class="is-praise" :style="{ width: barPct(result.stats.praiseCount, sentimentTotal) }" />
          <span class="is-complaint" :style="{ width: barPct(result.stats.complaintCount, sentimentTotal) }" />
          <span class="is-question" :style="{ width: barPct(result.stats.questionCount, sentimentTotal) }" />
        </div>
      </div>

      <CommentThreadInsightsSection :hot-voice="result.hotVoice" :thread-debates="result.threadDebates" />

      <ul v-if="result.warnings.length > 0" class="cip-warnings">
        <li v-for="w in result.warnings" :key="w">{{ w }}</li>
      </ul>

      <section
        v-if="result.complianceReminders.length > 0"
        class="cip-compliance"
        aria-label="合规提醒"
      >
        <div class="cip-compliance__head" title="宣推脚本与商品页文案的广告法及平台规则提醒">
          <strong>合规提醒</strong>
          <span class="cip-count is-warn">{{ result.complianceReminders.length }}</span>
        </div>
        <ul class="cip-compliance__list">
          <li v-for="(tip, idx) in result.complianceReminders" :key="idx">{{ tip }}</li>
        </ul>
      </section>

      <section v-if="result.dimensions.length > 0" class="cip-group" aria-label="维度拆解">
        <header class="cip-group__head">
          <div class="cip-group__title">
            <span>维度拆解</span>
            <span class="cip-count">{{ result.dimensions.length }}</span>
          </div>
          <button
            v-if="dimsWithQuotes.length > 0"
            type="button"
            class="cip-pill-btn"
            @click="toggleAllDims"
          >
            {{ allDimsOpen ? '全部收起' : '全部展开' }}
          </button>
        </header>

        <div class="cip-dims">
          <div v-for="dim in result.dimensions" :key="dim.key" class="cip-dim">
            <button
              type="button"
              class="cip-dim__row"
              :disabled="dim.sampleQuotes.length === 0"
              :aria-expanded="Boolean(openDims[dim.key])"
              :title="dim.sampleQuotes.length > 0 ? '点击展开该维度的代表性原话' : '该维度暂无代表原话'"
              @click="dim.sampleQuotes.length > 0 && toggleDim(dim.key)"
            >
              <span class="cip-dim__name">
                <span
                  v-if="dim.sampleQuotes.length > 0"
                  class="cip-chevron"
                  :class="{ 'is-open': openDims[dim.key] }"
                >
                  ▸
                </span>
                <span>{{ dim.label }}</span>
                <span class="cip-dim__hits">{{ dim.totalHits }}</span>
              </span>

              <span class="cip-dim__bar" aria-hidden="true">
                <span class="is-praise" :style="{ width: barPct(dim.praiseCount, dimTotalSentiment(dim)) }" />
                <span class="is-complaint" :style="{ width: barPct(dim.complaintCount, dimTotalSentiment(dim)) }" />
                <span class="is-question" :style="{ width: barPct(dim.questionCount, dimTotalSentiment(dim)) }" />
              </span>

              <span class="cip-dim__nums">
                <span v-if="dim.praiseCount > 0" class="cip-mini is-praise" title="正向夸赞">
                  赞 {{ dim.praiseCount }}
                </span>
                <span v-if="dim.complaintCount > 0" class="cip-mini is-complaint" title="负面吐槽">
                  槽 {{ dim.complaintCount }}
                </span>
                <span v-if="dim.questionCount > 0" class="cip-mini is-question" title="高频疑问">
                  问 {{ dim.questionCount }}
                </span>
              </span>
            </button>

            <ul v-if="openDims[dim.key] && dim.sampleQuotes.length > 0" class="cip-dim__quotes">
              <li v-for="(q, idx) in dim.sampleQuotes" :key="idx" class="cip-dim__quote">
                {{ q }}
              </li>
            </ul>
          </div>
        </div>
      </section>

      <section class="cip-group" aria-label="宣推实战">
        <header class="cip-group__head cip-group__head--tabs">
          <div class="cip-tabs" role="tablist" aria-label="宣推实战视图">
            <button type="button" role="tab" class="cip-tab" :class="{ 'is-active': activeTab === 'topics' }" :aria-selected="activeTab === 'topics'" title="按痛点与高频卖点提炼的短视频或图文选题钩子" @click="activeTab = 'topics'">
              宣推选题 <span class="cip-tab__n">{{ result.topicIdeas.length }}</span>
            </button>
            <button type="button" role="tab" class="cip-tab" :class="{ 'is-active': activeTab === 'faq' }" :aria-selected="activeTab === 'faq'" title="买家反复追问的高频问题，适合置顶回复或口播解答" @click="activeTab = 'faq'">
              高频 FAQ <span class="cip-tab__n">{{ result.faqItems.length }}</span>
            </button>
            <button type="button" role="tab" class="cip-tab" :class="{ 'is-active': activeTab === 'quotes' }" :aria-selected="activeTab === 'quotes'" title="按负面吐槽、正向夸赞、高频疑问与热评层次切换查看代表原话" @click="activeTab = 'quotes'">
              高信号原话 <span class="cip-tab__n">{{ totalSignalQuotes }}</span>
            </button>
          </div>
        </header>

        <div v-if="activeTab === 'topics'" class="cip-scroll">
          <p v-if="result.topicIdeas.length === 0" class="cip-empty">暂无可提炼的宣推选题</p>
          <article v-for="(idea, idx) in result.topicIdeas" :key="idx" class="cip-row">
            <div class="cip-row__top">
              <span class="cip-angle">{{ idea.angle }}</span>
              <span class="cip-meta" title="支撑该选题方向的真实评价数">证据 {{ idea.evidenceCount }} 条</span>
              <button
                type="button"
                class="cip-copy-inline"
                title="复制标题钩子"
                @click="void copyHookTitle(idea.hookTitle, idx)"
              >
                {{ copiedIdeaIdx === idx ? '已复制' : '复制标题' }}
              </button>
            </div>
            <p class="cip-row__title">{{ idea.hookTitle }}</p>
            <p class="cip-row__sub">针对痛点：{{ idea.targetPain }}</p>
          </article>
        </div>

        <div v-else-if="activeTab === 'faq'" class="cip-scroll">
          <p v-if="result.faqItems.length === 0" class="cip-empty">暂无明显高频疑问</p>
          <article v-for="(item, idx) in result.faqItems" :key="idx" class="cip-row">
            <div class="cip-row__top">
              <span class="cip-q-badge">Q</span>
              <strong class="cip-row__title cip-row__title--inline">{{ item.question }}</strong>
              <span class="cip-meta cip-meta--right">提及 {{ item.frequency }} 次</span>
            </div>
            <p v-if="item.sampleComment" class="cip-row__quote">「{{ item.sampleComment }}」</p>
          </article>
        </div>

        <div v-else class="cip-quotes-wrap">
          <div class="cip-subtabs">
            <button type="button" class="cip-subtab is-complaint" :class="{ 'is-active': quoteTab === 'complaint' }" @click="quoteTab = 'complaint'">
              负面吐槽 ({{ result.topComplaints.length }})
            </button>
            <button type="button" class="cip-subtab is-praise" :class="{ 'is-active': quoteTab === 'praise' }" @click="quoteTab = 'praise'">
              正向夸赞 ({{ result.topPraises.length }})
            </button>
            <button type="button" class="cip-subtab is-question" :class="{ 'is-active': quoteTab === 'question' }" @click="quoteTab = 'question'">
              高频疑问 ({{ result.topQuestions.length }})
            </button>
            <button v-if="result.topParentHot?.length" type="button" class="cip-subtab is-hot" :class="{ 'is-active': quoteTab === 'parentHot' }" @click="quoteTab = 'parentHot'">
              父热评 ({{ result.topParentHot.length }})
            </button>
            <button v-if="result.topReplyHot?.length" type="button" class="cip-subtab is-hot" :class="{ 'is-active': quoteTab === 'replyHot' }" @click="quoteTab = 'replyHot'">
              楼中楼热评 ({{ result.topReplyHot.length }})
            </button>
          </div>

          <div class="cip-scroll cip-scroll--quotes">
            <p v-if="activeQuotes.length === 0" class="cip-empty">该分类暂无高信号原话</p>
            <article v-for="q in activeQuotes" :key="q.id" class="cip-row">
              <p v-if="q.isReply && q.parentQuote" class="cip-parent-quote">回复父评：{{ q.parentQuote }}</p>
              <p class="cip-quote-text">{{ q.text }}</p>
              <div class="cip-quote-meta">
                <span v-if="q.isReply" class="cip-reply-badge">↳ 楼中楼</span>
                <span v-for="d in q.dimensions.slice(0, 3)" :key="d" class="cip-dim-chip">{{ d }}</span>
                <span v-if="q.author" class="cip-meta">{{ q.author }}</span>
                <span v-if="q.likeCount > 0" class="cip-meta">{{ q.likeCount }} 赞</span>
                <span v-if="q.replyCount > 0" class="cip-meta">{{ q.replyCount }} 评</span>
              </div>
            </article>
          </div>
        </div>
      </section>
    </template>
  </section>
</template>

<style scoped>
.cip { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.cip-loading { display: flex; flex-direction: column; gap: 8px; padding: 6px 0; }
.cip-progress { margin: 0; display: flex; align-items: center; gap: 7px; font-size: 12.5px; color: var(--os-text-2); }
.cip-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--os-primary); flex: none; animation: cip-pulse 1.2s ease-in-out infinite; }
.cip-sk-row { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
.cip-sk-col { display: flex; flex-direction: column; gap: 7px; }
.cip-sk {
  border-radius: 7px;
  background: linear-gradient(90deg, var(--os-bg-subtle) 25%, rgba(148, 163, 184, 0.14) 50%, var(--os-bg-subtle) 75%);
  background-size: 200% 100%; animation: cip-shimmer 1.3s infinite linear;
}
.cip-sk--stat { height: 42px; }
.cip-sk--line { height: 30px; }
.cip-sk--block { height: 74px; }

.cip-err {
  display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
  padding: 9px 12px; border-radius: 8px; background: var(--os-bg-subtle);
}
.cip-err__msg { margin: 0; font-size: 12.5px; color: var(--os-danger); line-height: 1.45; }
.cip-err__ops { display: inline-flex; align-items: center; gap: 6px; }

.cip-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.cip-head__info { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; min-width: 0; }
.cip-head__title { font-size: 13.5px; color: var(--os-text); white-space: nowrap; }
.cip-tag {
  padding: 1px 7px; border-radius: 999px; background: var(--os-bg-subtle);
  color: var(--os-text-2); font-size: 11px; max-width: 240px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.cip-tag.is-soft { color: var(--os-text-3); }
.cip-head__ops { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; }

.cip-btn {
  height: 26px; padding: 0 9px; border: 1px solid var(--os-border); border-radius: 6px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 11.5px; cursor: pointer; white-space: nowrap;
}
.cip-btn:hover { border-color: var(--os-primary); color: var(--os-primary); }
.cip-btn--accent { border-color: color-mix(in srgb, var(--os-primary) 35%, transparent); color: var(--os-primary); }
.cip-btn--accent:hover { background: var(--gn-accent-soft); }

.cip-stats {
  display: flex; flex-direction: column; gap: 7px; padding: 9px 12px;
  border-radius: 8px; background: var(--os-bg-subtle);
}
.cip-stats__items { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 18px; }
.cip-metric { display: inline-flex; align-items: baseline; gap: 6px; }
.cip-metric__label { font-size: 11.5px; color: var(--os-text-3); white-space: nowrap; }
.cip-metric__num { font-size: 15px; font-weight: 600; color: var(--os-text); font-variant-numeric: tabular-nums; }
.cip-metric__num.is-muted { color: var(--os-text-3); }
.cip-metric__num.is-praise { color: var(--os-success); }
.cip-metric__num.is-complaint { color: var(--os-danger); }
.cip-metric__num.is-question { color: var(--os-warn); }

.cip-ratio { display: flex; height: 4px; border-radius: 999px; overflow: hidden; background: rgba(28, 25, 21, 0.08); }
.cip-ratio span, .cip-dim__bar span { display: block; height: 100%; }
.cip-ratio .is-praise, .cip-dim__bar .is-praise { background: var(--os-success); }
.cip-ratio .is-complaint, .cip-dim__bar .is-complaint { background: var(--os-danger); }
.cip-ratio .is-question, .cip-dim__bar .is-question { background: var(--os-warn); }

.cip-warnings { margin: 0; padding: 6px 12px 6px 26px; border-radius: 8px; background: var(--os-bg-subtle); color: var(--os-warn); font-size: 12px; line-height: 1.45; }
.cip-compliance { padding: 8px 11px; border-radius: 8px; background: var(--dsw-static-amber-100); display: flex; flex-direction: column; gap: 4px; }
.cip-compliance__head { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--os-warn); }
.cip-compliance__list { margin: 0; padding-left: 16px; display: flex; flex-direction: column; gap: 3px; font-size: 12px; color: var(--os-text-2); line-height: 1.45; }

.cip-group { display: flex; flex-direction: column; min-width: 0; }
.cip-group__head {
  position: sticky; top: 0; z-index: 2;
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 6px 2px; border-bottom: 1px solid var(--os-border-soft);
  background: rgba(255, 253, 248, 0.92); backdrop-filter: blur(8px);
}
.cip-group__head--tabs { padding: 5px 2px; }
.cip-group__title { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; color: var(--os-text-2); }
.cip-count {
  padding: 0 6px; border-radius: 999px; background: var(--os-bg-subtle);
  color: var(--os-text-3); font-size: 10.5px; font-weight: 600; font-variant-numeric: tabular-nums;
}
.cip-count.is-warn { background: var(--gn-card); color: var(--os-warn); }
.cip-pill-btn {
  padding: 1px 8px; border: 1px solid var(--os-border-soft); border-radius: 999px;
  background: transparent; color: var(--os-text-3); font-size: 11px; cursor: pointer; white-space: nowrap;
}
.cip-pill-btn:hover { border-color: var(--os-primary); color: var(--os-primary); }

.cip-dims { display: flex; flex-direction: column; }
.cip-dim { border-bottom: 1px solid var(--os-border-soft); }
.cip-dim:last-child { border-bottom: none; }
.cip-dim__row {
  width: 100%; display: grid; grid-template-columns: minmax(116px, auto) minmax(80px, 1fr) auto;
  align-items: center; gap: 10px; padding: 7px 4px; border: none; background: transparent;
  text-align: left; cursor: pointer; border-radius: 6px; transition: background 0.14s ease;
}
.cip-dim__row:hover:not(:disabled) { background: var(--os-bg-subtle); }
.cip-dim__row:disabled { cursor: default; }
.cip-dim__name { display: inline-flex; align-items: center; gap: 5px; font-size: 12.5px; font-weight: 500; color: var(--os-text); white-space: nowrap; }
.cip-chevron { display: inline-block; font-size: 10.5px; color: var(--os-text-4); transition: transform 0.16s ease; }
.cip-chevron.is-open { transform: rotate(90deg); color: var(--os-primary); }
.cip-dim__hits { font-size: 11px; color: var(--os-text-3); font-variant-numeric: tabular-nums; }
.cip-dim__bar { display: flex; height: 5px; border-radius: 999px; overflow: hidden; background: var(--os-bg-subtle); }
.cip-dim__nums { display: inline-flex; align-items: center; gap: 5px; flex-wrap: wrap; justify-content: flex-end; }
.cip-mini { padding: 1px 6px; border-radius: 4px; font-size: 10.5px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.cip-mini.is-praise { background: var(--dsw-static-green-100); color: var(--os-success); }
.cip-mini.is-complaint { background: var(--dsw-static-red-50); color: var(--os-danger); }
.cip-mini.is-question { background: var(--dsw-static-amber-100); color: var(--os-warn); }

.cip-dim__quotes {
  list-style: none; margin: 2px 0 8px 10px; padding: 2px 4px 2px 10px;
  border-left: 1px solid var(--os-border-soft); max-height: 180px; overflow-y: auto;
  display: flex; flex-direction: column; gap: 5px;
  scrollbar-width: thin; scrollbar-color: transparent transparent;
}
.cip-dim__quote {
  font-size: 12px; color: var(--os-text-2); line-height: 1.48;
  padding: 4px 7px; border-radius: 6px; white-space: pre-wrap; word-break: break-word;
}
.cip-dim__quote:hover { background: var(--os-bg-subtle); }

.cip-tabs { display: flex; flex-wrap: wrap; gap: 4px; }
.cip-tab {
  display: inline-flex; align-items: center; gap: 5px; height: 26px; padding: 0 10px;
  border: none; border-radius: 999px; background: transparent; color: var(--os-text-3);
  font-size: 12px; cursor: pointer; white-space: nowrap;
}
.cip-tab:hover { background: var(--os-bg-subtle); color: var(--os-text); }
.cip-tab.is-active { background: var(--os-text); color: var(--gn-card); font-weight: 500; }
.cip-tab__n { font-size: 10.5px; opacity: 0.8; font-variant-numeric: tabular-nums; }

.cip-scroll {
  max-height: 280px; overflow-y: auto; display: flex; flex-direction: column; padding: 2px 2px 0 0;
  scrollbar-width: thin; scrollbar-color: transparent transparent;
}
.cip-scroll--quotes { max-height: 250px; }
.cip-dim__quotes:hover, .cip-scroll:hover { scrollbar-color: rgba(28, 25, 21, 0.16) transparent; }
.cip-dim__quotes::-webkit-scrollbar, .cip-scroll::-webkit-scrollbar { width: 3.5px; }
.cip-dim__quotes::-webkit-scrollbar-track, .cip-scroll::-webkit-scrollbar-track { background: transparent; }
.cip-dim__quotes::-webkit-scrollbar-thumb, .cip-scroll::-webkit-scrollbar-thumb { background: transparent; border-radius: 999px; }
.cip-dim__quotes:hover::-webkit-scrollbar-thumb, .cip-scroll:hover::-webkit-scrollbar-thumb { background: rgba(28, 25, 21, 0.16); }

.cip-row {
  padding: 8px 6px; border-bottom: 1px solid var(--os-border-soft);
  display: flex; flex-direction: column; gap: 4px; border-radius: 6px; transition: background 0.14s ease;
}
.cip-row:last-child { border-bottom: none; }
.cip-row:hover { background: color-mix(in srgb, var(--os-bg-subtle) 60%, transparent); }
.cip-row__top { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.cip-angle {
  padding: 1px 7px; border-radius: 4px; background: var(--gn-accent-soft);
  color: var(--os-primary); font-size: 11px; font-weight: 500; white-space: nowrap;
}
.cip-q-badge {
  display: inline-grid; place-items: center; width: 18px; height: 18px; border-radius: 5px;
  background: var(--dsw-static-amber-100); color: var(--os-warn); font-size: 11px; font-weight: 700; flex: none;
}
.cip-row__title { margin: 0; font-size: 12.5px; font-weight: 600; color: var(--os-text); line-height: 1.45; word-break: break-word; }
.cip-row__title--inline { flex: 1; min-width: 120px; }
.cip-row__sub { margin: 0; font-size: 12px; color: var(--os-text-3); line-height: 1.45; }
.cip-row__quote { margin: 0; font-size: 12px; color: var(--os-text-2); line-height: 1.48; word-break: break-word; }
.cip-meta { font-size: 11px; color: var(--os-text-3); font-variant-numeric: tabular-nums; white-space: nowrap; }
.cip-meta--right { margin-left: auto; }
.cip-copy-inline {
  margin-left: auto; height: 20px; padding: 0 7px; border: 1px solid var(--os-border-soft);
  border-radius: 5px; background: transparent; color: var(--os-text-3); font-size: 10.5px; cursor: pointer; white-space: nowrap;
}
.cip-copy-inline:hover { border-color: var(--os-primary); color: var(--os-primary); }

.cip-quotes-wrap { display: flex; flex-direction: column; gap: 4px; padding-top: 6px; }
.cip-subtabs { display: flex; flex-wrap: wrap; gap: 5px; }
.cip-subtab {
  height: 24px; padding: 0 9px; border: 1px solid var(--os-border-soft); border-radius: 999px;
  background: transparent; color: var(--os-text-3); font-size: 11.5px; cursor: pointer; white-space: nowrap;
}
.cip-subtab.is-complaint.is-active { border-color: transparent; background: var(--dsw-static-red-50); color: var(--os-danger); font-weight: 500; }
.cip-subtab.is-praise.is-active { border-color: transparent; background: var(--dsw-static-green-100); color: var(--os-success); font-weight: 500; }
.cip-subtab.is-question.is-active { border-color: transparent; background: var(--dsw-static-amber-100); color: var(--os-warn); font-weight: 500; }
.cip-subtab.is-hot.is-active { border-color: transparent; background: var(--gn-accent-soft); color: var(--os-primary); font-weight: 500; }
.cip-parent-quote { margin: 0; padding: 3px 7px; border-left: 2px solid var(--os-border); background: var(--os-bg-subtle); border-radius: 4px; font-size: 11px; color: var(--os-text-3); line-height: 1.4; }
.cip-reply-badge { padding: 1px 6px; border-radius: 4px; background: var(--gn-accent-soft); color: var(--os-primary); font-size: 10.5px; font-weight: 500; }

.cip-quote-text { margin: 0; font-size: 12.5px; color: var(--os-text); line-height: 1.5; white-space: pre-wrap; word-break: break-word; }
.cip-quote-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; }
.cip-dim-chip { padding: 1px 6px; border-radius: 4px; background: var(--os-bg-subtle); color: var(--os-text-2); font-size: 10.5px; }
.cip-empty { margin: 14px 0; text-align: center; font-size: 12px; color: var(--os-text-4); }

@keyframes cip-pulse { 0%, 100% { opacity: 0.35; } 50% { opacity: 1; } }
@keyframes cip-shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
</style>
