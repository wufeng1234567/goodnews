<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { listPlatformAccounts, type PlatformAccountView } from '@/api/platform-accounts'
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
  type SocialLinkPlatform
} from '../composables/detect-social-link'
import { type SuggestedCollectBudget, useCollect } from '../composables/useCollect'
import { formatCollectWarning } from '../composables/collect-record-context'
import CollectBudgetPopover from './CollectBudgetPopover.vue'
import CollectHistoryList from './CollectHistoryList.vue'
import PlatformSafetyStrip from './PlatformSafetyStrip.vue'
import SocialCandidateFinder from './SocialCandidateFinder.vue'

const props = defineProps<{
  initialUrl?: string
  incomingBudget?: SuggestedCollectBudget | null
}>()

const emit = defineEmits<{
  (event: 'go-review-import'): void
}>()

const router = useRouter()

const DEFAULT_CAPABILITIES: Record<SocialLinkPlatform, PlatformCapabilityItem> = {
  bilibili: {
    id: 'bilibili', available: true, reason: 'ok', authMode: 'guest_free', riskLevel: 'low',
    safeDefault: '全免登录（WBI 匿名签名 + buvid3 访客指纹），支持视频评论、楼中楼与 UP 主投稿列表',
    antiBanNotes: ['翻页与楼中楼内置 350–650ms 抖动节流，遇 -412/-352 立即停止请求保已采数据'], cooldownUntil: null
  },
  douyin: {
    id: 'douyin', available: true, reason: 'ok', authMode: 'guest_first', riskLevel: 'low',
    safeDefault: '默认免登录访客态（移动分享页 _ROUTER_DATA 详情 + 匿名一级评论，零主号风险）',
    antiBanNotes: ['详情优先走无 Cookie 移动分享页；翻页 550–950ms 节流，遇 403/429 自动进入 15 分钟冷却'], cooldownUntil: null
  },
  xiaohongshu: {
    id: 'xiaohongshu', available: true, reason: 'ok', authMode: 'login_guarded', riskLevel: 'high',
    safeDefault: '默认免登录仅提正文与图文（0 封号风险）；评论分析建议走「评价文本导入」',
    antiBanNotes: ['默认绝不启动自动化浏览器或携带主号 Cookie', '受限评论模式硬封顶 60 条，命中 300013/验证码立即熔断停机并冷却 6 小时'], cooldownUntil: null
  },
  taobao: {
    id: 'taobao', available: true, reason: 'ok', authMode: 'login_guarded', riskLevel: 'high',
    safeDefault: '默认安全探测不发全量评接口；商品评价建议用「评价文本/JSON导入」或小号低频取评',
    antiBanNotes: ['仅建议绑定非主力小号低频取评，触发滑块/风控立即熔断并冷却 6 小时'], cooldownUntil: null
  },
  jd: {
    id: 'jd', available: true, reason: 'ok', authMode: 'login_guarded', riskLevel: 'high',
    safeDefault: '默认安全探测提取商品公开信息；全量评价建议走「评价文本/JSON导入」或小号低频取评',
    antiBanNotes: ['仅建议绑定非主力小号低频取评，触发频率/安全限制立即熔断冷却 2 小时'], cooldownUntil: null
  }
}

const capabilities = ref<Record<SocialLinkPlatform, PlatformCapabilityItem>>({ ...DEFAULT_CAPABILITIES })
const poolAccounts = ref<PlatformAccountView[]>([])
const historyRef = ref<InstanceType<typeof CollectHistoryList> | null>(null)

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
  ecomMode,
  reviewFilter,
  selectedAccountId,
  loading,
  error,
  job,
  jobRunning,
  collect,
  collectAll,
  stopJob,
  onCollected
} = useCollect()

onCollected((outcome) => {
  void historyRef.value?.refresh(true)
  const target = autoAnalyze.value && outcome.totalFetched > 0 ? 'analysis' : 'raw'
  void router.push(`/collect/records/${encodeURIComponent(outcome.localContentId)}/${target}`)
})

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
const isEcomMode = computed(
  () => !isCreatorMode.value && (detectedPlatform.value === 'taobao' || detectedPlatform.value === 'jd')
)

watch(isXhsMode, (next) => {
  if (!next) xhsMode.value = 'safe_note_only'
})

watch(maxComments, (val) => {
  if (isXhsMode.value && xhsMode.value === 'guarded_comments') {
    if (!Number.isFinite(val) || val < 1) maxComments.value = 1
    else if (val > 60) maxComments.value = 60
  }
})

watch(xhsMode, (mode) => {
  if (mode === 'guarded_comments' && (!Number.isFinite(maxComments.value) || maxComments.value < 1 || maxComments.value > 60)) {
    maxComments.value = 60
  }
})

async function refreshCapabilities() {
  try {
    const res = await fetchCapabilities()
    const next: Record<SocialLinkPlatform, PlatformCapabilityItem> = { ...DEFAULT_CAPABILITIES }
    for (const item of res.platforms) {
      if (
        item.id === 'bilibili' ||
        item.id === 'douyin' ||
        item.id === 'xiaohongshu' ||
        item.id === 'taobao' ||
        item.id === 'jd'
      ) {
        next[item.id] = item
      }
    }
    capabilities.value = next
  } catch {
    // 静默降级为本地默认元数据
  }
}

async function refreshPoolAccounts() {
  try {
    const overview = await listPlatformAccounts()
    poolAccounts.value = overview.items
  } catch {
    // 静默降级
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
  void refreshPoolAccounts()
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
  void refreshPoolAccounts()
  window.addEventListener('goodnews:platform-accounts-updated', refreshPoolAccounts)
})

onBeforeUnmount(() => {
  window.removeEventListener('goodnews:platform-accounts-updated', refreshPoolAccounts)
})
</script>

<template>
  <section class="stc">
    <PlatformSafetyStrip
      v-model:xhs-mode="xhsMode"
      v-model:ecom-mode="ecomMode"
      v-model:review-filter="reviewFilter"
      v-model:account-id="selectedAccountId"
      :capabilities="capabilities"
      :accounts="poolAccounts"
      :detected-platform="detectedPlatform"
      :is-creator-mode="isCreatorMode"
      :show-finder="showFinder"
      :loading="loading"
      @toggle-finder="showFinder = !showFinder"
      @go-review-import="emit('go-review-import')"
      @go-account-pool="void router.push(`/settings/accounts/${detectedPlatform ?? 'all'}`)"
    >
      <SocialCandidateFinder
        v-if="showFinder"
        :initial-query="finderInitialQuery"
        @pick="onPickCandidate"
        @close="showFinder = false"
      />

      <form class="stc-bar" @submit.prevent="handleSubmit">
        <div class="stc-input-wrap">
          <input
            v-model="url"
            class="stc-input"
            placeholder="粘贴 B站 / 抖音 / 小红书 / 淘宝天猫 / 京东 链接，或点「先搜视频」挑选目标"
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
          <CollectBudgetPopover
            v-if="xhsMode === 'guarded_comments'"
            v-model:sort-mode="sortMode"
            v-model:max-comments="maxComments"
            v-model:max-parent-pages="maxParentPages"
            v-model:include-replies="includeReplies"
            v-model:max-reply-roots="maxReplyRoots"
            v-model:max-reply-pages-per-root="maxReplyPagesPerRoot"
            v-model:auto-analyze="autoAnalyze"
            :max-comments-cap="60"
            :estimated-requests="estimatedRequests"
            :disabled="jobRunning"
            @apply-preset="applyBudgetPreset"
            @reset-defaults="resetBudgetDefaults"
          />
          <button
            type="submit"
            class="stc-btn stc-btn--primary"
            :disabled="!url.trim() || loading || jobRunning"
          >
            {{
              loading || jobRunning
                ? xhsMode === 'safe_note_only'
                  ? '提取中…'
                  : '采集中…'
                : xhsMode === 'safe_note_only'
                  ? '提取正文'
                  : '弹窗采评'
            }}
          </button>
        </template>

        <template v-else-if="isEcomMode && ecomMode === 'safe_probe'">
          <button
            type="submit"
            class="stc-btn stc-btn--primary"
            :disabled="!url.trim() || loading || jobRunning"
          >
            {{ loading ? '探测中…' : '轻量探测' }}
          </button>
        </template>

        <template v-else>
          <CollectBudgetPopover
            v-model:sort-mode="sortMode"
            v-model:max-comments="maxComments"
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

          <button
            type="button"
            class="stc-btn"
            :disabled="!url.trim() || loading || jobRunning"
            title="后台全量抓取该内容全部评论"
            @click="void runCollect(true)"
          >
            {{ jobRunning ? '全量中…' : '全量' }}
          </button>

          <button type="submit" class="stc-btn stc-btn--primary" :disabled="!url.trim() || loading || jobRunning">
            {{
              loading || jobRunning
                ? '采集中…'
                : isEcomMode
                  ? '弹窗采评'
                  : sortMode === 'hot'
                    ? '采热评'
                    : '采评论'
            }}
          </button>
        </template>
      </form>
    </PlatformSafetyStrip>

    <div v-if="job" class="stc-job" :class="{ 'is-human': jobRunning && job.cursor.needsHuman }" role="status">
      <template v-if="jobRunning && job.cursor.needsHuman">
        <span class="stc-job__human">
          <strong>请在弹出的浏览器窗口完成操作：</strong>
          {{ job.cursor.humanReason || job.cursor.statusMessage || '完成登录或安全验证后将自动继续采集' }}
        </span>
      </template>
      <span v-else-if="jobRunning">
        {{ job.cursor.statusMessage || '后台采集中' }}：已采集 {{ job.total }} 条（进度 {{ job.progress }}%）
      </span>
      <span v-else-if="job.status === 'completed'">采集完成：共 {{ job.total }} 条</span>
      <span v-else-if="job.status === 'cancelled'">已停止采集，已采集的数据仍保存在本地</span>
      <span v-else-if="job.status === 'failed'">{{ job.error ?? '采集失败' }}</span>
      <button v-if="jobRunning" type="button" class="stc-btn stc-btn--sm" @click="void stopJob()">
        停止采集
      </button>
    </div>

    <div v-if="loading && !jobRunning" class="stc-status-bar" role="status">
      <span class="stc-dot" aria-hidden="true" />
      <span>正在采集并保存至本地记录，完成后自动进入详情页…</span>
    </div>

    <p v-if="error" class="stc-err">{{ error }}</p>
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
          <button type="button" class="stc-btn stc-btn--sm" @click="creatorCollapsed = !creatorCollapsed">
            {{ creatorCollapsed ? '展开清单' : '收起清单' }}
          </button>
          <button type="button" class="stc-btn stc-btn--sm" @click="creatorFeed = null">关闭</button>
        </div>
      </header>

      <ul v-if="creatorFeed.warnings.length > 0" class="stc-creator__warn">
        <li v-for="w in creatorFeed.warnings" :key="w">{{ formatCollectWarning(w) }}</li>
      </ul>

      <ul v-if="!creatorCollapsed" class="stc-creator__list">
        <li v-if="creatorFeed.items.length === 0" class="stc-creator__empty">未匹配到相关投稿视频</li>
        <li v-for="item in creatorFeed.items" :key="item.bvid" class="stc-creator__item">
          <div class="stc-creator__main">
            <a :href="item.url" target="_blank" rel="noreferrer" class="stc-creator__title">{{ item.title }}</a>
            <div class="stc-creator__meta">
              <span>播放 {{ formatCount(item.playCount) }}</span>
              <span>评论 {{ formatCount(item.commentCount) }}</span>
              <span v-if="item.duration">{{ item.duration }}</span>
              <span v-if="formatDate(item.publishedAt)">{{ formatDate(item.publishedAt) }}</span>
            </div>
          </div>
          <button type="button" class="stc-btn stc-btn--sm stc-btn--accent" :disabled="loading || jobRunning" @click="collectCreatorVideo(item.url)">
            采评论
          </button>
        </li>
      </ul>
    </section>

    <CollectHistoryList ref="historyRef" />
  </section>
</template>

<style scoped>
.stc { display: flex; flex-direction: column; gap: 12px; }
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
.stc-btn--primary { border-color: transparent; background: var(--os-primary); color: #fff; font-weight: 500; }
.stc-btn--primary:hover:not(:disabled) { background: var(--os-primary-hover); color: #fff; }
.stc-btn--sm { height: 26px; padding: 0 9px; border-radius: 6px; font-size: 11.5px; }
.stc-btn--accent { border-color: var(--os-primary); color: var(--os-primary); }
.stc-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.stc-job, .stc-status-bar {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  padding: 8px 12px; border: 1px solid var(--os-border-soft); border-radius: 9px;
  background: var(--os-bg-subtle); color: var(--os-text-2); font-size: 12.5px;
}
.stc-job { justify-content: space-between; }
.stc-job.is-human {
  border-color: var(--os-warn);
  background: var(--dsw-static-amber-100);
  color: var(--os-warn);
}
.stc-job__human { line-height: 1.5; }
.stc-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--os-primary); animation: stc-pulse 1.1s ease-in-out infinite; }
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
@keyframes stc-pulse { 0%, 100% { opacity: 0.35; } 50% { opacity: 1; } }
</style>
