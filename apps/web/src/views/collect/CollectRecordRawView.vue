<script setup lang="ts">
import { computed, inject, onBeforeUnmount, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import {
  listStoredComments,
  queryRecordComments,
  type ExportFilter,
  type StoredCommentRow
} from '@/api/resources'
import {
  COLLECT_RECORD_CTX_KEY,
  copyPlainText,
  formatAuthorMetaBadges,
  formatCollectWarning,
  formatCompactCount,
  formatShortTime
} from './composables/collect-record-context'
import ImageLightboxModal from '@/components/ImageLightboxModal.vue'
import CommentImageGrid from './components/CommentImageGrid.vue'
import ExportCommentsPopover from './components/ExportCommentsPopover.vue'

type LevelMode = 'all' | 'parent' | 'reply'
type SortMode = 'likes' | 'replies' | 'time'
type ViewMode = 'tree' | 'table'

const VIEW_STORAGE_KEY = 'goodnews:collect:raw-view:v1'
const PAGE_SIZE = 50
const LOCAL_THRESHOLD = 500

const ctx = inject(COLLECT_RECORD_CTX_KEY)!
const router = useRouter()

function loadSavedView(): ViewMode {
  try {
    return localStorage.getItem(VIEW_STORAGE_KEY) === 'table' ? 'table' : 'tree'
  } catch {
    return 'tree'
  }
}

const level = ref<LevelMode>('all')
const sort = ref<SortMode>('likes')
const search = ref('')
const onlyWithImages = ref(false)
const viewMode = ref<ViewMode>(loadSavedView())
const page = ref(1)
const summaryExpanded = ref(false)
const loading = ref(false)
const error = ref<string | null>(null)
const copiedUid = ref<string | null>(null)
const expandedReplyThreads = ref<Record<string, boolean>>({})
const lightboxImages = ref<string[]>([])
const lightboxIndex = ref(0)

const localAllRows = ref<StoredCommentRow[] | null>(null)
const remoteRows = ref<StoredCommentRow[]>([])
const remoteFilteredTotal = ref(0)
let searchTimer: ReturnType<typeof setTimeout> | null = null
let uidTimer: ReturnType<typeof setTimeout> | null = null
let fetchSeq = 0

const record = computed(() => ctx.detail.value?.record ?? null)
const isLocalMode = computed(() => (record.value?.commentCount ?? 0) <= LOCAL_THRESHOLD)
const isEcom = computed(() => record.value?.platform === 'taobao' || record.value?.platform === 'jd')
const replyTerm = computed(() => (isEcom.value ? '追评/回复' : '楼中楼'))

const rawSummary = computed(() => {
  const raw = record.value?.raw
  if (!raw) return null
  const desc = typeof raw.desc === 'string' ? raw.desc.trim() : ''
  const tags = Array.isArray(raw.tags)
    ? raw.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
    : []
  const metricsObj = raw.metrics ?? raw.stats
  const metrics =
    metricsObj && typeof metricsObj === 'object'
      ? Object.entries(metricsObj)
          .filter(([, v]) => typeof v === 'number' && Number.isFinite(v))
          .slice(0, 6)
          .map(([k, v]) => ({ key: k, value: formatCompactCount(v as number) }))
      : []
  if (!desc && tags.length === 0 && metrics.length === 0) return null
  return { desc, tags, metrics }
})

watch(viewMode, (val) => {
  try {
    localStorage.setItem(VIEW_STORAGE_KEY, val)
  } catch {
    // 忽略无痕模式限制
  }
})

async function fetchComments() {
  const rec = record.value
  if (!rec) return
  const reqId = ++fetchSeq
  if (rec.commentCount === 0) {
    loading.value = false
    error.value = null
    localAllRows.value = []
    remoteRows.value = []
    remoteFilteredTotal.value = 0
    return
  }

  loading.value = true
  error.value = null
  try {
    if (isLocalMode.value) {
      const res = await listStoredComments(rec.id, LOCAL_THRESHOLD)
      if (reqId !== fetchSeq) return
      localAllRows.value = res.comments
    } else {
      localAllRows.value = null
      const res = await queryRecordComments(rec.id, {
        level: level.value,
        sort: sort.value,
        ...(search.value.trim() ? { q: search.value.trim() } : {}),
        limit: PAGE_SIZE,
        offset: (page.value - 1) * PAGE_SIZE
      })
      if (reqId !== fetchSeq) return
      remoteRows.value = res.comments
      remoteFilteredTotal.value = res.filteredTotal
    }
  } catch (cause) {
    if (reqId === fetchSeq) {
      error.value = cause instanceof Error ? cause.message : '加载评论数据失败'
    }
  } finally {
    if (reqId === fetchSeq) loading.value = false
  }
}

watch(
  [() => record.value?.id, () => record.value?.collectedAt],
  ([nextId, nextCollectedAt], [prevId, prevCollectedAt]) => {
    if (nextId !== prevId) {
      fetchSeq += 1
      loading.value = false
      error.value = null
      page.value = 1
      search.value = ''
      level.value = 'all'
      onlyWithImages.value = false
      expandedReplyThreads.value = {}
      localAllRows.value = null
      if (nextId) void fetchComments()
      return
    }
    if (nextId && nextCollectedAt !== prevCollectedAt) {
      void fetchComments()
    }
  },
  { immediate: true }
)

watch([level, sort], () => {
  page.value = 1
  if (!isLocalMode.value) void fetchComments()
})

watch(onlyWithImages, () => {
  page.value = 1
})

watch(search, () => {
  page.value = 1
  if (isLocalMode.value) return
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    void fetchComments()
  }, 240)
})

watch(page, () => {
  if (!isLocalMode.value) void fetchComments()
})

function sortRows(rows: StoredCommentRow[]): StoredCommentRow[] {
  const arr = [...rows]
  if (sort.value === 'replies') return arr.sort((a, b) => b.replyCount - a.replyCount || b.likeCount - a.likeCount)
  if (sort.value === 'time') return arr.sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? '') || b.likeCount - a.likeCount)
  return arr.sort((a, b) => b.likeCount - a.likeCount || b.replyCount - a.replyCount)
}

function matchesQuery(row: StoredCommentRow, q: string): boolean {
  if (!q) return true
  const hay = `${row.text} ${row.authorName ?? ''} ${row.authorUid ?? ''} ${row.ipLocation ?? ''}`.toLowerCase()
  return hay.includes(q)
}

const imageCommentCount = computed(() =>
  (localAllRows.value ?? []).filter((row) => (row.images?.length ?? 0) > 0).length
)

const localFilteredRows = computed(() => {
  if (!localAllRows.value) return []
  const q = search.value.trim().toLowerCase()
  const filtered = localAllRows.value.filter((row) => {
    if (level.value === 'parent' && row.parentPlatformCommentId !== null) return false
    if (level.value === 'reply' && row.parentPlatformCommentId === null) return false
    if (onlyWithImages.value && !(row.images && row.images.length > 0)) return false
    return matchesQuery(row, q)
  })
  return sortRows(filtered)
})

const filteredTotal = computed(() =>
  isLocalMode.value ? localFilteredRows.value.length : remoteFilteredTotal.value
)

const totalPages = computed(() => Math.max(1, Math.ceil(filteredTotal.value / PAGE_SIZE)))

watch(totalPages, (max) => {
  if (page.value > max) page.value = max
  if (page.value < 1) page.value = 1
})

watch(viewMode, () => {
  if (page.value > totalPages.value) page.value = totalPages.value
})

type TreeGroup = { root: StoredCommentRow; replies: StoredCommentRow[]; orphanHint?: string }

function clipShortText(text: string, max = 24): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean
}

const treeGroups = computed<TreeGroup[]>(() => {
  const source = isLocalMode.value ? localFilteredRows.value : remoteRows.value
  const q = search.value.trim().toLowerCase()

  if (isLocalMode.value && level.value === 'all' && !q) {
    const allByParent = new Map<string, StoredCommentRow[]>()
    const roots = sortRows(source.filter((r) => !r.parentPlatformCommentId))
    for (const r of source) {
      if (!r.parentPlatformCommentId) continue
      const list = allByParent.get(r.parentPlatformCommentId) ?? []
      list.push(r)
      allByParent.set(r.parentPlatformCommentId, list)
    }
    const groups: TreeGroup[] = roots.map((root) => ({
      root,
      replies: sortRows(allByParent.get(root.platformCommentId) ?? [])
    }))
    const rootIdSet = new Set(roots.map((r) => r.platformCommentId))
    for (const row of source) {
      if (row.parentPlatformCommentId && !rootIdSet.has(row.parentPlatformCommentId)) {
        groups.push({ root: row, replies: [], orphanHint: `↳ ${replyTerm.value}` })
      }
    }
    return groups.slice((page.value - 1) * PAGE_SIZE, page.value * PAGE_SIZE)
  }

  const pageSlice = isLocalMode.value
    ? source.slice((page.value - 1) * PAGE_SIZE, page.value * PAGE_SIZE)
    : source
  const sliceRoots = pageSlice.filter((r) => !r.parentPlatformCommentId)
  const sliceRootIds = new Set(sliceRoots.map((r) => r.platformCommentId))
  const byParent = new Map<string, StoredCommentRow[]>()
  for (const r of pageSlice) {
    if (r.parentPlatformCommentId && sliceRootIds.has(r.parentPlatformCommentId)) {
      const list = byParent.get(r.parentPlatformCommentId) ?? []
      list.push(r)
      byParent.set(r.parentPlatformCommentId, list)
    }
  }
  const localTextById = new Map(
    (localAllRows.value ?? []).map((r) => [r.platformCommentId, clipShortText(r.text)])
  )
  const groups: TreeGroup[] = []
  for (const row of pageSlice) {
    if (!row.parentPlatformCommentId) {
      groups.push({ root: row, replies: sortRows(byParent.get(row.platformCommentId) ?? []) })
    } else if (!sliceRootIds.has(row.parentPlatformCommentId)) {
      const parentPreview = localTextById.get(row.parentPlatformCommentId)
      const orphanHint = parentPreview
        ? `回应「${parentPreview}」`
        : `${replyTerm.value} #${row.parentPlatformCommentId.slice(-6)}`
      groups.push({ root: row, replies: [], orphanHint })
    }
  }
  return groups
})

const tablePageRows = computed(() => {
  if (!isLocalMode.value) return remoteRows.value
  return localFilteredRows.value.slice((page.value - 1) * PAGE_SIZE, page.value * PAGE_SIZE)
})

const hasLegacyMissingAuthors = computed(() => {
  if (!record.value || record.value.commentCount === 0 || loading.value) return false
  const sample = isLocalMode.value ? (localAllRows.value ?? []) : remoteRows.value
  return sample.length > 0 && sample.every((r) => !r.authorName && !r.authorUid)
})

const activeExportFilter = computed<ExportFilter>(() => ({
  level: level.value,
  sort: sort.value,
  ...(search.value.trim() ? { q: search.value.trim() } : {})
}))

async function copyUid(uid: string) {
  const ok = await copyPlainText(uid)
  if (!ok) {
    window.prompt('复制用户 UID', uid)
    return
  }
  copiedUid.value = uid
  if (uidTimer) clearTimeout(uidTimer)
  uidTimer = setTimeout(() => {
    if (copiedUid.value === uid) copiedUid.value = null
  }, 1500)
}

function openImagePreview(images: string[], index: number) {
  lightboxImages.value = images
  lightboxIndex.value = index
}

function closeImagePreview() {
  lightboxImages.value = []
  lightboxIndex.value = 0
}

function visibleReplies(group: TreeGroup): StoredCommentRow[] {
  if (expandedReplyThreads.value[group.root.platformCommentId]) return group.replies
  return group.replies.slice(0, 3)
}

onBeforeUnmount(() => {
  if (searchTimer) clearTimeout(searchTimer)
  if (uidTimer) clearTimeout(uidTimer)
})
</script>

<template>
  <div v-if="record" class="crr">
    <section
      v-if="rawSummary || record.warnings.length > 0"
      class="crr__info"
    >
      <button type="button" class="crr__info-toggle" @click="summaryExpanded = !summaryExpanded">
        <span>
          内容附注
          <template v-if="record.warnings.length > 0"> · {{ record.warnings.length }} 条采集提示</template>
          <template v-if="rawSummary?.tags.length"> · {{ rawSummary.tags.length }} 个标签</template>
        </span>
        <span>{{ summaryExpanded ? '收起 ▴' : '展开 ▾' }}</span>
      </button>

      <div v-if="summaryExpanded || record.commentCount === 0" class="crr__info-body">
        <div v-if="rawSummary?.metrics.length" class="crr__metrics">
          <span v-for="m in rawSummary.metrics" :key="m.key">{{ m.key }} <strong>{{ m.value }}</strong></span>
        </div>
        <p v-if="rawSummary?.desc" class="crr__desc">{{ rawSummary.desc }}</p>
        <div v-if="rawSummary?.tags.length" class="crr__tags">
          <span v-for="tag in rawSummary.tags" :key="tag" class="crr__tag">#{{ tag }}</span>
        </div>
        <ul v-if="record.warnings.length > 0" class="crr__warns">
          <li v-for="w in record.warnings" :key="w">{{ formatCollectWarning(w) }}</li>
        </ul>
      </div>
    </section>

    <div v-if="record.commentCount === 0" class="crr__empty-box">
      <p>本次采集未抓取到评论数据（已保存内容正文与公开元信息）。</p>
      <div class="crr__empty-meta">
        <span>作者：{{ record.author || '未知' }}<template v-if="record.authorUid"> · UID {{ record.authorUid }}</template></span>
        <span>采集时间：{{ formatShortTime(record.collectedAt) }}</span>
      </div>
      <div class="crr__empty-ops">
        <button
          v-if="record.url"
          type="button"
          class="crr__go-btn"
          :disabled="ctx.recollecting.value"
          @click="void ctx.recollect()"
        >
          {{ ctx.recollecting.value ? '采集中…' : '重新采集' }}
        </button>
        <button type="button" class="crr__go-btn" @click="void router.push('/collect?tab=reviews')">
          去「评价文本导入」分析 →
        </button>
      </div>
    </div>

    <template v-else>
      <div class="crr__bar">
        <div class="crr__levels" role="tablist" aria-label="评论层级筛选">
          <button type="button" class="crr__pill" :class="{ 'is-active': level === 'all' }" @click="level = 'all'">
            全部 ({{ record.commentCount }})
          </button>
          <button type="button" class="crr__pill" :class="{ 'is-active': level === 'parent' }" @click="level = 'parent'">
            仅父评 ({{ record.parentCount }})
          </button>
          <button type="button" class="crr__pill" :class="{ 'is-active': level === 'reply' }" @click="level = 'reply'">
            仅{{ replyTerm }} ({{ record.replyCount }})
          </button>
          <button v-if="isLocalMode && imageCommentCount > 0" type="button" class="crr__pill" :class="{ 'is-active': onlyWithImages }" @click="onlyWithImages = !onlyWithImages">
            有图 ({{ imageCommentCount }})
          </button>
        </div>

        <div class="crr__right">
          <input
            v-model="search"
            class="crr__search"
            placeholder="搜正文 / 昵称 / UID / IP…"
            aria-label="搜索原始评论"
          />
          <select v-model="sort" class="crr__select" aria-label="排序方式">
            <option value="likes">按点赞</option>
            <option value="replies">按回复</option>
            <option value="time">按时间</option>
          </select>
          <div class="crr__view-seg" role="group" aria-label="视图切换">
            <button type="button" :class="{ 'is-active': viewMode === 'tree' }" @click="viewMode = 'tree'">树状</button>
            <button type="button" :class="{ 'is-active': viewMode === 'table' }" @click="viewMode = 'table'">表格</button>
          </div>
          <ExportCommentsPopover
            :record-id="record.id"
            :total-count="record.commentCount"
            :filtered-count="filteredTotal"
            :active-filter="activeExportFilter"
          />
        </div>
      </div>

      <div v-if="error" class="crr__err-row">
        <span>{{ error }}</span>
        <button type="button" class="crr__retry-btn" @click="void fetchComments()">重试</button>
      </div>
      <div v-if="hasLegacyMissingAuthors" class="crr__legacy-bar">
        <span>旧版历史记录尚未保存评论者昵称/UID</span>
        <button
          type="button"
          class="crr__legacy-btn"
          :disabled="ctx.recollecting.value"
          @click="void ctx.recollect()"
        >
          {{ ctx.recollecting.value ? (ctx.recollectProgress.value || '采集中…') : '重新采集补全' }}
        </button>
      </div>
      <div v-if="loading && !localAllRows" class="crr__loading">正在加载评论列表…</div>

      <div v-else-if="viewMode === 'tree'" class="crr__tree">
        <p v-if="treeGroups.length === 0" class="crr__none">当前筛选条件下暂无评论</p>
        <article v-for="group in treeGroups" :key="group.root.id" class="crr__card">
          <header class="crr__user-line">
            <a v-if="group.root.authorUrl" :href="group.root.authorUrl" target="_blank" rel="noreferrer" class="crr__author-link">{{ group.root.authorName || '未记录' }}</a>
            <strong v-else class="crr__author" :class="{ 'is-missing': !group.root.authorName }" :title="group.root.authorName ? undefined : '旧记录未保存评论者信息，点重新采集即可补全'">{{ group.root.authorName || '未记录' }}</strong>
            <button v-if="group.root.authorUid" type="button" class="crr__uid-btn" title="点击复制用户 UID" @click="void copyUid(group.root.authorUid)">
              {{ copiedUid === group.root.authorUid ? '已复制' : `UID:${group.root.authorUid}` }}
            </button>
            <span v-if="group.root.ipLocation" class="crr__chip">{{ group.root.ipLocation }}</span>
            <span v-for="b in formatAuthorMetaBadges(group.root.authorMeta)" :key="b" class="crr__chip is-meta">{{ b }}</span>
            <span v-if="group.orphanHint" class="crr__chip is-reply">{{ group.orphanHint }}</span>
            <span class="crr__nums">{{ group.root.likeCount }} 赞 · {{ group.root.replyCount }} 评 · {{ formatShortTime(group.root.publishedAt) }}</span>
          </header>
          <p class="crr__text">{{ group.root.text }}</p>
          <CommentImageGrid v-if="group.root.images?.length" :images="group.root.images" @preview="openImagePreview" />

          <div v-if="group.replies.length > 0" class="crr__replies">
            <div v-for="rep in visibleReplies(group)" :key="rep.id" class="crr__reply">
              <div class="crr__user-line">
                <span class="crr__reply-arrow">↳</span>
                <a v-if="rep.authorUrl" :href="rep.authorUrl" target="_blank" rel="noreferrer" class="crr__author-link">{{ rep.authorName || '未记录' }}</a>
                <strong v-else class="crr__author" :class="{ 'is-missing': !rep.authorName }" :title="rep.authorName ? undefined : '旧记录未保存评论者信息，点重新采集即可补全'">{{ rep.authorName || '未记录' }}</strong>
                <button v-if="rep.authorUid" type="button" class="crr__uid-btn" title="点击复制用户 UID" @click="void copyUid(rep.authorUid)">
                  {{ copiedUid === rep.authorUid ? '已复制' : `UID:${rep.authorUid}` }}
                </button>
                <span v-if="rep.ipLocation" class="crr__chip">{{ rep.ipLocation }}</span>
                <span v-for="b in formatAuthorMetaBadges(rep.authorMeta)" :key="b" class="crr__chip is-meta">{{ b }}</span>
                <span class="crr__nums">{{ rep.likeCount }} 赞 · {{ formatShortTime(rep.publishedAt) }}</span>
              </div>
              <p class="crr__reply-text">{{ rep.text }}</p>
              <CommentImageGrid v-if="rep.images?.length" :images="rep.images" @preview="openImagePreview" />
            </div>
            <button v-if="group.replies.length > 3" type="button" class="crr__more-btn" @click="expandedReplyThreads[group.root.platformCommentId] = !expandedReplyThreads[group.root.platformCommentId]">
              {{ expandedReplyThreads[group.root.platformCommentId] ? '收起多余楼中楼' : `展开其余 ${group.replies.length - 3} 条楼中楼` }}
            </button>
          </div>
        </article>
      </div>

      <div v-else class="crr__table-wrap">
        <table class="crr__table">
          <thead>
            <tr>
              <th>层级</th>
              <th>评论者</th>
              <th>UID</th>
              <th>IP</th>
              <th>标签/规格</th>
              <th>赞</th>
              <th>评</th>
              <th>评论内容</th>
              <th>时间</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="tablePageRows.length === 0">
              <td colspan="9" class="crr__none">当前筛选条件下暂无评论</td>
            </tr>
            <tr v-for="row in tablePageRows" :key="row.id">
              <td class="is-nowrap">{{ row.parentPlatformCommentId ? replyTerm : '父评' }}</td>
              <td class="is-nowrap">
                <a v-if="row.authorUrl" :href="row.authorUrl" target="_blank" rel="noreferrer" class="crr__author-link">{{ row.authorName || '未记录' }}</a>
                <span
                  v-else
                  class="crr__author-cell"
                  :class="{ 'is-missing': !row.authorName }"
                  :title="row.authorName ? undefined : '旧记录未保存评论者信息，点重新采集即可补全'"
                >{{ row.authorName || '未记录' }}</span>
              </td>
              <td class="is-nowrap">
                <button v-if="row.authorUid" type="button" class="crr__uid-btn" @click="void copyUid(row.authorUid)">
                  {{ copiedUid === row.authorUid ? '已复制' : row.authorUid }}
                </button>
                <span v-else>—</span>
              </td>
              <td class="is-nowrap">{{ row.ipLocation || '—' }}</td>
              <td class="is-nowrap">{{ formatAuthorMetaBadges(row.authorMeta).join(' / ') || '—' }}</td>
              <td class="is-nowrap">{{ row.likeCount }}</td>
              <td class="is-nowrap">{{ row.replyCount }}</td>
              <td class="crr__td-text">
                <div>{{ row.text }}</div>
                <CommentImageGrid v-if="row.images?.length" :images="row.images" compact @preview="openImagePreview" />
              </td>
              <td class="is-nowrap">{{ formatShortTime(row.publishedAt) }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <footer v-if="totalPages > 1" class="crr__pager">
        <button type="button" :disabled="page <= 1" @click="page -= 1">上一页</button>
        <span>第 {{ page }} / {{ totalPages }} 页（共 {{ filteredTotal }} 条）</span>
        <button type="button" :disabled="page >= totalPages" @click="page += 1">下一页</button>
      </footer>
    </template>

    <ImageLightboxModal v-model="lightboxIndex" :images="lightboxImages" @close="closeImagePreview" />
  </div>
</template>

<style scoped>
.crr { display: flex; flex-direction: column; gap: 10px; }
.crr__info { border: 1px solid var(--os-border-soft); border-radius: 9px; background: var(--gn-card); overflow: hidden; }
.crr__info-toggle {
  width: 100%; display: flex; align-items: center; justify-content: space-between;
  padding: 8px 12px; border: none; background: var(--os-bg-subtle);
  color: var(--os-text-2); font-size: 12px; cursor: pointer;
}
.crr__info-body { padding: 10px 12px; display: flex; flex-direction: column; gap: 6px; }
.crr__metrics { display: flex; flex-wrap: wrap; gap: 8px 14px; font-size: 12px; color: var(--os-text-3); }
.crr__metrics strong { color: var(--os-text); }
.crr__desc { margin: 0; font-size: 12.5px; color: var(--os-text-2); line-height: 1.5; white-space: pre-wrap; max-height: 120px; overflow-y: auto; }
.crr__tags { display: flex; flex-wrap: wrap; gap: 5px; }
.crr__tag { padding: 1px 7px; border-radius: 999px; background: var(--os-bg-subtle); color: var(--os-text-3); font-size: 11px; }
.crr__warns { margin: 0; padding-left: 16px; color: var(--os-warn); font-size: 12px; line-height: 1.45; }
.crr__empty-box {
  padding: 20px; border: 1px dashed var(--os-border); border-radius: 10px;
  background: var(--gn-card); text-align: center; font-size: 12.5px; color: var(--os-text-2);
}
.crr__empty-box p { margin: 0 0 6px; }
.crr__empty-meta { display: flex; justify-content: center; flex-wrap: wrap; gap: 6px 14px; font-size: 11.5px; color: var(--os-text-3); }
.crr__empty-ops { margin-top: 10px; display: flex; justify-content: center; gap: 8px; flex-wrap: wrap; }
.crr__go-btn {
  height: 28px; padding: 0 12px; border: 1px solid var(--os-primary);
  border-radius: 7px; background: var(--gn-card); color: var(--os-primary); font-size: 12px; cursor: pointer;
}
.crr__go-btn:disabled { opacity: 0.55; cursor: not-allowed; }
.crr__bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
.crr__levels { display: flex; flex-wrap: wrap; gap: 5px; }
.crr__pill {
  height: 28px; padding: 0 10px; border: 1px solid var(--os-border-soft); border-radius: 999px;
  background: var(--gn-card); color: var(--os-text-3); font-size: 12px; cursor: pointer; white-space: nowrap;
}
.crr__pill.is-active { border-color: transparent; background: var(--os-text); color: var(--gn-card); font-weight: 500; }
.crr__right { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-left: auto; }
.crr__search {
  width: 190px; height: 30px; padding: 0 10px; border: 1px solid var(--os-border);
  border-radius: 7px; background: var(--gn-card); color: var(--os-text); font-size: 12px; outline: none;
}
.crr__search:focus { border-color: var(--os-primary); }
.crr__select {
  height: 30px; padding: 0 8px; border: 1px solid var(--os-border); border-radius: 7px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 12px;
}
.crr__view-seg { display: inline-flex; padding: 2px; border-radius: 7px; background: var(--os-bg-subtle); }
.crr__view-seg button {
  height: 26px; padding: 0 9px; border: none; border-radius: 5px;
  background: transparent; color: var(--os-text-3); font-size: 12px; cursor: pointer;
}
.crr__view-seg button.is-active { background: var(--gn-card); color: var(--os-text); font-weight: 500; }
.crr__err-row {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  font-size: 12px; color: var(--os-danger);
}
.crr__retry-btn {
  height: 24px; padding: 0 8px; border: 1px solid var(--os-border); border-radius: 6px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 11.5px; cursor: pointer;
}
.crr__retry-btn:hover { border-color: var(--os-primary); color: var(--os-primary); }
.crr__legacy-bar {
  display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
  padding: 7px 12px; border: 1px solid var(--os-border-soft); border-radius: 8px;
  background: var(--os-bg-subtle); color: var(--os-text-3); font-size: 12px;
}
.crr__legacy-btn {
  height: 26px; padding: 0 10px; border: 1px solid var(--os-primary); border-radius: 6px;
  background: var(--gn-card); color: var(--os-primary); font-size: 12px; cursor: pointer; white-space: nowrap;
}
.crr__legacy-btn:hover:not(:disabled) { background: var(--os-primary); color: #fff; }
.crr__legacy-btn:disabled { opacity: 0.6; cursor: not-allowed; }
.crr__loading, .crr__none { padding: 20px; text-align: center; font-size: 12.5px; color: var(--os-text-4); }

.crr__tree { display: flex; flex-direction: column; gap: 8px; }
.crr__card {
  padding: 11px 13px; border: 1px solid var(--os-border-soft); border-radius: 9px;
  background: var(--gn-card); display: flex; flex-direction: column; gap: 6px;
}
.crr__user-line { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; font-size: 12px; }
.crr__author { font-size: 12.5px; color: var(--os-text); font-weight: 600; }
.crr__author.is-missing, .crr__author-cell.is-missing { color: var(--os-text-4); font-weight: 400; }
.crr__author-link { font-size: 12.5px; color: var(--os-primary); font-weight: 600; text-decoration: none; }
.crr__author-link:hover { text-decoration: underline; }
.crr__uid-btn {
  padding: 0 6px; height: 19px; border: 1px solid var(--os-border-soft); border-radius: 4px;
  background: var(--os-bg-subtle); color: var(--os-text-3); font-size: 10.5px;
  font-family: ui-monospace, monospace; cursor: pointer;
}
.crr__uid-btn:hover { border-color: var(--os-primary); color: var(--os-primary); }
.crr__chip {
  padding: 0 6px; border-radius: 4px; background: var(--os-bg-subtle);
  color: var(--os-text-2); font-size: 11px;
}
.crr__chip.is-meta { background: var(--gn-accent-soft); color: var(--os-primary); }
.crr__chip.is-reply { background: var(--dsw-static-amber-100); color: var(--os-warn); }
.crr__nums { margin-left: auto; font-size: 11px; color: var(--os-text-3); font-variant-numeric: tabular-nums; white-space: nowrap; }
.crr__text { margin: 0; font-size: 13px; color: var(--os-text); line-height: 1.5; white-space: pre-wrap; word-break: break-word; }

.crr__replies {
  display: flex; flex-direction: column; gap: 6px; margin-top: 2px;
  padding-left: 11px; border-left: 2px solid var(--os-border-soft);
}
.crr__reply { display: flex; flex-direction: column; gap: 3px; }
.crr__reply-arrow { color: var(--os-primary); font-weight: 700; }
.crr__reply-text { margin: 0; font-size: 12.5px; color: var(--os-text-2); line-height: 1.48; white-space: pre-wrap; word-break: break-word; }
.crr__more-btn {
  align-self: flex-start; border: none; background: transparent; padding: 2px 0;
  color: var(--os-primary); font-size: 11.5px; cursor: pointer;
}

.crr__table-wrap {
  overflow: auto; border: 1px solid var(--os-border-soft); border-radius: 9px; background: var(--gn-card);
}
.crr__table { width: 100%; border-collapse: collapse; font-size: 12px; }
.crr__table th, .crr__table td { padding: 8px 10px; border-bottom: 1px solid var(--os-border-soft); text-align: left; vertical-align: top; }
.crr__table th { background: var(--os-bg-subtle); color: var(--os-text-3); font-weight: 600; white-space: nowrap; }
.crr__table td.is-nowrap { white-space: nowrap; color: var(--os-text-2); font-variant-numeric: tabular-nums; }
.crr__td-text { min-width: 240px; white-space: pre-wrap; word-break: break-word; color: var(--os-text); line-height: 1.45; }

.crr__pager {
  display: flex; align-items: center; justify-content: center; gap: 12px;
  padding: 6px 0; font-size: 12px; color: var(--os-text-3);
}
.crr__pager button {
  height: 28px; padding: 0 11px; border: 1px solid var(--os-border); border-radius: 7px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 12px; cursor: pointer;
}
.crr__pager button:disabled { opacity: 0.45; cursor: not-allowed; }
</style>
