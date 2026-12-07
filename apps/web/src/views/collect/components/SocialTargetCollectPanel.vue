<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import {
  fetchBilibiliCreator,
  fetchCapabilities,
  type BilibiliCreatorFeedResult,
  type PlatformCapabilityItem,
  type SocialVideoCandidate
} from '@/api/social-collect'
import {
  detectBilibiliCreatorSpace,
  detectSocialPlatform,
  SOCIAL_PLATFORM_LABELS
} from '../composables/detect-social-link'
import { type SuggestedCollectBudget, useCollect } from '../composables/useCollect'
import CollectBudgetPopover from './CollectBudgetPopover.vue'
import LinkCollectResult from './LinkCollectResult.vue'
import SocialCandidateFinder from './SocialCandidateFinder.vue'

const props = defineProps<{
  initialUrl?: string
  incomingBudget?: SuggestedCollectBudget | null
}>()

const emit = defineEmits<{
  (event: 'go-review-import'): void
}>()

type SocialCapId = 'bilibili' | 'douyin' | 'xiaohongshu'

const DEFAULT_CAPABILITIES: Record<SocialCapId, PlatformCapabilityItem> = {
  bilibili: {
    id: 'bilibili',
    available: true,
    reason: 'ok',
    authMode: 'guest_free',
    riskLevel: 'low',
    safeDefault: '全免登录（WBI 匿名签名 + buvid3 访客指纹），支持视频评论、楼中楼与 UP 主投稿列表',
    antiBanNotes: ['翻页与楼中楼内置 350–650ms 抖动节流，遇 -412/-352 立即停止请求保已采数据'],
    cooldownUntil: null
  },
  douyin: {
    id: 'douyin',
    available: true,
    reason: 'ok',
    authMode: 'guest_first',
    riskLevel: 'low',
    safeDefault: '默认免登录访客态（移动分享页 _ROUTER_DATA 详情 + 匿名一级评论，零主号风险）',
    antiBanNotes: ['详情优先走无 Cookie 移动分享页；翻页 550–950ms 节流，遇 403/429 自动进入 15 分钟冷却'],
    cooldownUntil: null
  },
  xiaohongshu: {
    id: 'xiaohongshu',
    available: true,
    reason: 'ok',
    authMode: 'login_guarded',
    riskLevel: 'high',
    safeDefault: '默认免登录仅提正文与图文（0 封号风险）；评论分析强烈建议走「评价文本导入」',
    antiBanNotes: [
      '默认绝不启动自动化浏览器或携带主号 Cookie',
      '受限评论模式硬封顶 60 条，命中 300013/验证码立即熔断停机并冷却 6 小时'
    ],
    cooldownUntil: null
  }
}

const capabilities = ref<Record<SocialCapId, PlatformCapabilityItem>>({ ...DEFAULT_CAPABILITIES })

const {
  url,
  sortMode,
  maxParentPages,
  maxComments,
  includeReplies,
  maxReplyRoots,
  maxReplyPagesPerRoot,
  autoAnalyze,
  estimatedRequests,
  applyBudgetPreset,
  applySuggestedBudget,
  resetBudgetDefaults,
  xhsMode,
  loading,
  error,
  result,
  exportTip,
  job,
  jobRunning,
  tableRows,
  collect,
  collectAll,
  stopJob,
  exportAs
} = useCollect()

const showFinder = ref(false)
const creatorKeyword = ref('')
const creatorLoading = ref(false)
const creatorError = ref<string | null>(null)
const creatorFeed = ref<BilibiliCreatorFeedResult | null>(null)
const creatorCollapsed = ref(false)

watch(
  () => props.initialUrl,
  (next) => {
    const clean = next?.trim()
    if (clean) url.value = clean
  },
  { immediate: true }
)

watch(
  () => props.incomingBudget,
  (next) => {
    if (next) applySuggestedBudget(next)
  },
  { immediate: true }
)

const detectedPlatform = computed(() => detectSocialPlatform(url.value))
const finderInitialQuery = computed(() =>
  !detectedPlatform.value && url.value.trim() ? url.value.trim() : ''
)
const creatorMid = computed(() => detectBilibiliCreatorSpace(url.value))
const isCreatorMode = computed(() => Boolean(creatorMid.value))
const isXhsMode = computed(() => !isCreatorMode.value && detectedPlatform.value === 'xiaohongshu')

watch(isXhsMode, (next) => {
  if (!next) xhsMode.value = 'safe_note_only'
})

watch(maxComments, (val) => {
  if (isXhsMode.value && xhsMode.value === 'guarded_comments') {
    if (!Number.isFinite(val) || val < 1) maxComments.value = 1
    else if (val > 60) maxComments.value = 60
  }
})

function toggleXhsGuarded(checked: boolean) {
  if (checked) {
    xhsMode.value = 'guarded_comments'
    if (!Number.isFinite(maxComments.value) || maxComments.value < 1 || maxComments.value > 60) {
      maxComments.value = 60
    }
    return
  }
  xhsMode.value = 'safe_note_only'
}

function formatCooldownHm(iso: string | null | undefined): string | null {
  if (!iso) return null
  const date = new Date(iso)
  const ms = date.getTime()
  if (Number.isNaN(ms) || ms <= Date.now()) return null
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function capTooltip(cap: PlatformCapabilityItem): string {
  const parts = [cap.safeDefault, ...(cap.antiBanNotes ?? [])].filter(Boolean)
  return parts.join(' ｜ ')
}

const statusBadges = computed(() => {
  const bili = capabilities.value.bilibili ?? DEFAULT_CAPABILITIES.bilibili
  const dy = capabilities.value.douyin ?? DEFAULT_CAPABILITIES.douyin
  const xhs = capabilities.value.xiaohongshu ?? DEFAULT_CAPABILITIES.xiaohongshu

  const dyCooldown = formatCooldownHm(dy.cooldownUntil)
  const xhsCooldown = formatCooldownHm(xhs.cooldownUntil)

  return [
    {
      id: 'bilibili',
      name: 'B站',
      text: '免登录 · 视频/UP主',
      tone: 'green',
      title: capTooltip(bili)
    },
    {
      id: 'douyin',
      name: '抖音',
      text: dyCooldown ? `冷却至 ${dyCooldown}` : '免登录访客 · 分享链',
      tone: dyCooldown ? 'amber' : 'green',
      title: capTooltip(dy)
    },
    {
      id: 'xiaohongshu',
      name: '小红书',
      text: xhsCooldown ? `熔断冷却至 ${xhsCooldown}` : '默认免登录正文 · 高风控防护',
      tone: xhsCooldown ? 'red' : 'amber',
      title: capTooltip(xhs)
    }
  ]
})

async function refreshCapabilities() {
  try {
    const res = await fetchCapabilities()
    const next: Record<SocialCapId, PlatformCapabilityItem> = { ...DEFAULT_CAPABILITIES }
    for (const item of res.platforms) {
      if (item.id === 'bilibili' || item.id === 'douyin' || item.id === 'xiaohongshu') {
        next[item.id] = item
      }
    }
    capabilities.value = next
  } catch {
    // 静默降级为本地默认元数据
  }
}

async function runCreatorFetch() {
  const target = url.value.trim()
  if (!target || creatorLoading.value) return
  creatorLoading.value = true
  creatorError.value = null
  try {
    const res = await fetchBilibiliCreator({
      url: target,
      limit: 20,
      ...(creatorKeyword.value.trim() ? { keyword: creatorKeyword.value.trim() } : {})
    })
    if (!res.ok) {
      creatorError.value = res.error ?? '拉取 UP 主投稿失败'
      creatorFeed.value = null
      return
    }
    creatorFeed.value = res
    creatorCollapsed.value = false
  } catch (cause) {
    creatorError.value = cause instanceof Error ? cause.message : '拉取 UP 主投稿失败'
  } finally {
    creatorLoading.value = false
  }
}

async function runCollect(all: boolean) {
  if (!url.value.trim()) return
  if (all) await collectAll()
  else await collect()
  void refreshCapabilities()
}

function onPickCandidate(candidate: SocialVideoCandidate) {
  url.value = candidate.url
  applySuggestedBudget(candidate.advisory.suggestedBudget)
  if (candidate.platform === 'xiaohongshu' || detectSocialPlatform(candidate.url) === 'xiaohongshu') {
    xhsMode.value = 'safe_note_only'
  }
  showFinder.value = false
  void runCollect(false)
}

function collectCreatorVideo(videoUrl: string) {
  url.value = videoUrl
  creatorCollapsed.value = true
  void runCollect(false)
}

function handleSubmit() {
  if (isCreatorMode.value) {
    void runCreatorFetch()
    return
  }
  void runCollect(false)
}

function clearTarget() {
  url.value = ''
  creatorKeyword.value = ''
  creatorError.value = null
}

function formatCount(n: number): string {
  if (n >= 10000) return `${(n / 10000).toFixed(1).replace(/\.0$/, '')}万`
  return String(n)
}

function formatDate(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

onMounted(() => {
  void refreshCapabilities()
})
</script>

<template>
  <section class="stc">
    <div class="stc-status" aria-label="三平台防风控安全状态">
      <span
        v-for="badge in statusBadges"
        :key="badge.id"
        class="stc-badge"
        :class="`is-${badge.tone}`"
        :title="badge.title"
      >
        <span class="stc-badge__dot" aria-hidden="true" />
        <strong>{{ badge.name }}</strong>
        <span>{{ badge.text }}</span>
      </span>

      <button
        type="button" class="stc-finder-btn" :class="{ 'is-active': showFinder }"
        title="按关键词检索 B 站候选视频并查看讨论热度与推荐采集预算"
        @click="showFinder = !showFinder"
      >
        搜视频选目标
      </button>
    </div>

    <SocialCandidateFinder v-if="showFinder" :initial-query="finderInitialQuery" @pick="onPickCandidate" @close="showFinder = false" />

    <form class="stc-bar" @submit.prevent="handleSubmit">
      <div class="stc-input-wrap">
        <input
          v-model="url"
          class="stc-input"
          placeholder="粘贴 B站视频/UP主主页、抖音分享链或小红书笔记链接…"
          aria-label="目标社媒链接"
        />
        <button
          v-if="url"
          type="button"
          class="stc-clear"
          title="清空链接"
          aria-label="清空链接"
          @click="clearTarget"
        >
          ×
        </button>
      </div>

      <template v-if="isCreatorMode">
        <input
          v-model="creatorKeyword"
          class="stc-kw"
          placeholder="投稿关键词（可选）"
          aria-label="UP主投稿过滤关键词"
        />
        <button
          type="submit"
          class="stc-btn stc-btn--primary"
          :disabled="!url.trim() || creatorLoading"
        >
          {{ creatorLoading ? '拉取中…' : '拉取投稿' }}
        </button>
      </template>

      <template v-else-if="isXhsMode">
        <button
          type="submit"
          class="stc-btn stc-btn--primary"
          :disabled="!url.trim() || loading || jobRunning"
        >
          {{
            loading
              ? xhsMode === 'safe_note_only'
                ? '提取中…'
                : '采集中…'
              : xhsMode === 'safe_note_only'
                ? '安全提正文'
                : '受限采评论'
          }}
        </button>
      </template>

      <template v-else>
        <CollectBudgetPopover
          v-model:sort-mode="sortMode"
          v-model:max-parent-pages="maxParentPages"
          v-model:include-replies="includeReplies"
          v-model:max-reply-roots="maxReplyRoots"
          v-model:max-reply-pages-per-root="maxReplyPagesPerRoot"
          v-model:auto-analyze="autoAnalyze"
          :estimated-requests="estimatedRequests"
          :disabled="jobRunning"
          @apply-preset="applyBudgetPreset"
          @reset-defaults="resetBudgetDefaults"
        />

        <button type="button" class="stc-btn" :disabled="!url.trim() || loading || jobRunning" title="后台全量抓取该内容全部评论" @click="void runCollect(true)">
          {{ jobRunning ? '全量中…' : '全量' }}
        </button>

        <button type="submit" class="stc-btn stc-btn--primary" :disabled="!url.trim() || loading || jobRunning">
          {{ loading && !jobRunning ? '采集中…' : sortMode === 'hot' ? '采热评' : '采评论' }}
        </button>
      </template>
    </form>

    <div v-if="isXhsMode" class="stc-xhs-box">
      <div class="stc-xhs-tip">
        <span>免登录安全模式：仅取正文与图文，0 封号风险</span>
        <button type="button" class="stc-link" @click="emit('go-review-import')">
          去评价文本导入 →
        </button>
      </div>
      <label class="stc-check stc-xhs-guard">
        <input
          type="checkbox"
          :checked="xhsMode === 'guarded_comments'"
          :disabled="loading"
          @change="toggleXhsGuarded(($event.target as HTMLInputElement).checked)"
        />
        <span>受限模式抓评论（≤60条，禁用主号）</span>
      </label>
    </div>

    <div v-else-if="detectedPlatform && !isCreatorMode" class="stc-hint">
      已识别 {{ SOCIAL_PLATFORM_LABELS[detectedPlatform] }} 目标链接
    </div>

    <p v-if="creatorError" class="stc-err">{{ creatorError }}</p>

    <section v-if="creatorFeed" class="stc-creator">
      <header class="stc-creator__head">
        <div class="stc-creator__info">
          <strong>{{ creatorFeed.author || `UP主 ${creatorFeed.mid}` }}</strong>
          <span class="stc-tag">
            {{ creatorFeed.fetchStrategy === 'wbi_cookie' ? 'WBI 登录态' : 'WBI 免登录' }}
          </span>
          <span class="stc-muted">共 {{ creatorFeed.items.length }} / {{ creatorFeed.total }} 条投稿</span>
        </div>
        <div class="stc-creator__ops">
          <button
            type="button"
            class="stc-btn stc-btn--sm"
            @click="creatorCollapsed = !creatorCollapsed"
          >
            {{ creatorCollapsed ? '展开清单' : '收起清单' }}
          </button>
          <button type="button" class="stc-btn stc-btn--sm" @click="creatorFeed = null">关闭</button>
        </div>
      </header>

      <ul v-if="creatorFeed.warnings.length > 0" class="stc-creator__warn">
        <li v-for="w in creatorFeed.warnings" :key="w">{{ w }}</li>
      </ul>

      <ul v-if="!creatorCollapsed" class="stc-creator__list">
        <li v-if="creatorFeed.items.length === 0" class="stc-creator__empty">
          未匹配到相关投稿视频
        </li>
        <li v-for="item in creatorFeed.items" :key="item.bvid" class="stc-creator__item">
          <div class="stc-creator__main">
            <a :href="item.url" target="_blank" rel="noreferrer" class="stc-creator__title">
              {{ item.title }}
            </a>
            <div class="stc-creator__meta">
              <span>播放 {{ formatCount(item.playCount) }}</span>
              <span>评论 {{ formatCount(item.commentCount) }}</span>
              <span v-if="item.duration">{{ item.duration }}</span>
              <span v-if="formatDate(item.publishedAt)">{{ formatDate(item.publishedAt) }}</span>
            </div>
          </div>
          <button
            type="button"
            class="stc-btn stc-btn--sm stc-btn--accent"
            :disabled="loading || jobRunning"
            @click="collectCreatorVideo(item.url)"
          >
            采评论
          </button>
        </li>
      </ul>
    </section>

    <LinkCollectResult
      :result="result"
      :table-rows="tableRows"
      :job="job"
      :job-running="jobRunning"
      :loading="loading"
      :error="error"
      :export-tip="exportTip"
      :auto-analyze="autoAnalyze"
      @stop-job="stopJob"
      @export="exportAs"
      @go-review-import="emit('go-review-import')"
    />
  </section>
</template>

<style scoped>
.stc { display: flex; flex-direction: column; gap: 10px; }
.stc-status { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.stc-finder-btn {
  margin-left: auto; height: 26px; padding: 0 10px; border: 1px solid var(--os-border);
  border-radius: 999px; background: var(--gn-card); color: var(--os-text-2);
  font-size: 11.5px; font-weight: 500; cursor: pointer; white-space: nowrap;
}
.stc-finder-btn:hover,
.stc-finder-btn.is-active {
  border-color: var(--os-primary); background: var(--gn-accent-soft); color: var(--os-primary);
}
.stc-badge {
  display: inline-flex; align-items: center; gap: 5px; height: 24px; padding: 0 9px;
  border-radius: 999px; font-size: 11.5px; white-space: nowrap; cursor: help;
}
.stc-badge__dot { width: 6px; height: 6px; border-radius: 50%; flex: none; }
.stc-badge.is-green { background: var(--dsw-static-green-100); color: var(--os-success); }
.stc-badge.is-green .stc-badge__dot { background: var(--os-success); }
.stc-badge.is-amber { background: var(--dsw-static-amber-100); color: var(--os-warn); }
.stc-badge.is-amber .stc-badge__dot { background: var(--os-warn); }
.stc-badge.is-red { background: var(--dsw-static-red-50); color: var(--os-danger); }
.stc-badge.is-red .stc-badge__dot { background: var(--os-danger); }

.stc-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.stc-input-wrap { position: relative; flex: 1 1 280px; min-width: 210px; display: flex; align-items: center; }
.stc-input, .stc-kw {
  height: 34px; border: 1px solid var(--os-border); border-radius: 8px;
  background: var(--gn-card); color: var(--os-text); font-size: 13px; outline: none;
}
.stc-input { width: 100%; padding: 0 28px 0 11px; }
.stc-kw { width: 150px; padding: 0 10px; font-size: 12.5px; }
.stc-input:focus, .stc-kw:focus { border-color: var(--os-primary); }
.stc-clear {
  position: absolute; right: 6px; width: 20px; height: 20px; padding: 0; border: none;
  border-radius: 999px; background: var(--os-bg-subtle); color: var(--os-text-3);
  font-size: 14px; line-height: 1; cursor: pointer; display: grid; place-items: center;
}
.stc-clear:hover { color: var(--os-text); }

.stc-btn {
  height: 34px; padding: 0 12px; border: 1px solid var(--os-border); border-radius: 8px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 12.5px; cursor: pointer; white-space: nowrap;
}
.stc-btn:hover:not(:disabled) { border-color: var(--os-primary); color: var(--os-primary); }
.stc-btn.is-active { border-color: var(--os-primary); color: var(--os-primary); }
.stc-btn--primary { border-color: transparent; background: var(--os-primary); color: #fff; font-weight: 500; }
.stc-btn--primary:hover:not(:disabled) { background: var(--os-primary-hover); color: #fff; }
.stc-btn--sm { height: 26px; padding: 0 9px; border-radius: 6px; font-size: 11.5px; }
.stc-btn--accent { border-color: var(--os-primary); color: var(--os-primary); }
.stc-btn:disabled { opacity: 0.5; cursor: not-allowed; }

.stc-check { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--os-text-2); cursor: pointer; }

.stc-xhs-box { display: flex; flex-direction: column; gap: 6px; }
.stc-xhs-tip {
  display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
  padding: 6px 10px; border-radius: 8px; background: var(--dsw-static-amber-100);
  color: var(--os-warn); font-size: 12px;
}
.stc-xhs-guard { padding-left: 2px; font-size: 12px; color: var(--os-text-3); }
.stc-link {
  border: none; background: transparent; padding: 0; color: var(--os-primary);
  font-size: 12px; font-weight: 500; cursor: pointer; white-space: nowrap;
}
.stc-link:hover { text-decoration: underline; }
.stc-hint { font-size: 11.5px; color: var(--os-text-3); }
.stc-err { margin: 0; font-size: 12.5px; color: var(--os-danger); }

.stc-creator {
  border: 1px solid var(--os-border-soft); border-radius: 10px;
  background: var(--gn-card); padding: 10px 12px; display: flex; flex-direction: column; gap: 8px;
}
.stc-creator__head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.stc-creator__info { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; font-size: 12.5px; color: var(--os-text); }
.stc-creator__ops { display: flex; align-items: center; gap: 6px; }
.stc-tag {
  padding: 1px 7px; border-radius: 999px; background: var(--dsw-static-green-100);
  color: var(--os-success); font-size: 11px; font-weight: 500;
}
.stc-muted { font-size: 11.5px; color: var(--os-text-3); }
.stc-creator__warn { margin: 0; padding-left: 16px; color: var(--os-warn); font-size: 11.5px; }
.stc-creator__list {
  list-style: none; margin: 0; padding: 0; max-height: 290px; overflow-y: auto;
  border-top: 1px solid var(--os-border-soft);
}
.stc-creator__empty { padding: 14px 0; text-align: center; font-size: 12px; color: var(--os-text-4); }
.stc-creator__item {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 8px 4px; border-bottom: 1px solid var(--os-border-soft);
}
.stc-creator__item:last-child { border-bottom: none; }
.stc-creator__main { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 3px; }
.stc-creator__title {
  font-size: 12.5px; font-weight: 500; color: var(--os-text); text-decoration: none;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.stc-creator__title:hover { color: var(--os-primary); text-decoration: underline; }
.stc-creator__meta { display: flex; flex-wrap: wrap; gap: 8px; font-size: 11.5px; color: var(--os-text-3); }
</style>
