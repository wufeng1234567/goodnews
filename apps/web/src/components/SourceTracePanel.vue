<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import {
  fetchAuthorHistory,
  formatExactTime,
  safeHttpUrl,
  toMediaProxyUrl,
  traceSource,
  type AuthorHistoryItem,
  type AuthorHistoryPlatform,
  type AuthorHistoryResult,
  type IntelTraceEdge,
  type ReadSourceMetrics,
  type TraceEvidenceNode,
  type TraceRelation,
  type TraceSourceResult
} from '@/api/intel'

type GroupKey = 'contradicts' | 'author_history' | 'upstream' | 'supports'
type TraceGroup = { key: GroupKey; label: string; tone: string; items: TraceEvidenceNode[] }

const PLATFORM_KEY = 'gn_trace_author_platform'
const TRACE_STAGES = [
  '正在读取主帖上下文与上游父帖…',
  '正在递归核验上游、评论分支与博主过往…',
  '正在归类反驳信号与实证节点…'
] as const

const RELATION_LABELS: Record<TraceRelation, string> = {
  root: '起点',
  parent: '原父帖',
  quote: '引用原帖',
  comment_branch: '评论分支',
  comment_link: '评论外链',
  post_link: '正文外链',
  author_history: '博主过往'
}

const POST_TYPE_LABELS: Record<AuthorHistoryItem['postType'], string> = {
  original: '原创',
  quote: '引用',
  reply: '回复',
  retweet: '转发',
  issue: 'Issue',
  repo: '仓库',
  topic: '主题',
  post: '帖子'
}

const props = defineProps<{
  mode: 'trace' | 'author'
  url?: string
  initialAuthor?: string
  initialPlatform?: AuthorHistoryPlatform
  autoRunKey?: number
}>()

const emit = defineEmits<{
  openUrl: [url: string, titleHint?: string]
  traceUrl: [url: string]
  previewImages: [images: string[], index: number]
}>()

function readSavedPlatform(): AuthorHistoryPlatform {
  try {
    const val = localStorage.getItem(PLATFORM_KEY)
    if (val === 'x' || val === 'github' || val === 'v2ex' || val === 'reddit') return val
  } catch {
    // 忽略受限存储环境
  }
  return 'x'
}

const focusQuery = ref('')
const traceLoading = ref(false)
const traceStageIdx = ref(0)
const traceError = ref<string | null>(null)
const traceResult = ref<TraceSourceResult | null>(null)

const authorPlatform = ref<AuthorHistoryPlatform>(props.initialPlatform ?? readSavedPlatform())
const authorHandle = ref((props.initialAuthor ?? '').trim().replace(/^@/, ''))
const authorQuery = ref('')
const authorTimeRange = ref<'all' | '7d' | '30d' | '90d'>('all')
const authorLoading = ref(false)
const authorError = ref<string | null>(null)
const authorResult = ref<AuthorHistoryResult | null>(null)
const authorInputRef = ref<HTMLInputElement | null>(null)

const openGroups = ref<Record<GroupKey, boolean>>({
  contradicts: false,
  author_history: false,
  upstream: false,
  supports: false
})
const authorListOpen = ref(true)
const failedImages = ref<Set<string>>(new Set())

let traceController: AbortController | null = null
let authorController: AbortController | null = null
let stageTimer: number | null = null
let lastTraceTrigger = ''
let lastAuthorTrigger = ''

const traceGroups = computed<TraceGroup[]>(() => {
  const nodes = (traceResult.value?.nodes ?? []).filter((n) => n.relation !== 'root')
  const contradicts: TraceEvidenceNode[] = []
  const authorHistory: TraceEvidenceNode[] = []
  const upstream: TraceEvidenceNode[] = []
  const supports: TraceEvidenceNode[] = []

  for (const node of nodes) {
    if (node.stance === 'contradicts') contradicts.push(node)
    else if (node.relation === 'author_history') authorHistory.push(node)
    else if (node.stance === 'supports' && node.relation !== 'parent' && node.relation !== 'quote') {
      supports.push(node)
    } else {
      upstream.push(node)
    }
  }

  const byScore = (a: TraceEvidenceNode, b: TraceEvidenceNode) => b.signalScore - a.signalScore
  return [
    { key: 'contradicts', label: '反驳与风险', tone: 'danger', items: contradicts.sort(byScore) },
    { key: 'author_history', label: '博主过往关联', tone: 'neutral', items: authorHistory.sort(byScore) },
    { key: 'upstream', label: '上游与外链核验', tone: 'neutral', items: upstream.sort(byScore) },
    { key: 'supports', label: '实证支持', tone: 'success', items: supports.sort(byScore) }
  ]
})

const nonEmptyGroups = computed(() => traceGroups.value.filter((g) => g.items.length > 0))
const allGroupsOpen = computed(
  () => nonEmptyGroups.value.length > 0 && nonEmptyGroups.value.every((g) => openGroups.value[g.key])
)

const activePriorWarnings = computed<IntelTraceEdge[]>(() => {
  if (props.mode === 'trace') return traceResult.value?.ok ? traceResult.value.priorWarnings : []
  return authorResult.value?.ok ? (authorResult.value.priorTraceWarnings ?? []) : []
})

const riskBadge = computed(() => {
  const level = traceResult.value?.summary.riskLevel
  if (level === 'high') return { label: '高风险', cls: 'is-high' }
  if (level === 'caution') return { label: '需警惕', cls: 'is-caution' }
  if (level === 'low') return { label: '较可信', cls: 'is-low' }
  return { label: '待核实', cls: 'is-unknown' }
})

function clearStageTimer() {
  if (stageTimer !== null) {
    window.clearInterval(stageTimer)
    stageTimer = null
  }
}

function applySmartExpansion() {
  const next: Record<GroupKey, boolean> = {
    contradicts: false,
    author_history: false,
    upstream: false,
    supports: false
  }
  const firstOpen =
    traceGroups.value.find((g) => g.key === 'contradicts' && g.items.length > 0) ??
    traceGroups.value.find((g) => g.items.length > 0)
  if (firstOpen) next[firstOpen.key] = true
  openGroups.value = next
}

function toggleGroup(key: GroupKey) {
  openGroups.value = { ...openGroups.value, [key]: !openGroups.value[key] }
}

function toggleAllGroups() {
  const target = !allGroupsOpen.value
  const next = { ...openGroups.value }
  for (const g of nonEmptyGroups.value) next[g.key] = target
  openGroups.value = next
}

function markImageFailed(url: string) {
  if (failedImages.value.has(url)) return
  const next = new Set(failedImages.value)
  next.add(url)
  failedImages.value = next
}

function formatAuthor(author: string | null, kind: string): string {
  const raw = author?.trim()
  if (!raw) return '未署作者'
  return kind === 'x' && !raw.startsWith('@') ? `@${raw}` : raw
}

function formatMetrics(m?: ReadSourceMetrics): string {
  if (!m) return ''
  const parts: string[] = []
  if (typeof m.stars === 'number') parts.push(`★${m.stars.toLocaleString()}`)
  if (typeof m.likes === 'number') parts.push(`${m.likes.toLocaleString()}赞`)
  else if (typeof m.points === 'number') parts.push(`${m.points.toLocaleString()}赞`)
  if (typeof m.comments === 'number') parts.push(`${m.comments.toLocaleString()}评`)
  if (typeof m.views === 'number') parts.push(`${m.views.toLocaleString()}阅`)
  return parts.join(' · ')
}

function savePlatformChoice() {
  try {
    localStorage.setItem(PLATFORM_KEY, authorPlatform.value)
  } catch {
    // 忽略受限存储环境
  }
}

async function runTrace() {
  const target = (props.url ?? '').trim()
  if (!target) return
  traceController?.abort()
  clearStageTimer()
  const controller = new AbortController()
  traceController = controller
  traceLoading.value = true
  traceError.value = null
  traceStageIdx.value = 0
  failedImages.value = new Set()

  // 分阶段轮播状态文案，让长耗时递归溯源保持明确进度反馈
  stageTimer = window.setInterval(() => {
    if (traceStageIdx.value < TRACE_STAGES.length - 1) traceStageIdx.value += 1
  }, 2000)

  try {
    const res = await traceSource(
      { url: target, ...(focusQuery.value.trim() ? { focusQuery: focusQuery.value.trim() } : {}) },
      { signal: controller.signal }
    )
    if (controller.signal.aborted) return
    traceResult.value = res
    if (!res.ok) traceError.value = res.error || '溯源核验失败'
    else applySmartExpansion()
  } catch (cause) {
    if (cause instanceof Error && cause.name === 'AbortError') return
    traceError.value = cause instanceof Error ? cause.message : '溯源请求失败'
  } finally {
    if (traceController === controller) {
      clearStageTimer()
      traceLoading.value = false
      traceController = null
    }
  }
}

async function runAuthorHistory() {
  const handle = authorHandle.value.trim().replace(/^@/, '')
  if (!handle) {
    void nextTick(() => authorInputRef.value?.focus())
    return
  }
  authorController?.abort()
  const controller = new AbortController()
  authorController = controller
  authorLoading.value = true
  authorError.value = null
  failedImages.value = new Set()

  try {
    const res = await fetchAuthorHistory(
      {
        platform: authorPlatform.value,
        author: handle,
        timeRange: authorTimeRange.value,
        ...(authorQuery.value.trim() ? { q: authorQuery.value.trim() } : {})
      },
      { signal: controller.signal }
    )
    if (controller.signal.aborted) return
    authorResult.value = res
    authorListOpen.value = true
    if (!res.ok) authorError.value = res.error || '拉取博主过往动态失败'
  } catch (cause) {
    if (cause instanceof Error && cause.name === 'AbortError') return
    authorError.value = cause instanceof Error ? cause.message : '查询博主失败'
  } finally {
    if (authorController === controller) {
      authorLoading.value = false
      authorController = null
    }
  }
}

watch(
  [() => props.mode, () => props.url, () => props.autoRunKey],
  ([mode, url, key]) => {
    if (mode === 'trace') {
      const target = (url ?? '').trim()
      const trigger = `${key ?? 0}::${target}`
      if (target && trigger !== lastTraceTrigger) {
        lastTraceTrigger = trigger
        void runTrace()
      }
      return
    }
    const trigger = `${key ?? 0}::${props.initialPlatform ?? ''}::${props.initialAuthor ?? ''}`
    if (trigger !== lastAuthorTrigger) {
      lastAuthorTrigger = trigger
      if (props.initialAuthor?.trim()) {
        if (props.initialPlatform) authorPlatform.value = props.initialPlatform
        authorHandle.value = props.initialAuthor.trim().replace(/^@/, '')
        void runAuthorHistory()
      } else {
        void nextTick(() => authorInputRef.value?.focus())
      }
    }
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  clearStageTimer()
  traceController?.abort()
  authorController?.abort()
})
</script>

<template>
  <section class="stp-root" :aria-label="mode === 'trace' ? '多层溯源核验' : '博主过往动态'">
    <form v-if="mode === 'trace'" class="stp-bar" @submit.prevent="void runTrace()">
      <input v-model="focusQuery" class="stp-input" placeholder="聚焦词，如 退款 / 报错" aria-label="溯源聚焦词" />
      <button type="submit" class="stp-btn stp-btn--primary" :disabled="traceLoading || !url?.trim()" title="按当前聚焦词重新执行多层溯源">
        {{ traceLoading ? '溯源中…' : '重新溯源' }}
      </button>
      <button v-if="nonEmptyGroups.length > 0 && !traceLoading" type="button" class="stp-btn" @click="toggleAllGroups">
        {{ allGroupsOpen ? '全部收起' : '全部展开' }}
      </button>
    </form>

    <form v-else class="stp-author-form" @submit.prevent="void runAuthorHistory()">
      <div class="stp-bar stp-bar--tight">
        <select v-model="authorPlatform" class="stp-select" aria-label="平台" @change="savePlatformChoice">
          <option value="x">X</option>
          <option value="github">GitHub</option>
          <option value="v2ex">V2EX</option>
          <option value="reddit">Reddit</option>
        </select>
        <input ref="authorInputRef" v-model="authorHandle" class="stp-input" placeholder="博主 ID" aria-label="博主 ID" />
        <button type="submit" class="stp-btn stp-btn--primary" :disabled="authorLoading || !authorHandle.trim()">
          {{ authorLoading ? '查询中…' : '查过往' }}
        </button>
      </div>
      <div class="stp-bar stp-bar--tight">
        <input v-model="authorQuery" class="stp-input" placeholder="关键词筛选（可选）" aria-label="关键词筛选" />
        <select v-model="authorTimeRange" class="stp-select stp-select--sm" aria-label="时间范围">
          <option value="all">全部</option>
          <option value="7d">近7天</option>
          <option value="30d">近30天</option>
          <option value="90d">近90天</option>
        </select>
      </div>
    </form>

    <div v-if="(mode === 'trace' && traceLoading) || (mode === 'author' && authorLoading)" class="stp-loading" role="status">
      <p class="stp-progress">
        <span class="stp-dot" aria-hidden="true" />
        <span>{{ mode === 'trace' ? TRACE_STAGES[traceStageIdx] : '正在拉取博主公开动态与历史溯源预警…' }}</span>
      </p>
      <div class="stp-skeletons" aria-hidden="true">
        <div class="stp-sk stp-sk--sm" />
        <div class="stp-sk stp-sk--md" />
        <div class="stp-sk stp-sk--lg" />
      </div>
    </div>

    <div v-else-if="mode === 'trace' && traceError && !traceResult?.ok" class="stp-err-box">
      <p class="stp-error">{{ traceError }}</p>
      <button type="button" class="stp-btn" @click="void runTrace()">重试</button>
    </div>

    <div v-else-if="mode === 'author' && authorError && !authorResult?.ok" class="stp-err-box">
      <p class="stp-error">{{ authorError }}</p>
      <button type="button" class="stp-btn" @click="void runAuthorHistory()">重试</button>
    </div>

    <template v-else-if="mode === 'trace' && traceResult && traceResult.ok">
      <div class="stp-verdict">
        <div class="stp-verdict__top">
          <span class="stp-risk" :class="riskBadge.cls">{{ riskBadge.label }}</span>
          <p class="stp-verdict__headline">{{ traceResult.summary.headline }}</p>
        </div>
        <div class="stp-verdict__meta">
          <span>核验 {{ traceResult.summary.totalNodesVisited }} 节点 · 折叠 {{ traceResult.summary.collapsedLowSignalComments }} 水评</span>
          <span v-if="traceResult.authorProfile">· 博主命中 {{ traceResult.authorProfile.relevantCount }}/{{ traceResult.authorProfile.totalScanned }}</span>
          <button v-if="safeHttpUrl(traceResult.rootUrl)" type="button" class="stp-link-btn" title="回到主帖深读" @click="emit('openUrl', traceResult.rootUrl)">
            深读起点
          </button>
        </div>
      </div>

      <section v-if="activePriorWarnings.length > 0" class="stp-warn-banner">
        <div class="stp-warn-banner__title">历史预警 ({{ activePriorWarnings.length }})</div>
        <ul class="stp-warn-list">
          <li v-for="w in activePriorWarnings.slice(0, 4)" :key="w.id" class="stp-warn-item">
            <div class="stp-warn-item__main">
              <span class="stp-pill is-warn">{{ RELATION_LABELS[w.relation] }}</span>
              <span v-if="w.author" class="stp-node__author">{{ w.author }}</span>
              <span class="stp-node__time">{{ formatExactTime(w.publishedAt || w.createdAt) }}</span>
              <button v-if="safeHttpUrl(w.childUrl)" type="button" class="stp-micro" @click="emit('openUrl', w.childUrl, w.childTitle ?? undefined)">
                深读
              </button>
            </div>
            <p class="stp-warn-item__text">{{ w.note || w.childTitle || w.childUrl }}</p>
          </li>
        </ul>
      </section>

      <div v-if="nonEmptyGroups.length > 0" class="stp-groups">
        <section v-for="group in nonEmptyGroups" :key="group.key" class="stp-group">
          <header class="stp-group__head" :class="`is-${group.tone}`" @click="toggleGroup(group.key)">
            <div class="stp-group__title">
              <span class="stp-chevron" :class="{ 'is-open': openGroups[group.key] }">▸</span>
              <span>{{ group.label }}</span>
              <span class="stp-count">{{ group.items.length }}</span>
            </div>
            <button type="button" class="stp-toggle-pill" :aria-expanded="openGroups[group.key]" @click.stop="toggleGroup(group.key)">
              {{ openGroups[group.key] ? '收起' : '展开' }}
            </button>
          </header>

          <div v-if="openGroups[group.key]" class="stp-group__body">
            <article v-for="node in group.items" :key="node.id" class="stp-node">
              <div class="stp-node__top">
                <div class="stp-node__who">
                  <span class="stp-pill" :class="{ 'is-danger': node.stance === 'contradicts', 'is-ok': node.stance === 'supports' }">
                    {{ RELATION_LABELS[node.relation] }}
                  </span>
                  <span class="stp-node__author">{{ formatAuthor(node.author, node.kind) }}</span>
                  <span class="stp-node__time">{{ formatExactTime(node.publishedAt) }}</span>
                </div>
                <div v-if="safeHttpUrl(node.url)" class="stp-node__ops">
                  <button type="button" class="stp-micro" title="在深读面板查看原文" @click="emit('openUrl', node.url, node.title ?? undefined)">
                    深读
                  </button>
                  <button type="button" class="stp-micro stp-micro--accent" title="以此节点为起点新开分支溯源" @click="emit('traceUrl', node.url)">
                    开分支
                  </button>
                </div>
              </div>

              <p v-if="node.title && node.title !== node.excerpt" class="stp-node__title">{{ node.title }}</p>
              <p v-if="node.stanceReason" class="stp-node__reason">{{ node.stanceReason }}</p>
              <p v-if="node.excerpt" class="stp-node__text">{{ node.excerpt }}</p>
              <p v-else-if="!node.ok" class="stp-node__err">{{ node.error || '节点读取失败' }}</p>

              <div v-if="node.images && node.images.length > 0" class="stp-imgs">
                <button v-for="(img, idx) in node.images" :key="img" type="button" class="stp-thumb-btn" title="放大查看原图" @click="emit('previewImages', node.images!, idx)">
                  <img v-if="!failedImages.has(img)" :src="toMediaProxyUrl(img)" :alt="`节点附图 ${idx + 1}`" class="stp-thumb" loading="lazy" @error="markImageFailed(img)" />
                  <span v-else class="stp-thumb-fallback">图不可用</span>
                </button>
              </div>
            </article>
          </div>
        </section>
      </div>

      <p v-else class="stp-empty">暂无额外分支证据节点</p>
    </template>

    <template v-else-if="mode === 'author' && authorResult && authorResult.ok">
      <section v-if="activePriorWarnings.length > 0" class="stp-warn-banner">
        <div class="stp-warn-banner__title">历史预警 ({{ activePriorWarnings.length }})</div>
        <ul class="stp-warn-list">
          <li v-for="w in activePriorWarnings.slice(0, 4)" :key="w.id" class="stp-warn-item">
            <div class="stp-warn-item__main">
              <span class="stp-pill is-warn">{{ RELATION_LABELS[w.relation] }}</span>
              <span class="stp-node__time">{{ formatExactTime(w.publishedAt || w.createdAt) }}</span>
              <button v-if="safeHttpUrl(w.childUrl)" type="button" class="stp-micro" @click="emit('openUrl', w.childUrl, w.childTitle ?? undefined)">
                深读
              </button>
            </div>
            <p class="stp-warn-item__text">{{ w.note || w.childTitle || w.childUrl }}</p>
          </li>
        </ul>
      </section>

      <div class="stp-author-meta">
        <span class="stp-author-name">{{ authorResult.authorName || formatAuthor(authorResult.author, authorResult.platform) }}</span>
        <a v-if="safeHttpUrl(authorResult.profileUrl)" :href="safeHttpUrl(authorResult.profileUrl)" target="_blank" rel="noopener noreferrer" class="stp-ext">
          主页 ↗
        </a>
        <span class="stp-author-stat">扫描 {{ authorResult.totalScanned }} 条 · 命中 {{ authorResult.totalMatched }} 条</span>
      </div>

      <section v-if="authorResult.items.length > 0" class="stp-group">
        <header class="stp-group__head is-neutral" @click="authorListOpen = !authorListOpen">
          <div class="stp-group__title">
            <span class="stp-chevron" :class="{ 'is-open': authorListOpen }">▸</span>
            <span>博主过往</span>
            <span class="stp-count">{{ authorResult.items.length }}</span>
          </div>
          <button type="button" class="stp-toggle-pill" :aria-expanded="authorListOpen" @click.stop="authorListOpen = !authorListOpen">
            {{ authorListOpen ? '收起' : '展开' }}
          </button>
        </header>

        <div v-if="authorListOpen" class="stp-group__body stp-group__body--author">
          <article v-for="item in authorResult.items" :key="item.id" class="stp-node">
            <div class="stp-node__top">
              <div class="stp-node__who">
                <span class="stp-pill">{{ POST_TYPE_LABELS[item.postType] }}</span>
                <span class="stp-node__time">{{ formatExactTime(item.publishedAt) }}</span>
                <span v-if="formatMetrics(item.metrics)" class="stp-node__metric">{{ formatMetrics(item.metrics) }}</span>
              </div>
              <div v-if="safeHttpUrl(item.url)" class="stp-node__ops">
                <button type="button" class="stp-micro" @click="emit('openUrl', item.url, item.title)">深读</button>
                <button type="button" class="stp-micro stp-micro--accent" title="以该条过往动态为起点展开溯源" @click="emit('traceUrl', item.url)">
                  以此开溯源
                </button>
              </div>
            </div>

            <p v-if="item.title && item.title !== item.summary" class="stp-node__title">{{ item.title }}</p>
            <p v-if="item.summary" class="stp-node__text">{{ item.summary }}</p>

            <div v-if="item.images && item.images.length > 0" class="stp-imgs">
              <button v-for="(img, idx) in item.images" :key="img" type="button" class="stp-thumb-btn" title="放大查看原图" @click="emit('previewImages', item.images!, idx)">
                <img v-if="!failedImages.has(img)" :src="toMediaProxyUrl(img)" :alt="`过往动态附图 ${idx + 1}`" class="stp-thumb" loading="lazy" @error="markImageFailed(img)" />
                <span v-else class="stp-thumb-fallback">图不可用</span>
              </button>
            </div>
          </article>
        </div>
      </section>

      <p v-else class="stp-empty">未命中匹配的公开过往动态</p>
    </template>

    <p v-else class="stp-empty">
      {{ mode === 'trace' ? '请先深读或输入链接后再发起溯源' : '输入平台与博主 ID，点击「查过往」核验历史发言' }}
    </p>
  </section>
</template>

<style scoped>
.stp-root { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.stp-bar { display: flex; align-items: center; gap: 6px; margin-top: 10px; }
.stp-bar--tight { margin-top: 0; }
.stp-author-form { display: flex; flex-direction: column; gap: 6px; margin-top: 10px; }

.stp-input, .stp-select { height: 30px; padding: 0 9px; border: 1px solid var(--os-border); border-radius: 7px; background: var(--os-bg); color: var(--os-text); font-size: 12px; outline: none; }
.stp-input { flex: 1; min-width: 0; }
.stp-input:focus, .stp-select:focus { border-color: var(--os-primary); }
.stp-select { flex: none; cursor: pointer; }
.stp-select--sm { width: 78px; }

.stp-btn { height: 30px; padding: 0 10px; border: 1px solid var(--os-border); border-radius: 7px; background: var(--gn-card); color: var(--os-text-2); font-size: 12px; cursor: pointer; white-space: nowrap; flex: none; }
.stp-btn:hover:not(:disabled) { border-color: var(--os-primary); color: var(--os-primary); }
.stp-btn--primary { border-color: transparent; background: var(--os-primary); color: #fff; font-weight: 500; }
.stp-btn--primary:hover:not(:disabled) { background: var(--os-primary-hover); color: #fff; }
.stp-btn:disabled { opacity: 0.52; cursor: not-allowed; }

.stp-loading { display: flex; flex-direction: column; gap: 10px; padding-top: 4px; }
.stp-progress { margin: 0; display: flex; align-items: center; gap: 7px; font-size: 12.5px; color: var(--os-text-2); }
.stp-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--os-primary); flex: none; animation: stp-pulse 1.2s ease-in-out infinite; }
.stp-skeletons { display: flex; flex-direction: column; gap: 8px; }
.stp-sk { border-radius: 8px; background: linear-gradient(90deg, var(--os-bg-subtle) 25%, rgba(148, 163, 184, 0.14) 50%, var(--os-bg-subtle) 75%); background-size: 200% 100%; animation: stp-shimmer 1.3s infinite; }
.stp-sk--sm { height: 34px; width: 72%; }
.stp-sk--md { height: 58px; }
.stp-sk--lg { height: 92px; }

.stp-err-box { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 9px 11px; border-radius: 8px; background: var(--os-bg-subtle); }
.stp-error { margin: 0; font-size: 12px; color: var(--os-danger); line-height: 1.45; }

.stp-verdict { display: flex; flex-direction: column; gap: 5px; padding: 9px 11px; border-radius: 8px; background: var(--os-bg-subtle); }
.stp-verdict__top { display: flex; align-items: flex-start; gap: 7px; }
.stp-verdict__headline { margin: 0; font-size: 12.5px; font-weight: 600; color: var(--os-text); line-height: 1.45; }
.stp-verdict__meta { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 11px; color: var(--os-text-3); font-variant-numeric: tabular-nums; }
.stp-risk { flex: none; padding: 1px 7px; border-radius: 999px; font-size: 11px; font-weight: 600; white-space: nowrap; }
.stp-risk.is-high { background: var(--dsw-static-red-50); color: var(--os-danger); }
.stp-risk.is-caution { background: var(--dsw-static-amber-100); color: var(--os-warn); }
.stp-risk.is-low { background: var(--dsw-static-green-100); color: var(--os-success); }
.stp-risk.is-unknown { background: var(--gn-card); color: var(--os-text-3); }
.stp-link-btn { margin-left: auto; padding: 0; border: none; background: transparent; color: var(--os-primary); font-size: 11px; cursor: pointer; white-space: nowrap; }
.stp-link-btn:hover { text-decoration: underline; }

.stp-warn-banner { padding: 8px 10px; border-radius: 8px; background: var(--dsw-static-amber-100); display: flex; flex-direction: column; gap: 6px; }
.stp-warn-banner__title { font-size: 11.5px; font-weight: 600; color: var(--os-warn); }
.stp-warn-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 5px; }
.stp-warn-item { display: flex; flex-direction: column; gap: 2px; }
.stp-warn-item__main { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; font-size: 11px; }
.stp-warn-item__text { margin: 0; font-size: 11.5px; color: var(--os-text); line-height: 1.4; word-break: break-word; }

.stp-author-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; padding: 4px 2px; font-size: 11.5px; color: var(--os-text-3); }
.stp-author-name { font-weight: 600; color: var(--os-text); }
.stp-author-stat { margin-left: auto; font-variant-numeric: tabular-nums; }
.stp-ext { color: var(--os-primary); text-decoration: none; white-space: nowrap; }
.stp-ext:hover { text-decoration: underline; }

.stp-groups { display: flex; flex-direction: column; gap: 6px; }
.stp-group { border: none; background: transparent; }
.stp-group__head {
  position: sticky; top: 0; z-index: 2;
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 7px 2px; background: rgba(255, 253, 248, 0.88); backdrop-filter: blur(8px);
  border-bottom: 1px solid var(--os-border-soft); cursor: pointer; user-select: none;
}
.stp-group__title { display: flex; align-items: center; gap: 5px; font-size: 12px; font-weight: 600; color: var(--os-text-2); }
.stp-group__head.is-danger .stp-group__title { color: var(--os-danger); }
.stp-group__head.is-success .stp-group__title { color: var(--os-success); }
.stp-chevron { display: inline-block; font-size: 11px; transition: transform 0.16s ease; }
.stp-chevron.is-open { transform: rotate(90deg); }
.stp-count { padding: 0 6px; border-radius: 999px; background: var(--os-bg-subtle); font-size: 10.5px; font-weight: 600; color: var(--os-text-3); font-variant-numeric: tabular-nums; }
.stp-toggle-pill { padding: 1px 8px; border: 1px solid var(--os-border-soft); border-radius: 999px; background: transparent; color: var(--os-text-3); font-size: 11px; cursor: pointer; white-space: nowrap; }
.stp-toggle-pill:hover { border-color: var(--os-primary); color: var(--os-primary); }

.stp-group__body {
  margin: 4px 0 6px 5px; padding: 2px 3px 2px 10px; border-left: 1px solid var(--os-border-soft);
  max-height: 280px; overflow-y: auto; display: flex; flex-direction: column; gap: 8px;
  scrollbar-width: thin; scrollbar-color: transparent transparent;
}
.stp-group__body--author { max-height: 360px; }
.stp-group__body:hover { scrollbar-color: rgba(22, 29, 41, 0.16) transparent; }
.stp-group__body::-webkit-scrollbar { width: 3.5px; }
.stp-group__body::-webkit-scrollbar-track { background: transparent; }
.stp-group__body::-webkit-scrollbar-thumb { background: transparent; border-radius: 999px; }
.stp-group__body:hover::-webkit-scrollbar-thumb { background: rgba(22, 29, 41, 0.16); }
.stp-group__body::-webkit-scrollbar-thumb:hover { background: rgba(22, 29, 41, 0.28); }

.stp-node { padding: 7px 9px; border-radius: 7px; background: transparent; display: flex; flex-direction: column; gap: 4px; transition: background 0.14s ease; }
.stp-node:hover { background: var(--os-bg-subtle); }
.stp-node__top { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 5px; }
.stp-node__who { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; font-size: 11px; min-width: 0; }
.stp-node__author { font-weight: 600; color: var(--os-text-2); }
.stp-node__time, .stp-node__metric { color: var(--os-text-3); font-variant-numeric: tabular-nums; }
.stp-node__ops { display: inline-flex; align-items: center; gap: 5px; flex: none; }

.stp-pill { padding: 1px 6px; border-radius: 4px; font-size: 10.5px; font-weight: 600; background: var(--os-bg-subtle); color: var(--os-text-2); white-space: nowrap; }
.stp-pill.is-danger { background: var(--dsw-static-red-50); color: var(--os-danger); }
.stp-pill.is-ok { background: var(--dsw-static-green-100); color: var(--os-success); }
.stp-pill.is-warn { background: var(--gn-card); color: var(--os-warn); }

.stp-micro { height: 20px; padding: 0 6px; border: 1px solid var(--os-border); border-radius: 5px; background: var(--gn-card); color: var(--os-text-2); font-size: 10.5px; cursor: pointer; white-space: nowrap; }
.stp-micro:hover { border-color: var(--os-primary); color: var(--os-primary); }
.stp-micro--accent { border-color: color-mix(in srgb, var(--os-primary) 35%, transparent); color: var(--os-primary); }
.stp-micro--accent:hover { background: var(--gn-accent-soft); }

.stp-node__title { margin: 0; font-size: 12px; font-weight: 600; color: var(--os-text); line-height: 1.4; word-break: break-word; }
.stp-node__reason { margin: 0; font-size: 11px; color: var(--os-warn); line-height: 1.35; }
.stp-node__text { margin: 0; font-size: 12px; color: var(--os-text-2); line-height: 1.5; white-space: pre-wrap; word-break: break-word; }
.stp-node__err { margin: 0; font-size: 11.5px; color: var(--os-danger); }

.stp-imgs { display: flex; flex-wrap: wrap; gap: 6px; padding-top: 2px; }
.stp-thumb-btn { width: 78px; height: 58px; padding: 0; border: 1px solid var(--os-border-soft); border-radius: 6px; overflow: hidden; background: var(--os-bg-subtle); cursor: zoom-in; }
.stp-thumb-btn:hover { border-color: var(--os-primary); }
.stp-thumb { width: 100%; height: 100%; object-fit: cover; display: block; }
.stp-thumb-fallback { display: flex; align-items: center; justify-content: center; width: 100%; height: 100%; font-size: 10.5px; color: var(--os-text-4); }
.stp-empty { margin: 18px 0; text-align: center; font-size: 12px; color: var(--os-text-4); }

@keyframes stp-pulse { 0%, 100% { opacity: 0.35; } 50% { opacity: 1; } }
@keyframes stp-shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
</style>
