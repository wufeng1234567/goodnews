<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type {
  CommentInsightDimensionSummary,
  CommentInsightSnippet,
  CommentInsightSourcePlatform,
  CommentInsightsResult
} from '@/api/resources'
import CommentThreadInsightsSection from './CommentThreadInsightsSection.vue'

type SectionTab = 'debates' | 'quotes' | 'topics' | 'dims'
type QuoteStanceTab = 'parentHot' | 'replyHot' | 'complaint' | 'praise' | 'question'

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

const emit = defineEmits<{ close: []; retry: [] }>()

const activeSection = ref<SectionTab>('debates')
const quoteTab = ref<QuoteStanceTab>('parentHot')
const openDims = ref<Record<string, boolean>>({})
const showCompliance = ref(false)
const copiedMd = ref(false)
const exportedMd = ref(false)
const copiedIdeaIdx = ref<number | null>(null)
const timers: number[] = []

function scheduleFlagReset(fn: () => void, ms = 1600) {
  timers.push(window.setTimeout(fn, ms))
}

onBeforeUnmount(() => {
  for (const id of timers) window.clearTimeout(id)
})

function formatCompact(n: number): string {
  if (n >= 10000) return `${(n / 10000).toFixed(1).replace(/\.0$/, '')}万`
  return String(n)
}

const isDiscussion = computed(() => props.result?.source.scene === 'discussion')
const sourceLabel = computed(() => {
  const src = props.result?.source
  if (!src) return ''
  return src.productName?.trim() || src.title?.trim() || PLATFORM_LABELS[src.platform]
})
const platformLabel = computed(() => {
  const platform = props.result?.source.platform
  return platform ? PLATFORM_LABELS[platform] : ''
})
const categoryLabel = computed(() => {
  if (props.result?.source.category === 'daily_care') return '日化洗护'
  return isDiscussion.value ? '通用讨论' : '通用消费'
})

const hasHotVoiceSignal = computed(() => {
  const hv = props.result?.hotVoice
  if (!hv) return false
  return (
    hv.sentimentInverted ||
    hv.likeWeightedPraisePct + hv.likeWeightedComplaintPct >= 10 ||
    hv.countPraisePct + hv.countComplaintPct >= 10
  )
})
const hasDebatesSection = computed(
  () => hasHotVoiceSignal.value || (props.result?.threadDebates?.length ?? 0) > 0
)
const sentimentTotal = computed(() => {
  const s = props.result?.stats
  return s ? s.praiseCount + s.complaintCount + s.questionCount : 0
})
const totalSignalQuotes = computed(() => {
  const r = props.result
  if (!r) return 0
  return (
    (r.topParentHot?.length ?? 0) +
    (r.topReplyHot?.length ?? 0) +
    r.topComplaints.length +
    r.topPraises.length +
    r.topQuestions.length
  )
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
  if (quoteTab.value === 'parentHot') return r.topParentHot ?? []
  if (quoteTab.value === 'replyHot') return r.topReplyHot ?? []
  if (quoteTab.value === 'praise') return r.topPraises
  if (quoteTab.value === 'question') return r.topQuestions
  return r.topComplaints
})

const markdownContent = computed(() => {
  const r = props.result
  if (!r) return ''
  if (r.markdownBrief?.trim()) return r.markdownBrief
  return `# ${sourceLabel.value || '评论洞察'}\n\n- 有效评论：${r.stats.effectiveCount}\n- 折叠水评：${r.stats.collapsedWaterCount}\n`
})

watch(
  () => props.result,
  (next) => {
    openDims.value = {}
    showCompliance.value = false
    if (!next) return

    const firstDim = next.dimensions.find((d) => d.sampleQuotes.length > 0)
    if (firstDim) openDims.value = { [firstDim.key]: true }

    if (hasDebatesSection.value) activeSection.value = 'debates'
    else if (next.topParentHot?.length || next.topComplaints.length || next.topPraises.length || next.topQuestions.length) {
      activeSection.value = 'quotes'
    } else if (next.topicIdeas.length > 0 || next.faqItems.length > 0) {
      activeSection.value = 'topics'
    } else if (next.dimensions.length > 0) {
      activeSection.value = 'dims'
    }

    if (next.topParentHot?.length) quoteTab.value = 'parentHot'
    else if (next.topComplaints.length > 0) quoteTab.value = 'complaint'
    else if (next.topPraises.length > 0) quoteTab.value = 'praise'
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

async function copyMarkdown() {
  if (!markdownContent.value) return
  try {
    await navigator.clipboard.writeText(markdownContent.value)
    copiedMd.value = true
    scheduleFlagReset(() => { copiedMd.value = false })
  } catch {
    window.prompt('复制 Markdown 简报', markdownContent.value)
  }
}

function exportMarkdown() {
  if (!markdownContent.value) return
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const name = `goodnews-insights-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.md`
  const blobUrl = URL.createObjectURL(new Blob([markdownContent.value], { type: 'text/markdown;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = blobUrl
  link.download = name
  link.click()
  scheduleFlagReset(() => URL.revokeObjectURL(blobUrl), 1000)
  exportedMd.value = true
  scheduleFlagReset(() => { exportedMd.value = false })
}

async function copyHookTitle(title: string, index: number) {
  try {
    await navigator.clipboard.writeText(title)
    copiedIdeaIdx.value = index
    scheduleFlagReset(() => {
      if (copiedIdeaIdx.value === index) copiedIdeaIdx.value = null
    })
  } catch {
    window.prompt('复制标题', title)
  }
}
</script>

<template>
  <section class="cip" aria-label="评论洞察报告">
    <div v-if="loading" class="cip-loading" role="status" aria-busy="true">
      <p class="cip-progress">
        <span class="cip-dot" aria-hidden="true" />
        <span>正在折叠水评并提炼热评脉络与讨论焦点…</span>
      </p>
      <div class="cip-sk-row" aria-hidden="true">
        <div v-for="n in 4" :key="n" class="cip-sk cip-sk--stat" />
      </div>
      <div class="cip-sk cip-sk--block" aria-hidden="true" />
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
          <strong class="cip-head__title">{{ isDiscussion ? '讨论洞察' : '口碑洞察' }}</strong>
          <span v-if="sourceLabel" class="cip-tag">{{ sourceLabel }}</span>
          <span v-if="platformLabel && platformLabel !== sourceLabel" class="cip-tag is-soft">{{ platformLabel }}</span>
          <span class="cip-tag is-soft" title="当前分析所采用的场景模板">{{ categoryLabel }}</span>
        </div>
        <div class="cip-head__ops">
          <button type="button" class="cip-btn" title="复制 Markdown 洞察简报" @click="void copyMarkdown()">
            {{ copiedMd ? '已复制' : '复制 MD' }}
          </button>
          <button type="button" class="cip-btn cip-btn--accent" title="下载完整 Markdown 洞察简报" @click="exportMarkdown">
            {{ exportedMd ? '已导出' : '导出 MD' }}
          </button>
          <button v-if="closable" type="button" class="cip-btn" @click="emit('close')">收起</button>
        </div>
      </header>

      <div class="cip-stats">
        <div class="cip-stats__items">
          <div class="cip-metric">
            <span class="cip-metric__label">有效评论</span>
            <strong class="cip-metric__num">{{ result.stats.effectiveCount }}</strong>
          </div>
          <div v-if="result.stats.collapsedWaterCount > 0" class="cip-metric">
            <span class="cip-metric__label">已折水评</span>
            <strong class="cip-metric__num is-muted">{{ result.stats.collapsedWaterCount }}</strong>
          </div>
          <div v-if="result.hotVoice" class="cip-metric">
            <span class="cip-metric__label">父评 / 楼中楼</span>
            <strong class="cip-metric__num">
              {{ result.hotVoice.parentEffectiveCount }} / {{ result.hotVoice.replyEffectiveCount }}
            </strong>
          </div>
          <div v-if="result.hotVoice && result.hotVoice.totalLikes > 0" class="cip-metric">
            <span class="cip-metric__label">累计获赞</span>
            <strong class="cip-metric__num">{{ formatCompact(result.hotVoice.totalLikes) }}</strong>
          </div>
          <div v-if="!isDiscussion || result.stats.praiseCount > 0" class="cip-metric">
            <span class="cip-metric__label">{{ isDiscussion ? '认同' : '好评' }}</span>
            <strong class="cip-metric__num is-praise">{{ result.stats.praiseCount }}</strong>
          </div>
          <div v-if="!isDiscussion || result.stats.complaintCount > 0" class="cip-metric">
            <span class="cip-metric__label">{{ isDiscussion ? '质疑' : '吐槽' }}</span>
            <strong class="cip-metric__num is-complaint">{{ result.stats.complaintCount }}</strong>
          </div>
          <div v-if="!isDiscussion || result.stats.questionCount > 0" class="cip-metric">
            <span class="cip-metric__label">提问</span>
            <strong class="cip-metric__num is-question">{{ result.stats.questionCount }}</strong>
          </div>
        </div>
        <div
          v-if="sentimentTotal > 0 && (!isDiscussion || result.stats.praiseCount + result.stats.complaintCount >= 3)"
          class="cip-ratio"
          aria-hidden="true"
        >
          <span class="is-praise" :style="{ width: barPct(result.stats.praiseCount, sentimentTotal) }" />
          <span class="is-complaint" :style="{ width: barPct(result.stats.complaintCount, sentimentTotal) }" />
          <span class="is-question" :style="{ width: barPct(result.stats.questionCount, sentimentTotal) }" />
        </div>
      </div>

      <div v-if="result.complianceReminders.length > 0" class="cip-compliance">
        <button type="button" class="cip-compliance__toggle" @click="showCompliance = !showCompliance">
          <span>⚠️ 广告法与平台合规提醒（{{ result.complianceReminders.length }} 条）</span>
          <span>{{ showCompliance ? '收起' : '展开详情' }}</span>
        </button>
        <ul v-if="showCompliance" class="cip-compliance__list">
          <li v-for="(tip, idx) in result.complianceReminders" :key="idx">{{ tip }}</li>
        </ul>
      </div>

      <nav class="cip-nav" role="tablist" aria-label="洞察报告分区">
        <button
          v-if="hasDebatesSection"
          type="button"
          role="tab"
          class="cip-tab"
          :class="{ 'is-active': activeSection === 'debates' }"
          @click="activeSection = 'debates'"
        >
          {{ isDiscussion ? '热议楼层' : '楼层交锋' }}
          <span v-if="result.threadDebates?.length" class="cip-tab__n">{{ result.threadDebates.length }}</span>
        </button>
        <button
          type="button"
          role="tab"
          class="cip-tab"
          :class="{ 'is-active': activeSection === 'quotes' }"
          @click="activeSection = 'quotes'"
        >
          高赞原话 <span class="cip-tab__n">{{ totalSignalQuotes }}</span>
        </button>
        <button
          type="button"
          role="tab"
          class="cip-tab"
          :class="{ 'is-active': activeSection === 'topics' }"
          @click="activeSection = 'topics'"
        >
          {{ isDiscussion ? '提问与选题' : '选题与 FAQ' }}
          <span class="cip-tab__n">{{ result.topicIdeas.length + result.faqItems.length }}</span>
        </button>
        <button
          v-if="result.dimensions.length > 0"
          type="button"
          role="tab"
          class="cip-tab"
          :class="{ 'is-active': activeSection === 'dims' }"
          @click="activeSection = 'dims'"
        >
          {{ isDiscussion ? '话题分布' : '维度拆解' }}
          <span class="cip-tab__n">{{ result.dimensions.length }}</span>
        </button>
      </nav>

      <CommentThreadInsightsSection
        v-if="activeSection === 'debates'"
        :hot-voice="result.hotVoice"
        :thread-debates="result.threadDebates"
        :scene="result.source.scene"
      />

      <div v-else-if="activeSection === 'quotes'" class="cip-quotes-wrap">
        <div class="cip-subtabs">
          <button v-if="result.topParentHot?.length" type="button" class="cip-subtab is-hot" :class="{ 'is-active': quoteTab === 'parentHot' }" @click="quoteTab = 'parentHot'">
            父热评 ({{ result.topParentHot.length }})
          </button>
          <button v-if="result.topReplyHot?.length" type="button" class="cip-subtab is-hot" :class="{ 'is-active': quoteTab === 'replyHot' }" @click="quoteTab = 'replyHot'">
            楼中楼热评 ({{ result.topReplyHot.length }})
          </button>
          <button
            v-if="!isDiscussion || result.topComplaints.length > 0"
            type="button"
            class="cip-subtab is-complaint"
            :class="{ 'is-active': quoteTab === 'complaint' }"
            @click="quoteTab = 'complaint'"
          >
            {{ isDiscussion ? '质疑反驳' : '负面吐槽' }} ({{ result.topComplaints.length }})
          </button>
          <button
            v-if="!isDiscussion || result.topPraises.length > 0"
            type="button"
            class="cip-subtab is-praise"
            :class="{ 'is-active': quoteTab === 'praise' }"
            @click="quoteTab = 'praise'"
          >
            {{ isDiscussion ? '支持认同' : '正向夸赞' }} ({{ result.topPraises.length }})
          </button>
          <button
            v-if="!isDiscussion || result.topQuestions.length > 0"
            type="button"
            class="cip-subtab is-question"
            :class="{ 'is-active': quoteTab === 'question' }"
            @click="quoteTab = 'question'"
          >
            高频提问 ({{ result.topQuestions.length }})
          </button>
        </div>

        <div class="cip-list">
          <p v-if="activeQuotes.length === 0" class="cip-empty">该分类暂无高信号原话</p>
          <article v-for="q in activeQuotes" :key="q.id" class="cip-row">
            <p v-if="q.isReply && q.parentQuote" class="cip-parent-quote">回复父评：{{ q.parentQuote }}</p>
            <p class="cip-quote-text">{{ q.text }}</p>
            <div class="cip-quote-meta">
              <span v-if="q.isReply" class="cip-reply-badge">↳ 楼中楼</span>
              <span v-if="q.author" class="cip-meta">{{ q.author }}</span>
              <span v-if="q.authorUid" class="cip-meta">UID:{{ q.authorUid }}</span>
              <span v-if="q.ipLocation" class="cip-dim-chip">{{ q.ipLocation }}</span>
              <span v-for="d in q.dimensions.slice(0, 3)" :key="d" class="cip-dim-chip">{{ d }}</span>
              <span v-if="q.likeCount > 0" class="cip-meta">{{ q.likeCount }} 赞</span>
              <span v-if="q.replyCount > 0" class="cip-meta">{{ q.replyCount }} 评</span>
            </div>
          </article>
        </div>
      </div>

      <div v-else-if="activeSection === 'topics'" class="cip-topics-split">
        <section class="cip-subsec">
          <header class="cip-subsec__head">
            <strong>{{ isDiscussion ? '延展讨论视角' : '宣推选题建议' }}</strong>
            <span class="cip-tab__n">{{ result.topicIdeas.length }}</span>
          </header>
          <p v-if="result.topicIdeas.length === 0" class="cip-empty">暂无可提炼的切入视角</p>
          <article v-for="(idea, idx) in result.topicIdeas" :key="idx" class="cip-row">
            <div class="cip-row__top">
              <span class="cip-angle">{{ idea.angle }}</span>
              <span class="cip-meta">线索 {{ idea.evidenceCount }} 条</span>
              <button type="button" class="cip-copy-inline" @click="void copyHookTitle(idea.hookTitle, idx)">
                {{ copiedIdeaIdx === idx ? '已复制' : '复制标题' }}
              </button>
            </div>
            <p class="cip-row__title">{{ idea.hookTitle }}</p>
            <p class="cip-row__sub">{{ isDiscussion ? '关注焦点' : '针对痛点' }}：{{ idea.targetPain }}</p>
          </article>
        </section>

        <section class="cip-subsec">
          <header class="cip-subsec__head">
            <strong>{{ isDiscussion ? '评论区高频提问' : '高频 FAQ' }}</strong>
            <span class="cip-tab__n">{{ result.faqItems.length }}</span>
          </header>
          <p v-if="result.faqItems.length === 0" class="cip-empty">暂无明显高频提问</p>
          <article v-for="(item, idx) in result.faqItems" :key="idx" class="cip-row">
            <div class="cip-row__top">
              <span class="cip-q-badge">Q</span>
              <strong class="cip-row__title cip-row__title--inline">{{ item.question }}</strong>
              <span class="cip-meta cip-meta--right">提及 {{ item.frequency }} 次</span>
            </div>
            <p v-if="item.sampleComment" class="cip-row__quote">「{{ item.sampleComment }}」</p>
          </article>
        </section>
      </div>

      <div v-else-if="activeSection === 'dims'" class="cip-dims-wrap">
        <div class="cip-dims-ops">
          <button v-if="dimsWithQuotes.length > 0" type="button" class="cip-pill-btn" @click="toggleAllDims">
            {{ allDimsOpen ? '全部收起' : '全部展开' }}
          </button>
        </div>
        <div v-for="dim in result.dimensions" :key="dim.key" class="cip-dim">
          <button
            type="button"
            class="cip-dim__row"
            :disabled="dim.sampleQuotes.length === 0"
            :aria-expanded="Boolean(openDims[dim.key])"
            @click="dim.sampleQuotes.length > 0 && toggleDim(dim.key)"
          >
            <span class="cip-dim__name">
              <span v-if="dim.sampleQuotes.length > 0" class="cip-chevron" :class="{ 'is-open': openDims[dim.key] }">▸</span>
              <span>{{ dim.label }}</span>
              <span class="cip-dim__hits">{{ dim.totalHits }}</span>
            </span>
            <span class="cip-dim__bar" aria-hidden="true">
              <span class="is-praise" :style="{ width: barPct(dim.praiseCount, dimTotalSentiment(dim)) }" />
              <span class="is-complaint" :style="{ width: barPct(dim.complaintCount, dimTotalSentiment(dim)) }" />
              <span class="is-question" :style="{ width: barPct(dim.questionCount, dimTotalSentiment(dim)) }" />
            </span>
            <span class="cip-dim__nums">
              <span v-if="dim.praiseCount > 0" class="cip-mini is-praise">赞 {{ dim.praiseCount }}</span>
              <span v-if="dim.complaintCount > 0" class="cip-mini is-complaint">{{ isDiscussion ? '疑' : '槽' }} {{ dim.complaintCount }}</span>
              <span v-if="dim.questionCount > 0" class="cip-mini is-question">问 {{ dim.questionCount }}</span>
            </span>
          </button>
          <ul v-if="openDims[dim.key] && dim.sampleQuotes.length > 0" class="cip-dim__quotes">
            <li v-for="(q, idx) in dim.sampleQuotes" :key="idx" class="cip-dim__quote">{{ q }}</li>
          </ul>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.cip { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.cip-loading { display: flex; flex-direction: column; gap: 8px; padding: 6px 0; }
.cip-progress { margin: 0; display: flex; align-items: center; gap: 7px; font-size: 12.5px; color: var(--os-text-2); }
.cip-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--os-primary); animation: cip-pulse 1.2s ease-in-out infinite; }
.cip-sk-row { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
.cip-sk {
  border-radius: 7px;
  background: linear-gradient(90deg, var(--os-bg-subtle) 25%, rgba(148, 163, 184, 0.14) 50%, var(--os-bg-subtle) 75%);
  background-size: 200% 100%; animation: cip-shimmer 1.3s infinite linear;
}
.cip-sk--stat { height: 42px; }
.cip-sk--block { height: 84px; }
.cip-err {
  display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
  padding: 9px 12px; border-radius: 8px; background: var(--os-bg-subtle);
}
.cip-err__msg { margin: 0; font-size: 12.5px; color: var(--os-danger); }
.cip-err__ops { display: inline-flex; gap: 6px; }
.cip-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.cip-head__info { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; min-width: 0; }
.cip-head__title { font-size: 13.5px; color: var(--os-text); white-space: nowrap; }
.cip-tag {
  padding: 1px 7px; border-radius: 999px; background: var(--os-bg-subtle); color: var(--os-text-2);
  font-size: 11px; max-width: 240px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.cip-tag.is-soft { color: var(--os-text-3); }
.cip-head__ops { display: inline-flex; gap: 6px; flex-wrap: wrap; }
.cip-btn {
  height: 26px; padding: 0 9px; border: 1px solid var(--os-border); border-radius: 6px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 11.5px; cursor: pointer; white-space: nowrap;
}
.cip-btn:hover { border-color: var(--os-primary); color: var(--os-primary); }
.cip-btn--accent { border-color: color-mix(in srgb, var(--os-primary) 35%, transparent); color: var(--os-primary); }
.cip-btn--accent:hover { background: var(--gn-accent-soft); }
.cip-stats { display: flex; flex-direction: column; gap: 7px; padding: 9px 12px; border-radius: 8px; background: var(--os-bg-subtle); }
.cip-stats__items { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 18px; }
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
.cip-compliance { border-radius: 8px; background: var(--dsw-static-amber-100); overflow: hidden; }
.cip-compliance__toggle {
  width: 100%; display: flex; align-items: center; justify-content: space-between;
  padding: 7px 11px; border: none; background: transparent; color: var(--os-warn); font-size: 12px; font-weight: 500; cursor: pointer;
}
.cip-compliance__list { margin: 0; padding: 0 11px 8px 26px; font-size: 12px; color: var(--os-text-2); line-height: 1.45; }
.cip-nav { display: flex; flex-wrap: wrap; gap: 6px; padding-bottom: 6px; border-bottom: 1px solid var(--os-border-soft); }
.cip-tab {
  display: inline-flex; align-items: center; gap: 5px; height: 28px; padding: 0 12px;
  border: 1px solid var(--os-border-soft); border-radius: 999px; background: transparent;
  color: var(--os-text-3); font-size: 12px; cursor: pointer; white-space: nowrap;
}
.cip-tab:hover { color: var(--os-text); border-color: var(--os-border); }
.cip-tab.is-active { border-color: transparent; background: var(--os-text); color: var(--gn-card); font-weight: 500; }
.cip-tab__n { font-size: 10.5px; opacity: 0.8; font-variant-numeric: tabular-nums; }
.cip-quotes-wrap, .cip-topics-split, .cip-dims-wrap { display: flex; flex-direction: column; gap: 8px; }
.cip-subtabs { display: flex; flex-wrap: wrap; gap: 5px; }
.cip-subtab {
  height: 25px; padding: 0 10px; border: 1px solid var(--os-border-soft); border-radius: 999px;
  background: transparent; color: var(--os-text-3); font-size: 11.5px; cursor: pointer; white-space: nowrap;
}
.cip-subtab.is-hot.is-active { border-color: transparent; background: var(--gn-accent-soft); color: var(--os-primary); font-weight: 500; }
.cip-subtab.is-complaint.is-active { border-color: transparent; background: var(--dsw-static-red-50); color: var(--os-danger); font-weight: 500; }
.cip-subtab.is-praise.is-active { border-color: transparent; background: var(--dsw-static-green-100); color: var(--os-success); font-weight: 500; }
.cip-subtab.is-question.is-active { border-color: transparent; background: var(--dsw-static-amber-100); color: var(--os-warn); font-weight: 500; }
.cip-list { display: flex; flex-direction: column; max-height: 440px; overflow-y: auto; }
.cip-subsec { display: flex; flex-direction: column; gap: 4px; }
.cip-subsec__head { display: flex; align-items: center; gap: 6px; font-size: 12.5px; color: var(--os-text-2); padding: 2px 0; }
.cip-row { padding: 8px 6px; border-bottom: 1px solid var(--os-border-soft); display: flex; flex-direction: column; gap: 4px; }
.cip-row:last-child { border-bottom: none; }
.cip-row__top { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.cip-angle { padding: 1px 7px; border-radius: 4px; background: var(--gn-accent-soft); color: var(--os-primary); font-size: 11px; font-weight: 500; }
.cip-q-badge {
  display: inline-grid; place-items: center; width: 18px; height: 18px; border-radius: 5px;
  background: var(--dsw-static-amber-100); color: var(--os-warn); font-size: 11px; font-weight: 700; flex: none;
}
.cip-row__title { margin: 0; font-size: 12.5px; font-weight: 600; color: var(--os-text); line-height: 1.45; }
.cip-row__title--inline { flex: 1; min-width: 140px; }
.cip-row__sub { margin: 0; font-size: 12px; color: var(--os-text-3); line-height: 1.45; }
.cip-row__quote { margin: 0; font-size: 12px; color: var(--os-text-2); line-height: 1.48; }
.cip-meta { font-size: 11px; color: var(--os-text-3); font-variant-numeric: tabular-nums; white-space: nowrap; }
.cip-meta--right { margin-left: auto; }
.cip-copy-inline {
  margin-left: auto; height: 21px; padding: 0 7px; border: 1px solid var(--os-border-soft);
  border-radius: 5px; background: transparent; color: var(--os-text-3); font-size: 10.5px; cursor: pointer;
}
.cip-copy-inline:hover { border-color: var(--os-primary); color: var(--os-primary); }
.cip-parent-quote { margin: 0; padding: 3px 7px; border-left: 2px solid var(--os-border); background: var(--os-bg-subtle); border-radius: 4px; font-size: 11px; color: var(--os-text-3); }
.cip-reply-badge { padding: 1px 6px; border-radius: 4px; background: var(--gn-accent-soft); color: var(--os-primary); font-size: 10.5px; font-weight: 500; }
.cip-quote-text { margin: 0; font-size: 12.5px; color: var(--os-text); line-height: 1.5; white-space: pre-wrap; word-break: break-word; }
.cip-quote-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; }
.cip-dim-chip { padding: 1px 6px; border-radius: 4px; background: var(--os-bg-subtle); color: var(--os-text-2); font-size: 10.5px; }
.cip-dims-ops { display: flex; justify-content: flex-end; }
.cip-pill-btn {
  padding: 2px 9px; border: 1px solid var(--os-border-soft); border-radius: 999px;
  background: transparent; color: var(--os-text-3); font-size: 11px; cursor: pointer;
}
.cip-dim { border-bottom: 1px solid var(--os-border-soft); }
.cip-dim:last-child { border-bottom: none; }
.cip-dim__row {
  width: 100%; display: grid; grid-template-columns: minmax(116px, auto) minmax(80px, 1fr) auto;
  align-items: center; gap: 10px; padding: 7px 4px; border: none; background: transparent; text-align: left; cursor: pointer;
}
.cip-dim__name { display: inline-flex; align-items: center; gap: 5px; font-size: 12.5px; font-weight: 500; color: var(--os-text); white-space: nowrap; }
.cip-chevron { font-size: 10.5px; color: var(--os-text-4); transition: transform 0.16s ease; }
.cip-chevron.is-open { transform: rotate(90deg); color: var(--os-primary); }
.cip-dim__hits { font-size: 11px; color: var(--os-text-3); }
.cip-dim__bar { display: flex; height: 5px; border-radius: 999px; overflow: hidden; background: var(--os-bg-subtle); }
.cip-dim__nums { display: inline-flex; gap: 5px; }
.cip-mini { padding: 1px 6px; border-radius: 4px; font-size: 10.5px; white-space: nowrap; }
.cip-mini.is-praise { background: var(--dsw-static-green-100); color: var(--os-success); }
.cip-mini.is-complaint { background: var(--dsw-static-red-50); color: var(--os-danger); }
.cip-mini.is-question { background: var(--dsw-static-amber-100); color: var(--os-warn); }
.cip-dim__quotes { list-style: none; margin: 2px 0 8px 10px; padding: 2px 4px 2px 10px; border-left: 1px solid var(--os-border-soft); display: flex; flex-direction: column; gap: 4px; }
.cip-dim__quote { font-size: 12px; color: var(--os-text-2); line-height: 1.48; }
.cip-empty { margin: 14px 0; text-align: center; font-size: 12px; color: var(--os-text-4); }
@keyframes cip-pulse { 0%, 100% { opacity: 0.35; } 50% { opacity: 1; } }
@keyframes cip-shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
</style>
