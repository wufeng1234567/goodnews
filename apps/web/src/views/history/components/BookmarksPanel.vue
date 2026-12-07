<script setup lang="ts">
import { computed, onActivated, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  BOOKMARK_TAGS,
  deleteBookmark,
  listBookmarks,
  updateBookmark,
  type BookmarkTag,
  type BookmarkView
} from '@/api/bookmarks'
import EmptyState from '@/components/EmptyState.vue'
import { useBookmarks } from '@/composables/useBookmarks'
import { useDelayedLoading } from '@/composables/useDelayedLoading'
import { openDeepDive } from '@/composables/useDeepDive'
import { useItemInspector } from '@/composables/useItemInspector'

const router = useRouter()
const { markRemoved } = useBookmarks()
const { openInspect, isInspectingUrl } = useItemInspector()

const items = ref<BookmarkView[]>([])
const loading = ref(false)
const hasLoaded = ref(false)
const showSkeleton = useDelayedLoading(loading, 180)
const error = ref<string | null>(null)
const activeTag = ref<'全部' | BookmarkTag>('全部')
const keyword = ref('')
const editingNoteId = ref<string | null>(null)
const noteDraft = ref('')

// 子标签与关键词改为本地内存即时筛选，避免每次点击「羊毛/避坑/工具」重新请求并触发骨架屏闪烁
const filtered = computed(() => {
  const q = keyword.value.trim().toLowerCase()
  const terms = q ? q.split(/\s+/).filter(Boolean) : []
  return items.value.filter((item) => {
    if (activeTag.value !== '全部' && item.tag !== activeTag.value) return false
    if (terms.length === 0) return true
    const hay = `${item.title} ${item.summary} ${item.sourceName} ${item.note} ${item.tag}`.toLowerCase()
    return terms.every((t) => hay.includes(t))
  })
})

async function load(silent = false) {
  if (!silent) loading.value = true
  error.value = null
  try {
    const res = await listBookmarks({ limit: 300 })
    items.value = res.items
    hasLoaded.value = true
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '加载收藏夹失败'
  } finally {
    if (!silent) loading.value = false
  }
}

onMounted(() => {
  void load(false)
})

onActivated(() => {
  if (hasLoaded.value) void load(true)
})

function formatTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getMonth() + 1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

async function changeTag(item: BookmarkView, tag: BookmarkTag) {
  try {
    const updated = await updateBookmark(item.id, { tag })
    items.value = items.value.map((row) => (row.id === updated.id ? updated : row))
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '更新分类失败'
  }
}

function startEditNote(item: BookmarkView) {
  editingNoteId.value = item.id
  noteDraft.value = item.note
}

async function saveNote(item: BookmarkView) {
  if (editingNoteId.value !== item.id) return
  editingNoteId.value = null
  const trimmed = noteDraft.value.trim()
  if (trimmed === item.note) return
  try {
    const updated = await updateBookmark(item.id, { note: trimmed })
    items.value = items.value.map((row) => (row.id === updated.id ? updated : row))
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '保存备注失败'
  }
}

async function removeItem(item: BookmarkView) {
  try {
    await deleteBookmark(item.id)
    markRemoved(item.url)
    items.value = items.value.filter((row) => row.id !== item.id)
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '移除收藏失败'
  }
}

function deepDive(item: BookmarkView) {
  void openDeepDive(router, {
    title: item.title,
    summary: item.summary || item.note,
    sourceName: item.sourceName,
    url: item.url
  })
}

function inspectSaved(item: BookmarkView) {
  void openInspect({
    url: item.url,
    title: item.title,
    summary: item.summary || item.note,
    sourceName: item.sourceName
  })
}
</script>

<template>
  <div class="bm">
    <div class="bm__bar">
      <div class="bm__tags" role="tablist" aria-label="收藏分类">
        <button
          type="button"
          class="bm__pill"
          :class="{ 'is-active': activeTag === '全部' }"
          @click="activeTag = '全部'"
        >
          全部
        </button>
        <button
          v-for="tag in BOOKMARK_TAGS"
          :key="tag"
          type="button"
          class="bm__pill"
          :class="{ 'is-active': activeTag === tag }"
          @click="activeTag = tag"
        >
          {{ tag }}
        </button>
      </div>

      <input v-model="keyword" class="bm__search" placeholder="搜索收藏标题、来源或备注…" />
    </div>

    <p v-if="error" class="bm__err">{{ error }}</p>

    <ul v-if="showSkeleton && !hasLoaded" class="bm__sks" aria-hidden="true">
      <li v-for="n in 4" :key="n" class="bm__sk" />
    </ul>

    <EmptyState
      v-else-if="hasLoaded && filtered.length === 0"
      :title="activeTag === '全部' && !keyword.trim() ? '还没有收藏条目' : '当前筛选下暂无收藏'"
      :description="
        activeTag === '全部' && !keyword.trim()
          ? '在信息采集页任意结果点击「收藏」，干货、教程与避坑线索会自动按标签归档到这里。'
          : '切换其他分类标签或清空关键词即可查看全部收藏。'
      "
    />

    <ul v-else-if="filtered.length > 0" class="bm__list">
      <li v-for="item in filtered" :key="item.id" class="bm__row">
        <div class="bm__main">
          <div class="bm__top">
            <select
              class="bm__tag-select"
              :value="item.tag"
              aria-label="调整分类"
              @change="changeTag(item, ($event.target as HTMLSelectElement).value as BookmarkTag)"
            >
              <option v-for="t in BOOKMARK_TAGS" :key="t" :value="t">{{ t }}</option>
            </select>
            <a :href="item.url" target="_blank" rel="noreferrer" class="bm__title">
              {{ item.title }}
            </a>
          </div>

          <p v-if="item.summary" class="bm__summary">{{ item.summary }}</p>

          <div class="bm__note-row">
            <input
              v-if="editingNoteId === item.id"
              v-model="noteDraft"
              class="bm__note-input"
              placeholder="输入个人备注（回车保存）…"
              @blur="saveNote(item)"
              @keyup.enter="saveNote(item)"
            />
            <button
              v-else
              type="button"
              class="bm__note-btn"
              @click="startEditNote(item)"
            >
              {{ item.note ? `备注：${item.note}` : '+ 备注' }}
            </button>
          </div>

          <div class="bm__meta">
            <span v-if="item.sourceName">{{ item.sourceName }}</span>
            <span>{{ formatTime(item.createdAt) }}</span>
          </div>
        </div>

        <div class="bm__actions">
          <button type="button" class="bm__btn" @click="deepDive(item)">深挖</button>
          <button
            type="button"
            class="bm__btn"
            :class="{ 'is-active': isInspectingUrl(item.url) }"
            @click="inspectSaved(item)"
          >
            鉴定
          </button>
          <button type="button" class="bm__btn bm__btn--danger" @click="removeItem(item)">移除</button>
        </div>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.bm { display: flex; flex-direction: column; gap: 12px; }
.bm__bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
.bm__tags { display: flex; flex-wrap: wrap; gap: 4px; }
.bm__pill {
  height: 28px; padding: 0 11px; border: none; border-radius: 999px;
  background: transparent; color: var(--os-text-3); font-size: 12.5px; cursor: pointer;
}
.bm__pill:hover { background: var(--os-bg-subtle); color: var(--os-text); }
.bm__pill.is-active { background: var(--os-text); color: var(--gn-card); font-weight: 500; }
.bm__search {
  width: min(260px, 100%); height: 30px; padding: 0 10px;
  border: 1px solid var(--os-border); border-radius: 8px;
  background: var(--gn-card); color: var(--os-text); font-size: 12.5px; outline: none;
}
.bm__search:focus { border-color: var(--os-primary); }
.bm__err { margin: 0; color: var(--os-danger); font-size: 12.5px; }
.bm__sks { display: flex; flex-direction: column; gap: 8px; list-style: none; margin: 0; padding: 0; }
.bm__sk {
  height: 64px; border-radius: 9px;
  background: linear-gradient(90deg, var(--os-bg-subtle) 25%, rgba(148, 163, 184, 0.14) 50%, var(--os-bg-subtle) 75%);
  background-size: 200% 100%; animation: bm-shimmer 1.3s infinite;
}
.bm__list {
  display: flex; flex-direction: column; list-style: none; margin: 0; padding: 0;
  border: 1px solid var(--os-border-soft); border-radius: 10px; background: var(--gn-card);
}
.bm__row {
  display: flex; align-items: flex-start; justify-content: space-between; gap: 12px;
  padding: 12px 14px; border-bottom: 1px solid var(--os-border-soft);
}
.bm__row:last-child { border-bottom: none; }
.bm__row:hover { background: color-mix(in srgb, var(--os-bg-subtle) 55%, transparent); }
.bm__main { display: flex; flex-direction: column; gap: 5px; flex: 1; min-width: 0; }
.bm__top { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
.bm__tag-select {
  flex: none; height: 22px; padding: 0 6px; border: 1px solid var(--os-border-soft); border-radius: 999px;
  background: var(--os-bg-subtle); color: var(--os-text-2); font-size: 11px; cursor: pointer; outline: none;
}
.bm__title {
  color: var(--os-text); font-size: 14px; font-weight: 600; line-height: 1.45;
  text-decoration: none; word-break: break-word;
}
.bm__title:hover { color: var(--os-primary); text-decoration: underline; }
.bm__summary {
  margin: 0; font-size: 12px; color: var(--os-text-3); line-height: 1.5;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}
.bm__note-row { display: flex; align-items: center; }
.bm__note-btn {
  border: none; background: transparent; padding: 0; color: var(--os-text-3);
  font-size: 12px; cursor: pointer; text-align: left;
}
.bm__note-btn:hover { color: var(--os-primary); }
.bm__note-input {
  width: min(360px, 100%); height: 26px; padding: 0 8px;
  border: 1px solid var(--os-primary); border-radius: 6px;
  background: var(--os-bg); color: var(--os-text); font-size: 12px; outline: none;
}
.bm__meta { display: flex; gap: 10px; font-size: 11.5px; color: var(--os-text-4); }
.bm__actions { display: flex; align-items: center; gap: 6px; flex: none; }
.bm__btn {
  height: 27px; padding: 0 10px; border: 1px solid var(--os-border); border-radius: 7px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 12px; cursor: pointer; white-space: nowrap;
}
.bm__btn:hover,
.bm__btn.is-active { border-color: var(--os-primary); color: var(--os-primary); }
.bm__btn--danger:hover { border-color: var(--os-danger); color: var(--os-danger); }
@keyframes bm-shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
@media (max-width: 640px) { .bm__row { flex-direction: column; } }
</style>
