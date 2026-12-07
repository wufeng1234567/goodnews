<script setup lang="ts">
import { computed, onActivated, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  deleteKeywordSearch,
  getKeywordSearch,
  listKeywordSearchHistory,
  type KeywordSearchHistoryEntry,
  type KeywordSearchReport
} from '@/api/search'
import {
  deleteXBloggerDigest,
  getXBloggerDigest,
  listXBloggerDigests,
  type XBloggerDigestHistoryEntry,
  type XBloggerDigestView
} from '@/api/x-bloggers'
import EmptyState from '@/components/EmptyState.vue'
import { confirmAction } from '@/composables/useDialog'
import { openDeepDive } from '@/composables/useDeepDive'

type CombinedEntry =
  | { kind: 'search'; id: string; title: string; meta: string; summary: string; createdAt: string }
  | { kind: 'digest'; id: string; title: string; meta: string; summary: string; createdAt: string }

const router = useRouter()
const filterKind = ref<'all' | 'search' | 'digest'>('all')
const keyword = ref('')
const loading = ref(false)
const hasLoaded = ref(false)
const error = ref<string | null>(null)
const searches = ref<KeywordSearchHistoryEntry[]>([])
const digests = ref<XBloggerDigestHistoryEntry[]>([])

const detailSearch = ref<KeywordSearchReport | null>(null)
const detailDigest = ref<XBloggerDigestView | null>(null)

const combined = computed<CombinedEntry[]>(() => {
  const out: CombinedEntry[] = []
  if (filterKind.value !== 'digest') {
    for (const s of searches.value) {
      out.push({
        kind: 'search',
        id: s.id,
        title: s.query,
        meta: `全网搜 · ${s.methodCount} 法 · ${s.itemCount} 条`,
        summary: s.summary,
        createdAt: s.createdAt
      })
    }
  }
  if (filterKind.value !== 'search') {
    for (const d of digests.value) {
      out.push({
        kind: 'digest',
        id: d.id,
        title: `${d.mode === 'tracked' ? '重点博主汇总' : '关注流汇总'}（${d.timeRange}）`,
        meta: `博主汇总 · ${d.postCount} 条推文`,
        summary: d.summary,
        createdAt: d.createdAt
      })
    }
  }
  out.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
  const q = keyword.value.trim().toLowerCase()
  if (!q) return out
  return out.filter((item) => `${item.title} ${item.summary}`.toLowerCase().includes(q))
})

function formatTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getMonth() + 1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

async function load(silent = false) {
  if (!silent) loading.value = true
  error.value = null
  try {
    const [sRes, dRes] = await Promise.all([
      listKeywordSearchHistory(30),
      listXBloggerDigests(20)
    ])
    searches.value = sRes.items
    digests.value = dRes.items
    hasLoaded.value = true
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '加载检索与汇总记录失败'
  } finally {
    if (!silent) loading.value = false
  }
}

async function openEntry(entry: CombinedEntry) {
  error.value = null
  try {
    if (entry.kind === 'search') {
      detailDigest.value = null
      detailSearch.value = await getKeywordSearch(entry.id)
    } else {
      detailSearch.value = null
      detailDigest.value = await getXBloggerDigest(entry.id)
    }
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '加载详情失败'
  }
}

async function removeEntry(entry: CombinedEntry) {
  const ok = await confirmAction({
    title: '删除记录',
    description: '确定永久删除这条记录吗？',
    confirmText: '删除',
    tone: 'danger'
  })
  if (!ok) return
  try {
    if (entry.kind === 'search') {
      await deleteKeywordSearch(entry.id)
      searches.value = searches.value.filter((s) => s.id !== entry.id)
      if (detailSearch.value?.id === entry.id) detailSearch.value = null
    } else {
      await deleteXBloggerDigest(entry.id)
      digests.value = digests.value.filter((d) => d.id !== entry.id)
      if (detailDigest.value?.id === entry.id) detailDigest.value = null
    }
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '删除失败'
  }
}

function deepDiveUrl(title: string, summary: string, url: string) {
  void openDeepDive(router, { title, summary, url })
}

onMounted(() => {
  void load(false)
})

onActivated(() => {
  if (hasLoaded.value) void load(true)
})
</script>

<template>
  <div class="ch">
    <div class="ch__bar">
      <div class="ch__tabs">
        <button type="button" :class="{ 'is-active': filterKind === 'all' }" @click="filterKind = 'all'">
          全部
        </button>
        <button type="button" :class="{ 'is-active': filterKind === 'search' }" @click="filterKind = 'search'">
          全网搜
        </button>
        <button type="button" :class="{ 'is-active': filterKind === 'digest' }" @click="filterKind = 'digest'">
          博主汇总
        </button>
      </div>
      <input v-model="keyword" class="ch__search" placeholder="筛选检索词或摘要…" />
    </div>

    <p v-if="error" class="ch__err">{{ error }}</p>

    <EmptyState
      v-if="hasLoaded && !loading && combined.length === 0"
      title="还没有搜索与汇总记录"
      description="在信息采集页运行「全网搜」或「AI 汇总」后，历史结论会自动保存在这里。"
    />

    <ul v-else-if="combined.length > 0" class="ch__list">
      <li v-for="entry in combined" :key="`${entry.kind}-${entry.id}`" class="ch__row">
        <button type="button" class="ch__btn" @click="openEntry(entry)">
          <div class="ch__top">
            <span class="ch__badge">{{ entry.kind === 'search' ? '全网搜' : '博主汇总' }}</span>
            <strong>{{ entry.title }}</strong>
          </div>
          <p v-if="entry.summary" class="ch__sum">{{ entry.summary }}</p>
          <span class="ch__meta">{{ entry.meta }} · {{ formatTime(entry.createdAt) }}</span>
        </button>
        <button type="button" class="ch__del" @click="removeEntry(entry)">删除</button>
      </li>
    </ul>

    <div v-if="detailSearch" class="ch__drawer" role="dialog" aria-label="全网搜详情">
      <header class="ch__dhead">
        <strong>{{ detailSearch.query }}</strong>
        <button type="button" @click="detailSearch = null">关闭</button>
      </header>
      <p class="ch__dsum">{{ detailSearch.summary }}</p>
      <ul v-if="detailSearch.methods.length > 0" class="ch__dlist">
        <li v-for="(m, idx) in detailSearch.methods" :key="idx" class="ch__ditem">
          <strong>[{{ m.product }} · {{ m.regionOrChannel }}] {{ m.title }}</strong>
          <p>{{ m.howTo }}</p>
          <div v-if="m.sourceUrls[0]" class="ch__dlinks">
            <a :href="m.sourceUrls[0]" target="_blank" rel="noreferrer">原文 ↗</a>
            <button type="button" @click="deepDiveUrl(m.title, m.howTo, m.sourceUrls[0])">深挖</button>
          </div>
        </li>
      </ul>
    </div>

    <div v-if="detailDigest" class="ch__drawer" role="dialog" aria-label="博主汇总详情">
      <header class="ch__dhead">
        <strong>AI 要点汇总（{{ detailDigest.postCount }} 条）</strong>
        <button type="button" @click="detailDigest = null">关闭</button>
      </header>
      <p class="ch__dsum">{{ detailDigest.summary }}</p>
      <ul v-if="detailDigest.highlights.length > 0" class="ch__dlist">
        <li v-for="(h, idx) in detailDigest.highlights" :key="idx" class="ch__ditem">
          <strong>{{ h.topic }}</strong>
          <p>{{ h.summary }}</p>
          <div v-if="h.urls[0]" class="ch__dlinks">
            <a :href="h.urls[0]" target="_blank" rel="noreferrer">原帖 ↗</a>
            <button type="button" @click="deepDiveUrl(h.topic, h.summary, h.urls[0])">深挖</button>
          </div>
        </li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
.ch { display: flex; flex-direction: column; gap: 12px; }
.ch__bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.ch__tabs { display: flex; gap: 4px; }
.ch__tabs button {
  height: 28px; padding: 0 11px; border: none; border-radius: 999px;
  background: transparent; color: var(--os-text-3); font-size: 12.5px; cursor: pointer;
}
.ch__tabs button.is-active { background: var(--os-text); color: var(--gn-card); font-weight: 500; }
.ch__search {
  width: min(260px, 100%); height: 30px; padding: 0 10px;
  border: 1px solid var(--os-border); border-radius: 8px;
  background: var(--gn-card); color: var(--os-text); font-size: 12.5px; outline: none;
}
.ch__err { margin: 0; color: var(--os-danger); font-size: 12.5px; }
.ch__list {
  display: flex; flex-direction: column; list-style: none; margin: 0; padding: 0;
  border: 1px solid var(--os-border-soft); border-radius: 10px; background: var(--gn-card);
}
.ch__row {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 11px 14px; border-bottom: 1px solid var(--os-border-soft);
}
.ch__row:last-child { border-bottom: none; }
.ch__row:hover { background: color-mix(in srgb, var(--os-bg-subtle) 55%, transparent); }
.ch__btn {
  display: flex; flex-direction: column; gap: 4px; flex: 1; min-width: 0;
  border: none; background: transparent; padding: 0; text-align: left; cursor: pointer;
}
.ch__top { display: flex; align-items: baseline; gap: 8px; }
.ch__badge {
  flex: none; padding: 1px 7px; border-radius: 999px;
  background: var(--os-bg-subtle); color: var(--os-text-3); font-size: 11px;
}
.ch__top strong { font-size: 14px; color: var(--os-text); }
.ch__sum {
  margin: 0; font-size: 12px; color: var(--os-text-3);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%;
}
.ch__meta { font-size: 11.5px; color: var(--os-text-4); }
.ch__del {
  flex: none; height: 26px; padding: 0 9px; border: 1px solid var(--os-border); border-radius: 6px;
  background: transparent; color: var(--os-text-3); font-size: 11.5px; cursor: pointer;
}
.ch__del:hover { border-color: var(--os-danger); color: var(--os-danger); }
.ch__drawer {
  position: fixed; right: 20px; top: 64px; z-index: 45;
  width: min(440px, calc(100vw - 40px)); max-height: calc(100vh - 90px); overflow-y: auto;
  padding: 16px; border: 1px solid var(--os-border); border-radius: 12px;
  background: var(--gn-card); box-shadow: 0 12px 32px rgba(15, 23, 42, 0.16);
  display: flex; flex-direction: column; gap: 10px;
}
.ch__dhead { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.ch__dhead button { border: none; background: transparent; color: var(--os-primary); font-size: 12.5px; cursor: pointer; }
.ch__dsum { margin: 0; font-size: 13px; color: var(--os-text); line-height: 1.55; }
.ch__dlist { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.ch__ditem { padding: 9px 11px; border-radius: 8px; background: var(--os-bg-subtle); font-size: 12.5px; }
.ch__ditem p { margin: 4px 0 0; color: var(--os-text-2); line-height: 1.45; }
.ch__dlinks { display: flex; align-items: center; gap: 10px; margin-top: 5px; font-size: 12px; }
.ch__dlinks a { color: var(--os-primary); }
.ch__dlinks button { border: none; background: transparent; color: var(--os-primary); font-size: 12px; cursor: pointer; padding: 0; }
</style>
