<script setup lang="ts">
import { computed, inject, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { formatExactTime } from '@/api/intel'
import ContextMenu, { type ContextMenuItem } from '@/components/ContextMenu.vue'
import { useBookmarks } from '@/composables/useBookmarks'
import { useDelayedLoading } from '@/composables/useDelayedLoading'
import { useItemInspector } from '@/composables/useItemInspector'
import type {
  XBloggerDigestHistoryEntry,
  XBloggerDigestPreset,
  XBloggerPostView
} from '@/api/x-bloggers'
import { SHARED_X_AUTH_KEY } from '../composables/useSharedXAuth'
import { useXBloggers } from '../composables/useXBloggers'
import XBloggerFilterPopover from './XBloggerFilterPopover.vue'
import XBloggerManagerModal from './XBloggerManagerModal.vue'

const {
  readyAccounts,
  bloggers,
  enabledBloggerCount,
  groups,
  posts,
  filteredPosts,
  digest,
  digestHistory,
  mode,
  timeRange,
  digestPreset,
  selectedAccountId,
  groupFilter,
  handleFilter,
  keyword,
  includeRetweets,
  includeReplies,
  autoSummarize,
  loadingPosts,
  capturing,
  summarizing,
  syncingFollowing,
  stageLabel,
  batches,
  warnings,
  error,
  notice,
  followingUsers,
  followingAccountHandle,
  init,
  loadMeta,
  startCapture,
  abortCapture,
  runSummarize,
  addFromInput,
  addCandidates,
  importCurated,
  patchBlogger,
  removeBlogger,
  syncFollowing,
  selectDigestHistory,
  removeDigestHistory,
  exportPostsCsv
} = useXBloggers()

const sharedAuth = inject(SHARED_X_AUTH_KEY, null)
if (sharedAuth) {
  watch(
    () => sharedAuth.authVersion.value,
    () => {
      void loadMeta()
    }
  )
}

const { ensureLoaded: ensureBookmarksLoaded, isBookmarked, toggleBookmark } = useBookmarks()
const showPostsSkeleton = useDelayedLoading(loadingPosts, 180)
const { openInspect, isInspectingUrl } = useItemInspector()
const showManager = ref(false)
const showHistory = ref(false)
const histRoot = ref<HTMLElement | null>(null)
const digestCollapsed = ref(false)
const copiedDigest = ref(false)
const toast = ref('')
const historyMenu = ref<{ id: string; x: number; y: number } | null>(null)

const HISTORY_MENU_ITEMS: ContextMenuItem[] = [
  { id: 'copy_id', label: '复制记录 ID', icon: 'copy' },
  { id: 'delete', label: '删除记录', icon: 'trash', danger: true }
]

const POST_TYPE_LABELS: Record<XBloggerPostView['postType'], string> = {
  original: '原创',
  quote: '引用',
  retweet: '转推',
  reply: '回复'
}

const TIME_RANGE_LABELS: Record<string, string> = {
  '24h': '24小时内',
  '7d': '近 7 天',
  '30d': '近 30 天',
  '90d': '近 3 个月'
}

const DIGEST_PRESET_LABELS: Record<XBloggerDigestPreset, string> = {
  auto: '综合要点',
  deals: '羊毛福利',
  releases: '新模型工具',
  pitfalls: '风控预警'
}

const visibleBloggersInPosts = computed(() => {
  const seen = new Set<string>()
  const out: string[] = []
  for (const b of bloggers.value) {
    if (b.enabled) {
      seen.add(b.handle.toLowerCase())
      out.push(b.handle)
    }
  }
  for (const p of posts.value) {
    const key = p.bloggerHandle.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      out.push(p.bloggerHandle)
    }
  }
  return out
})

function resetFilters() {
  handleFilter.value = ''
  digestPreset.value = 'auto'
  includeRetweets.value = false
  includeReplies.value = false
  autoSummarize.value = true
}

function showToast(text: string) {
  toast.value = text
  window.setTimeout(() => {
    if (toast.value === text) toast.value = ''
  }, 1800)
}

function formatTime(value: string | null): string {
  return formatExactTime(value)
}

function formatMetrics(post: XBloggerPostView): string {
  const parts: string[] = []
  if (post.metrics.likes) parts.push(`${post.metrics.likes} 赞`)
  if (post.metrics.retweets) parts.push(`${post.metrics.retweets} 转`)
  if (post.metrics.views) parts.push(`${Math.round(post.metrics.views / 1000) || 1}K 浏览`)
  return parts.join(' · ')
}

async function copyDigestText() {
  if (!digest.value) return
  const lines = [digest.value.summary]
  for (const h of digest.value.highlights) {
    lines.push(`- ${h.topic}（${h.bloggers.join(' ')}）：${h.summary} ${h.urls[0] ?? ''}`)
  }
  await navigator.clipboard.writeText(lines.join('\n')).catch(() => undefined)
  copiedDigest.value = true
  window.setTimeout(() => {
    copiedDigest.value = false
  }, 1600)
}

function inspectPost(post: XBloggerPostView) {
  void openInspect({
    url: post.url,
    title: `@${post.bloggerHandle}: ${post.title}`,
    zhBrief: post.zhBrief,
    summary: post.summary,
    sourceName: `X @${post.bloggerHandle}`
  })
}

function toggleSavePost(post: XBloggerPostView) {
  void toggleBookmark({
    url: post.url,
    title: post.zhBrief || post.title,
    summary: post.summary,
    sourceName: `X @${post.bloggerHandle}`,
    sourceType: 'blogger'
  })
}

async function copyPostText(post: XBloggerPostView) {
  const headline = (post.zhBrief || post.title || post.summary).trim()
  const text = `@${post.bloggerHandle}：${headline}\n${post.url}`
  try {
    await navigator.clipboard.writeText(text)
    showToast('已复制推文要点与链接')
  } catch {
    showToast('复制失败')
  }
}

function openHistoryMenu(entry: XBloggerDigestHistoryEntry, ev: MouseEvent) {
  historyMenu.value = { id: entry.id, x: ev.clientX, y: ev.clientY }
}

async function onHistoryMenuSelect(actionId: string) {
  const cur = historyMenu.value
  historyMenu.value = null
  if (!cur) return
  if (actionId === 'copy_id') {
    await navigator.clipboard.writeText(cur.id).catch(() => undefined)
    showToast(`已复制汇总 ID：${cur.id.slice(0, 8)}…`)
    return
  }
  if (actionId === 'delete') {
    await removeDigestHistory(cur.id)
    showToast('已删除该汇总记录')
  }
}

function onDocPointerDown(ev: MouseEvent) {
  if (!showHistory.value || !histRoot.value) return
  const target = ev.target as HTMLElement | null
  if (target?.closest('.gn-ctx-menu')) return
  if (!histRoot.value.contains(target)) showHistory.value = false
}

function onDocKeyDown(ev: KeyboardEvent) {
  if (ev.key === 'Escape' && showHistory.value) showHistory.value = false
}

onMounted(() => {
  void ensureBookmarksLoaded()
  void init()
  window.addEventListener('pointerdown', onDocPointerDown)
  window.addEventListener('keydown', onDocKeyDown)
})

onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', onDocPointerDown)
  window.removeEventListener('keydown', onDocKeyDown)
})
</script>

<template>
  <section class="xb">
    <header class="xb-bar">
      <div class="xb-bar__left">
        <div class="xb-seg" role="tablist">
          <button
            type="button"
            :class="{ 'is-active': mode === 'tracked' }"
            @click="mode = 'tracked'"
          >
            重点博主 ({{ enabledBloggerCount }})
          </button>
          <button
            type="button"
            :class="{ 'is-active': mode === 'following' }"
            @click="mode = 'following'"
          >
            我的关注流
          </button>
        </div>

        <select
          v-if="mode === 'following'"
          v-model="selectedAccountId"
          class="xb-select"
          title="选择要拉取关注流的 X 登录账号"
        >
          <option v-if="readyAccounts.length === 0" value="">请先登录 X 账号</option>
          <option v-for="acc in readyAccounts" :key="acc.id" :value="acc.id">
            {{ acc.handle ? `@${acc.handle}` : acc.label }}（{{ acc.role === 'main' ? '主号' : '采集号' }}）
          </option>
        </select>

        <select v-model="timeRange" class="xb-select" title="抓取推文时间范围">
          <option value="24h">24小时内</option>
          <option value="7d">近 7 天</option>
          <option value="30d">近 30 天</option>
          <option value="90d">近 3 个月</option>
        </select>
      </div>

      <div class="xb-bar__right">
        <button type="button" class="xb-btn" @click="showManager = true">
          博主名单 ({{ bloggers.length }})
        </button>

        <div ref="histRoot" class="xb-hist">
          <button
            type="button"
            class="xb-btn"
            :disabled="digestHistory.length === 0"
            @click="showHistory = !showHistory"
          >
            历史 ({{ digestHistory.length }})
          </button>
          <div v-if="showHistory && digestHistory.length > 0" class="xb-hist__panel">
            <button
              v-for="entry in digestHistory"
              :key="entry.id"
              type="button"
              class="xb-hist__item"
              @click="selectDigestHistory(entry.id); showHistory = false"
              @contextmenu.prevent="openHistoryMenu(entry, $event)"
            >
              <strong>{{ entry.mode === 'tracked' ? '重点博主' : '我的关注流' }} · {{ TIME_RANGE_LABELS[entry.timeRange] ?? entry.timeRange }} · {{ entry.postCount }}条</strong>
              <span>{{ entry.summary.slice(0, 48) }}</span>
            </button>
          </div>
        </div>

        <button
          v-if="!capturing"
          type="button"
          class="xb-btn xb-btn--primary"
          :disabled="mode === 'following' ? readyAccounts.length === 0 : enabledBloggerCount === 0"
          :title="mode === 'tracked' ? '默认免登录抓取重点博主推文，不耗本地 X 号' : '用选中账号抓取个人关注流'"
          @click="startCapture()"
        >
          开始抓取
        </button>
        <button v-else type="button" class="xb-btn xb-btn--stop" @click="abortCapture">
          停止抓取
        </button>
      </div>
    </header>

    <div class="xb-filters">
      <div class="xb-pills">
        <template v-if="mode === 'tracked'">
          <button
            type="button"
            class="xb-pill"
            :class="{ 'is-active': groupFilter === 'all' }"
            @click="groupFilter = 'all'"
          >
            全部分组
          </button>
          <button
            v-for="g in groups"
            :key="g"
            type="button"
            class="xb-pill"
            :class="{ 'is-active': groupFilter === g }"
            @click="groupFilter = g"
          >
            {{ g }}
          </button>
        </template>
      </div>

      <div class="xb-filters__right">
        <input v-model="keyword" class="xb-input" type="search" placeholder="筛选推文（空格多词）" />

        <XBloggerFilterPopover
          :handle-filter="handleFilter"
          :visible-bloggers="visibleBloggersInPosts"
          :digest-preset="digestPreset"
          :include-retweets="includeRetweets"
          :include-replies="includeReplies"
          :auto-summarize="autoSummarize"
          :post-count="filteredPosts.length"
          @update:handle-filter="handleFilter = $event"
          @update:digest-preset="digestPreset = $event"
          @update:include-retweets="includeRetweets = $event"
          @update:include-replies="includeReplies = $event"
          @update:auto-summarize="autoSummarize = $event"
          @export-csv="exportPostsCsv"
          @reset="resetFilters"
        />

        <button
          type="button"
          class="xb-btn"
          :disabled="summarizing || filteredPosts.length === 0"
          @click="runSummarize"
        >
          {{ summarizing ? '汇总中…' : 'AI 汇总' }}
        </button>
      </div>
    </div>

    <div v-if="capturing || batches.length > 0" class="xb-progress">
      <div class="xb-progress__head">
        <span v-if="capturing" class="xb-dot-live" />
        <strong>{{ stageLabel || '正在抓取…' }}</strong>
      </div>
      <div v-if="batches.length > 0" class="xb-batches">
        <span
          v-for="b in batches"
          :key="b.batchId"
          class="xb-batch"
          :class="`is-${b.status}`"
          :title="b.error || b.label"
        >
          {{
            b.accountHandle
              ? /^[A-Za-z0-9_]+$/.test(b.accountHandle)
                ? `@${b.accountHandle}`
                : b.accountHandle
              : '调度'
          }} · {{ b.label }}
          <template v-if="b.status === 'running'">…</template>
          <template v-else-if="b.status === 'ok' || b.status === 'fallback'">({{ b.count }})</template>
          <template v-else>失败</template>
        </span>
      </div>
    </div>

    <p v-if="notice && !capturing" class="xb-notice">{{ notice }}</p>
    <ul v-if="warnings.length > 0" class="xb-warnings">
      <li v-for="w in warnings" :key="w">{{ w }}</li>
    </ul>
    <p v-if="error" class="xb-error">{{ error }}</p>

    <div v-if="summarizing" class="xb-digest">
      <div class="xb-sk-card" />
    </div>
    <article v-else-if="digest" class="xb-digest">
      <header class="xb-digest__head">
        <div class="xb-digest__title">
          <strong>AI 要点汇总</strong>
          <span v-if="digestPreset !== 'auto'" class="xb-tag">{{ DIGEST_PRESET_LABELS[digestPreset] }}</span>
          <span class="xb-tag">{{ TIME_RANGE_LABELS[digest.timeRange] ?? digest.timeRange }}</span>
          <span class="xb-tag">{{ digest.bloggerCount }} 博主 · {{ digest.postCount }} 条</span>
        </div>
        <div class="xb-bar__right">
          <button type="button" class="xb-btn" @click="copyDigestText">
            {{ copiedDigest ? '已复制' : '复制要点' }}
          </button>
          <button type="button" class="xb-btn" @click="digestCollapsed = !digestCollapsed">
            {{ digestCollapsed ? '展开' : '收起' }}
          </button>
        </div>
      </header>
      <template v-if="!digestCollapsed">
        <p class="xb-digest__summary">{{ digest.summary }}</p>
        <ul v-if="digest.highlights.length > 0" class="xb-highlights">
          <li v-for="(h, i) in digest.highlights" :key="i" class="xb-hl">
            <div class="xb-hl__top">
              <span v-if="h.tag" class="xb-hl__tag">{{ h.tag }}</span>
              <strong>{{ h.topic }}</strong>
              <span class="xb-hl__bloggers">{{ h.bloggers.join(' ') }}</span>
            </div>
            <p class="xb-hl__body">{{ h.summary }}</p>
            <div class="xb-hl__links">
              <a v-for="(u, j) in h.urls" :key="u" :href="u" target="_blank" rel="noreferrer">
                原帖 {{ j + 1 }} ↗
              </a>
            </div>
          </li>
        </ul>
      </template>
    </article>

    <ul v-if="(showPostsSkeleton || capturing) && filteredPosts.length === 0" class="xb-skeletons" aria-busy="true">
      <li v-for="n in 5" :key="n" class="xb-sk-card" />
    </ul>

    <p v-else-if="!loadingPosts && filteredPosts.length === 0" class="xb-empty">
      暂无匹配的博主推文，点击上方「开始抓取」或打开「博主名单」添加关注博主。
    </p>

    <ul v-else class="xb-list">
      <li v-for="post in filteredPosts" :key="post.id" class="xb-row">
        <div class="xb-row__main">
          <div class="xb-row__top">
            <button
              type="button"
              class="xb-author-btn"
              title="点击仅查看该博主推文"
              @click="handleFilter = handleFilter === post.bloggerHandle ? '' : post.bloggerHandle"
            >
              @{{ post.bloggerHandle }}
            </button>
            <span class="xb-type">{{ POST_TYPE_LABELS[post.postType] }}</span>
            <a :href="post.url" target="_blank" rel="noreferrer" class="xb-row__headline">
              {{ post.zhBrief || post.title }}
            </a>
          </div>

          <p v-if="post.zhBrief || post.summary !== post.title" class="xb-row__orig">
            {{ post.summary }}
          </p>
          <p v-if="post.quotedText" class="xb-row__quote">引用：{{ post.quotedText }}</p>

          <div class="xb-row__meta">
            <span v-if="post.bloggerName">{{ post.bloggerName }}</span>
            <span v-if="formatTime(post.publishedAt)">{{ formatTime(post.publishedAt) }}</span>
            <span v-if="formatMetrics(post)">{{ formatMetrics(post) }}</span>
          </div>
        </div>

        <div class="xb-row__actions">
          <button
            type="button"
            class="xb-verify"
            :class="{ 'is-saved': isBookmarked(post.url) }"
            :title="isBookmarked(post.url) ? '取消收藏' : '加入收藏夹'"
            @click="toggleSavePost(post)"
          >
            {{ isBookmarked(post.url) ? '已收藏' : '收藏' }}
          </button>
          <button type="button" class="xb-verify" title="复制推文要点与原文链接" @click="copyPostText(post)">
            复制
          </button>
          <button
            type="button"
            class="xb-verify"
            :class="{ 'is-active': isInspectingUrl(post.url) }"
            title="就地直读原文并排查社区避坑与实操步骤"
            @click="inspectPost(post)"
          >
            鉴定
          </button>
        </div>
      </li>
    </ul>

    <XBloggerManagerModal
      :open="showManager"
      :bloggers="bloggers"
      :groups="groups"
      :accounts="readyAccounts"
      :following-users="followingUsers"
      :following-account-handle="followingAccountHandle"
      :syncing-following="syncingFollowing"
      @close="showManager = false"
      @add-raw="addFromInput($event.rawText, $event.groupName)"
      @add-candidates="addCandidates($event.items, $event.groupName, $event.accountId)"
      @import-curated="importCurated($event)"
      @patch-blogger="patchBlogger($event.id, $event.patch)"
      @remove-blogger="removeBlogger($event)"
      @sync-following="syncFollowing($event)"
      @capture-single="showManager = false; startCapture([$event])"
    />

    <ContextMenu
      :open="Boolean(historyMenu)"
      :x="historyMenu?.x ?? 0"
      :y="historyMenu?.y ?? 0"
      :items="HISTORY_MENU_ITEMS"
      @select="onHistoryMenuSelect"
      @close="historyMenu = null"
    />

    <Teleport to="body">
      <p v-if="toast" class="xb-toast" role="status">{{ toast }}</p>
    </Teleport>
  </section>
</template>

<style scoped src="./x-blogger.css"></style>
