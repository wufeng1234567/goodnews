import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { listXAccounts, type XAccountView } from '@/api/x-accounts'
import {
  addXBloggers,
  deleteXBlogger,
  deleteXBloggerDigest,
  getXBloggerDigest,
  importCuratedXBloggers,
  listXBloggerDigests,
  listXBloggerPosts,
  listXBloggers,
  streamXBloggerCapture,
  summarizeStoredBloggerPosts,
  syncXAccountFollowing,
  updateXBlogger,
  type XBloggerDigestHistoryEntry,
  type XBloggerDigestPreset,
  type XBloggerDigestView,
  type XBloggerFeedMode,
  type XBloggerPostView,
  type XBloggerStreamEvent,
  type XBloggerTimeRange,
  type XBloggerView,
  type XFollowingCandidate
} from '@/api/x-bloggers'

const PREFS_KEY = 'goodnews:x-bloggers:prefs:v1'
const VALID_DIGEST_PRESETS: XBloggerDigestPreset[] = ['auto', 'deals', 'releases', 'pitfalls']
const POST_TYPE_CSV: Record<XBloggerPostView['postType'], string> = {
  original: '原创',
  quote: '引用',
  retweet: '转推',
  reply: '回复'
}

type StoredPrefs = {
  mode?: XBloggerFeedMode
  timeRange?: XBloggerTimeRange
  digestPreset?: XBloggerDigestPreset
  selectedAccountId?: string
  groupFilter?: string
  includeRetweets?: boolean
  includeReplies?: boolean
  autoSummarize?: boolean
}

export type LiveBatchProgress = {
  batchId: string
  label: string
  accountHandle: string | null
  status: 'running' | 'ok' | 'failed' | 'skipped' | 'fallback'
  count: number
  error?: string
}

function loadPrefs(): StoredPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY)
    return raw ? (JSON.parse(raw) as StoredPrefs) : {}
  } catch {
    return {}
  }
}

function savePrefs(prefs: StoredPrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs))
  } catch {
    // 忽略存储受限模式
  }
}

export function useXBloggers() {
  const initial = loadPrefs()

  const accounts = ref<XAccountView[]>([])
  const bloggers = ref<XBloggerView[]>([])
  const groups = ref<string[]>([])
  const posts = ref<XBloggerPostView[]>([])
  const digest = ref<XBloggerDigestView | null>(null)
  const digestHistory = ref<XBloggerDigestHistoryEntry[]>([])

  const mode = ref<XBloggerFeedMode>(initial.mode ?? 'tracked')
  const timeRange = ref<XBloggerTimeRange>(initial.timeRange ?? '7d')
  const digestPreset = ref<XBloggerDigestPreset>(
    initial.digestPreset && VALID_DIGEST_PRESETS.includes(initial.digestPreset)
      ? initial.digestPreset
      : 'auto'
  )
  const selectedAccountId = ref<string>(initial.selectedAccountId ?? '')
  const groupFilter = ref<string>(initial.groupFilter ?? 'all')
  const handleFilter = ref<string>('')
  const keyword = ref<string>('')
  const includeRetweets = ref<boolean>(initial.includeRetweets ?? false)
  const includeReplies = ref<boolean>(initial.includeReplies ?? false)
  const autoSummarize = ref<boolean>(initial.autoSummarize ?? true)

  const loadingPosts = ref(false)
  const capturing = ref(false)
  const summarizing = ref(false)
  const syncingFollowing = ref(false)
  const stageLabel = ref('')
  const batches = ref<LiveBatchProgress[]>([])
  const warnings = ref<string[]>([])
  const error = ref<string | null>(null)
  const notice = ref<string | null>(null)

  const followingUsers = ref<XFollowingCandidate[]>([])
  const followingAccountHandle = ref<string | null>(null)

  let streamAbort: AbortController | null = null

  onBeforeUnmount(() => {
    streamAbort?.abort()
  })

  watch(
    [
      mode,
      timeRange,
      digestPreset,
      selectedAccountId,
      groupFilter,
      includeRetweets,
      includeReplies,
      autoSummarize
    ],
    () => {
      savePrefs({
        mode: mode.value,
        timeRange: timeRange.value,
        digestPreset: digestPreset.value,
        selectedAccountId: selectedAccountId.value,
        groupFilter: groupFilter.value,
        includeRetweets: includeRetweets.value,
        includeReplies: includeReplies.value,
        autoSummarize: autoSummarize.value
      })
    }
  )

  const readyAccounts = computed(() =>
    accounts.value.filter(
      (a) => a.enabled && a.hasCookie && a.healthStatus !== 'expired' && a.healthStatus !== 'suspended'
    )
  )

  const workerReadyCount = computed(
    () => readyAccounts.value.filter((a) => a.role === 'worker').length
  )

  const enabledBloggerCount = computed(() => bloggers.value.filter((b) => b.enabled).length)

  const filteredPosts = computed(() => {
    const q = keyword.value.trim().toLowerCase()
    return posts.value.filter((post) => {
      if (!includeRetweets.value && post.postType === 'retweet') return false
      if (!includeReplies.value && post.postType === 'reply') return false
      if (handleFilter.value && post.bloggerHandle.toLowerCase() !== handleFilter.value.toLowerCase()) {
        return false
      }
      if (q) {
        const hay = `${post.bloggerHandle} ${post.bloggerName ?? ''} ${post.title} ${post.summary} ${post.zhBrief ?? ''} ${post.quotedText ?? ''}`.toLowerCase()
        const terms = q.split(/\s+/).filter(Boolean)
        if (!terms.every((t) => hay.includes(t))) return false
      }
      return true
    })
  })

  async function loadMeta() {
    const [accRes, blgRes, digRes] = await Promise.all([
      listXAccounts(),
      listXBloggers(),
      listXBloggerDigests(15)
    ])
    accounts.value = accRes.items
    bloggers.value = blgRes.items
    groups.value = blgRes.groups
    digestHistory.value = digRes.items
    if (!digest.value && digRes.latest) {
      digest.value = digRes.latest
    }

    if (!selectedAccountId.value || !accounts.value.some((a) => a.id === selectedAccountId.value)) {
      const def =
        accounts.value.find((a) => a.isDefault && a.hasCookie) ??
        accounts.value.find((a) => a.role === 'main' && a.hasCookie) ??
        accounts.value.find((a) => a.hasCookie) ??
        accounts.value[0]
      selectedAccountId.value = def?.id ?? ''
    }
  }

  async function loadPosts() {
    loadingPosts.value = true
    try {
      const res = await listXBloggerPosts({
        mode: mode.value,
        timeRange: timeRange.value,
        ...(mode.value === 'following' && selectedAccountId.value
          ? { accountId: selectedAccountId.value }
          : {}),
        ...(mode.value === 'tracked' && groupFilter.value !== 'all'
          ? { groupName: groupFilter.value }
          : {}),
        limit: 120
      })
      posts.value = res.items
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '加载博主推文失败'
    } finally {
      loadingPosts.value = false
    }
  }

  async function init() {
    await loadMeta()
    await loadPosts()
  }

  watch([mode, timeRange], () => {
    handleFilter.value = ''
    void loadPosts()
  })

  watch(groupFilter, () => {
    if (mode.value === 'tracked') void loadPosts()
  })

  watch(selectedAccountId, () => {
    if (mode.value === 'following') void loadPosts()
  })

  function handleStreamEvent(ev: XBloggerStreamEvent) {
    if (ev.type === 'stage') {
      stageLabel.value = ev.label
      return
    }
    if (ev.type === 'batch_start') {
      const idx = batches.value.findIndex((b) => b.batchId === ev.batchId)
      const entry: LiveBatchProgress = {
        batchId: ev.batchId,
        label: ev.label,
        accountHandle: ev.accountHandle,
        status: 'running',
        count: 0
      }
      if (idx >= 0) batches.value[idx] = entry
      else batches.value.push(entry)
      return
    }
    if (ev.type === 'batch_done') {
      const idx = batches.value.findIndex((b) => b.batchId === ev.batchId)
      const entry: LiveBatchProgress = {
        batchId: ev.batchId,
        label: ev.label,
        accountHandle: ev.accountHandle,
        status: ev.status,
        count: ev.count,
        ...(ev.error ? { error: ev.error } : {})
      }
      if (idx >= 0) batches.value[idx] = entry
      else batches.value.push(entry)
      return
    }
    if (ev.type === 'posts') {
      const merged = new Map(posts.value.map((p) => [p.url, p]))
      for (const p of ev.items) merged.set(p.url, p)
      posts.value = [...merged.values()].sort((a, b) => {
        const ta = a.publishedAt ? Date.parse(a.publishedAt) : 0
        const tb = b.publishedAt ? Date.parse(b.publishedAt) : 0
        return tb - ta
      })
      return
    }
    if (ev.type === 'digest') {
      digest.value = ev.digest
      return
    }
    if (ev.type === 'done') {
      posts.value = ev.result.posts
      warnings.value = ev.result.warnings
      if (ev.result.digest) digest.value = ev.result.digest
      const used = ev.result.usedAccounts.length > 0 ? `（采集通道：${ev.result.usedAccounts.join('、')}）` : ''
      notice.value = `抓取完成：共 ${ev.result.fetchedCount} 条推文（新增 ${ev.result.newCount} 条）${used}`
      return
    }
    if (ev.type === 'error') {
      error.value = ev.message
    }
  }

  async function startCapture(specificHandles?: string[]) {
    if (capturing.value) return
    streamAbort?.abort()
    streamAbort = new AbortController()
    capturing.value = true
    error.value = null
    notice.value = null
    warnings.value = []
    batches.value = []
    stageLabel.value = '正在启动抓取调度…'

    try {
      await streamXBloggerCapture(
        {
          mode: mode.value,
          timeRange: timeRange.value,
          digestPreset: digestPreset.value,
          ...(mode.value === 'following' && selectedAccountId.value
            ? { accountId: selectedAccountId.value }
            : {}),
          ...(mode.value === 'tracked' && groupFilter.value !== 'all'
            ? { groupName: groupFilter.value }
            : {}),
          ...(specificHandles && specificHandles.length > 0 ? { handles: specificHandles } : {}),
          includeRetweets: includeRetweets.value,
          includeReplies: includeReplies.value,
          useLlm: autoSummarize.value
        },
        handleStreamEvent,
        streamAbort.signal
      )
      await loadMeta()
    } catch (cause) {
      if (!streamAbort.signal.aborted) {
        error.value = cause instanceof Error ? cause.message : '抓取博主失败'
      }
    } finally {
      capturing.value = false
    }
  }

  function abortCapture() {
    streamAbort?.abort()
    capturing.value = false
    stageLabel.value = '已取消抓取'
  }

  async function runSummarize() {
    if (summarizing.value) return
    summarizing.value = true
    error.value = null
    try {
      const res = await summarizeStoredBloggerPosts({
        mode: mode.value,
        timeRange: timeRange.value,
        digestPreset: digestPreset.value,
        ...(mode.value === 'following' && selectedAccountId.value
          ? { accountId: selectedAccountId.value }
          : {}),
        ...(mode.value === 'tracked' && groupFilter.value !== 'all'
          ? { groupName: groupFilter.value }
          : {}),
        ...(handleFilter.value ? { handle: handleFilter.value } : {})
      })
      digest.value = res.digest
      posts.value = res.posts
      if (res.warning) warnings.value = [res.warning]
      const digList = await listXBloggerDigests(15)
      digestHistory.value = digList.items
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '生成 AI 汇总失败'
    } finally {
      summarizing.value = false
    }
  }

  async function addFromInput(rawText: string, groupName: string) {
    error.value = null
    const res = await addXBloggers({ rawText, groupName })
    await loadMeta()
    notice.value = `已新增 ${res.added.length} 位博主${res.skipped > 0 ? `（跳过重复 ${res.skipped} 位）` : ''}`
    return res
  }

  async function addCandidates(items: XFollowingCandidate[], groupName: string, accountId: string) {
    error.value = null
    const res = await addXBloggers({
      groupName,
      items: items.map((u) => ({
        handle: u.handle,
        displayName: u.displayName,
        xUserId: u.xUserId,
        bio: u.bio,
        followersCount: u.followersCount,
        avatarUrl: u.avatarUrl,
        sourceAccountId: accountId
      }))
    })
    const addedSet = new Set(res.added.map((b) => b.handle.toLowerCase()))
    followingUsers.value = followingUsers.value.map((u) => ({
      ...u,
      alreadyTracked: u.alreadyTracked || addedSet.has(u.handle.toLowerCase())
    }))
    await loadMeta()
    notice.value = `已从关注名单导入 ${res.added.length} 位重点博主`
    return res
  }

  async function importCurated(handles?: string[]) {
    error.value = null
    const res = await importCuratedXBloggers(handles)
    await loadMeta()
    notice.value =
      res.added.length > 0
        ? `已导入 ${res.added.length} 位免登录推荐博主`
        : '推荐博主均已在重点名单中'
    return res
  }

  async function patchBlogger(
    id: string,
    patch: { displayName?: string; groupName?: string; enabled?: boolean; pinned?: boolean }
  ) {
    await updateXBlogger(id, patch)
    await loadMeta()
  }

  async function removeBlogger(id: string) {
    await deleteXBlogger(id)
    await loadMeta()
  }

  async function syncFollowing(accountId: string) {
    syncingFollowing.value = true
    error.value = null
    try {
      const res = await syncXAccountFollowing(accountId)
      followingUsers.value = res.users
      followingAccountHandle.value = res.accountHandle
      if (res.warnings.length > 0) warnings.value = res.warnings
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '同步关注列表失败'
    } finally {
      syncingFollowing.value = false
    }
  }

  async function selectDigestHistory(id: string) {
    try {
      digest.value = await getXBloggerDigest(id)
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '加载历史汇总失败'
    }
  }

  async function removeDigestHistory(id: string) {
    await deleteXBloggerDigest(id)
    digestHistory.value = digestHistory.value.filter((d) => d.id !== id)
    if (digest.value?.id === id) {
      digest.value = digestHistory.value[0]
        ? await getXBloggerDigest(digestHistory.value[0].id).catch(() => null)
        : null
    }
  }

  function exportPostsCsv() {
    const rowsData = filteredPosts.value
    if (rowsData.length === 0) return
    const header = ['博主', '昵称', '类型', '中文要点', '原文摘要', '时间', '点赞', '转发', '链接']
    const rows = rowsData.map((post) => [
      `@${post.bloggerHandle}`,
      post.bloggerName ?? '',
      POST_TYPE_CSV[post.postType] ?? post.postType,
      post.zhBrief || post.title,
      post.summary,
      post.publishedAt ?? '',
      post.metrics.likes ?? 0,
      post.metrics.retweets ?? 0,
      post.url
    ])
    const csv = [header, ...rows]
      .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
      .join('\n')
    const blob = new Blob([`\ufeff${csv}`], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `goodnews-x-bloggers-${Date.now()}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  return {
    accounts,
    readyAccounts,
    workerReadyCount,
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
    loadPosts,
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
  }
}
