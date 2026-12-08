<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { deleteCollectRecord, listCollectRecords, type CollectRecordSummary } from '@/api/resources'
import { confirmAction } from '@/composables/useDialog'
import {
  copyPlainText,
  formatPlatformLabel,
  formatShortTime
} from '../composables/collect-record-context'

const PLATFORM_TABS = [
  { id: '', label: '全部平台' },
  { id: 'bilibili', label: 'B站' },
  { id: 'douyin', label: '抖音' },
  { id: 'xiaohongshu', label: '小红书' },
  { id: 'taobao', label: '淘宝/天猫' },
  { id: 'jd', label: '京东' }
] as const

const PAGE_SIZE = 30
const router = useRouter()
const platformFilter = ref('')
const keyword = ref('')
const page = ref(1)
const loading = ref(false)
const hasLoaded = ref(false)
const error = ref<string | null>(null)
const items = ref<CollectRecordSummary[]>([])
const total = ref(0)
const copiedId = ref<string | null>(null)
let searchTimer: ReturnType<typeof setTimeout> | null = null
let copyTimer: ReturnType<typeof setTimeout> | null = null
let loadSeq = 0

const totalPages = computed(() => Math.max(1, Math.ceil(total.value / PAGE_SIZE)))

async function load(silent = false) {
  const reqId = ++loadSeq
  if (!silent) loading.value = true
  error.value = null
  try {
    const res = await listCollectRecords({
      ...(platformFilter.value ? { platform: platformFilter.value } : {}),
      ...(keyword.value.trim() ? { q: keyword.value.trim() } : {}),
      limit: PAGE_SIZE,
      offset: (page.value - 1) * PAGE_SIZE
    })
    if (reqId !== loadSeq) return
    items.value = res.items
    total.value = res.total
    hasLoaded.value = true
  } catch (cause) {
    if (reqId === loadSeq) {
      error.value = cause instanceof Error ? cause.message : '加载采集历史失败'
    }
  } finally {
    if (!silent && reqId === loadSeq) loading.value = false
  }
}

function goToPage(nextPage: number) {
  const target = Math.min(totalPages.value, Math.max(1, nextPage))
  if (target === page.value) return
  page.value = target
  void load(true)
}

watch(platformFilter, () => {
  page.value = 1
  void load(!hasLoaded.value ? false : true)
})

watch(keyword, () => {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    page.value = 1
    void load(true)
  }, 240)
})

function openRecord(id: string, target: 'raw' | 'analysis') {
  void router.push(`/collect/records/${encodeURIComponent(id)}/${target}`)
}

async function copyRecordId(id: string) {
  const ok = await copyPlainText(id)
  if (!ok) {
    window.prompt('复制采集记录 ID', id)
    return
  }
  copiedId.value = id
  if (copyTimer) clearTimeout(copyTimer)
  copyTimer = setTimeout(() => {
    if (copiedId.value === id) copiedId.value = null
  }, 1600)
}

async function removeRecord(item: CollectRecordSummary) {
  const ok = await confirmAction({
    title: '删除采集记录',
    description: `确定删除「${item.title || item.contentId}」及其全部本地评论（${item.commentCount} 条）吗？`,
    confirmText: '删除',
    tone: 'danger'
  })
  if (!ok) return
  try {
    await deleteCollectRecord(item.id)
    items.value = items.value.filter((row) => row.id !== item.id)
    total.value = Math.max(0, total.value - 1)
    if (items.value.length === 0 && page.value > 1) {
      page.value -= 1
      void load(true)
    } else if (total.value > PAGE_SIZE && items.value.length < PAGE_SIZE) {
      void load(true)
    }
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '删除采集记录失败'
  }
}

onMounted(() => {
  void load(false)
})

onActivated(() => {
  if (hasLoaded.value) void load(true)
})

onBeforeUnmount(() => {
  if (searchTimer) clearTimeout(searchTimer)
  if (copyTimer) clearTimeout(copyTimer)
})

defineExpose({
  refresh: (silent = true) => load(silent)
})
</script>

<template>
  <section class="chl" aria-label="历史采集记录">
    <header class="chl__head">
      <div class="chl__title-wrap">
        <strong class="chl__title">采集历史</strong>
        <span class="chl__count">{{ total }}</span>
      </div>
      <div class="chl__controls">
        <input
          v-model="keyword"
          class="chl__search"
          placeholder="搜索标题、作者、UID 或记录 ID…"
          aria-label="筛选采集历史"
        />
        <button type="button" class="chl__refresh" :disabled="loading" @click="void load(false)">
          {{ loading ? '加载中…' : '刷新' }}
        </button>
      </div>
    </header>

    <div class="chl__platforms" role="tablist" aria-label="按平台筛选采集历史">
      <button
        v-for="tab in PLATFORM_TABS"
        :key="tab.id"
        type="button"
        class="chl__pill"
        :class="{ 'is-active': platformFilter === tab.id }"
        @click="platformFilter = tab.id"
      >
        {{ tab.label }}
      </button>
    </div>

    <p v-if="error" class="chl__err">{{ error }}</p>

    <div v-if="loading && !hasLoaded" class="chl__skeletons" aria-busy="true">
      <div v-for="n in 3" :key="n" class="chl__sk" />
    </div>

    <p v-else-if="hasLoaded && items.length === 0" class="chl__empty">
      暂无匹配的采集记录；粘贴链接开始采集后，原始数据与分析报告会自动保存在这里。
    </p>

    <ul v-else class="chl__list">
      <li v-for="item in items" :key="item.id" class="chl__row">
        <button
          type="button"
          class="chl__main"
          title="点击查看该次采集的原始评论数据"
          @click="openRecord(item.id, 'raw')"
        >
          <div class="chl__top">
            <span class="chl__plat">{{ formatPlatformLabel(item.platform) }}</span>
            <strong class="chl__name">{{ item.title || item.contentId }}</strong>
            <span v-if="item.hasInsights" class="chl__scene" :class="item.scene === 'discussion' ? 'is-disc' : 'is-comm'">
              {{ item.scene === 'discussion' ? '通用讨论' : '消费口碑' }}
            </span>
          </div>
          <div class="chl__meta">
            <span>{{ item.author || '未知作者' }}<template v-if="item.authorUid"> · UID {{ item.authorUid }}</template></span>
            <span>评论 {{ item.commentCount }}（父 {{ item.parentCount }} / 楼 {{ item.replyCount }}）</span>
            <span>{{ formatShortTime(item.collectedAt) }}</span>
            <span class="chl__id-chip">ID: {{ item.id.slice(0, 8) }}</span>
          </div>
        </button>

        <div class="chl__ops">
          <button
            type="button"
            class="chl__btn"
            title="进入原始评论查看与自由导出"
            @click="openRecord(item.id, 'raw')"
          >
            原始数据
          </button>
          <button
            type="button"
            class="chl__btn chl__btn--accent"
            title="查看场景自适应评论分析报告"
            @click="openRecord(item.id, 'analysis')"
          >
            分析报告
          </button>
          <button
            type="button"
            class="chl__btn"
            title="复制采集记录 ID，发给 AI 可直接查看此条采集数据与分析"
            @click="void copyRecordId(item.id)"
          >
            {{ copiedId === item.id ? '已复制' : '复制 ID' }}
          </button>
          <button
            type="button"
            class="chl__btn chl__btn--danger"
            title="删除该采集记录及本地评论"
            @click="void removeRecord(item)"
          >
            删除
          </button>
        </div>
      </li>
    </ul>

    <footer v-if="totalPages > 1" class="chl__pager">
      <button type="button" :disabled="page <= 1" @click="goToPage(page - 1)">上一页</button>
      <span>第 {{ page }} / {{ totalPages }} 页（共 {{ total }} 条）</span>
      <button type="button" :disabled="page >= totalPages" @click="goToPage(page + 1)">下一页</button>
    </footer>
  </section>
</template>

<style scoped>
.chl {
  display: flex; flex-direction: column; gap: 10px; padding: 12px 14px;
  border: 1px solid var(--os-border-soft); border-radius: 10px; background: var(--gn-card);
}
.chl__head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.chl__title-wrap { display: inline-flex; align-items: center; gap: 7px; }
.chl__title { font-size: 13.5px; color: var(--os-text); }
.chl__count {
  padding: 0 7px; border-radius: 999px; background: var(--os-bg-subtle);
  color: var(--os-text-3); font-size: 11px; font-weight: 600; font-variant-numeric: tabular-nums;
}
.chl__controls { display: flex; align-items: center; gap: 6px; flex: 1 1 260px; justify-content: flex-end; }
.chl__search {
  width: min(260px, 100%); height: 29px; padding: 0 10px;
  border: 1px solid var(--os-border); border-radius: 7px;
  background: var(--gn-card); color: var(--os-text); font-size: 12px; outline: none;
}
.chl__search:focus { border-color: var(--os-primary); }
.chl__refresh {
  height: 29px; padding: 0 10px; border: 1px solid var(--os-border); border-radius: 7px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 12px; cursor: pointer; white-space: nowrap;
}
.chl__refresh:hover:not(:disabled) { border-color: var(--os-primary); color: var(--os-primary); }
.chl__platforms { display: flex; flex-wrap: wrap; gap: 5px; }
.chl__pill {
  height: 24px; padding: 0 10px; border: 1px solid var(--os-border-soft); border-radius: 999px;
  background: transparent; color: var(--os-text-3); font-size: 11.5px; cursor: pointer; white-space: nowrap;
}
.chl__pill:hover { color: var(--os-text); border-color: var(--os-border); }
.chl__pill.is-active { background: var(--os-text); color: var(--gn-card); border-color: transparent; font-weight: 500; }
.chl__err { margin: 0; color: var(--os-danger); font-size: 12px; }
.chl__empty { margin: 14px 0; text-align: center; color: var(--os-text-4); font-size: 12.5px; }
.chl__skeletons { display: flex; flex-direction: column; gap: 8px; }
.chl__sk {
  height: 54px; border-radius: 8px;
  background: linear-gradient(90deg, var(--os-bg-subtle) 25%, rgba(148, 163, 184, 0.14) 50%, var(--os-bg-subtle) 75%);
  background-size: 200% 100%; animation: chl-shimmer 1.3s infinite linear;
}
.chl__list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.chl__row {
  display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
  padding: 10px 4px; border-bottom: 1px solid var(--os-border-soft);
}
.chl__row:last-child { border-bottom: none; }
.chl__row:hover { background: color-mix(in srgb, var(--os-bg-subtle) 55%, transparent); }
.chl__main {
  flex: 1 1 320px; min-width: 0; border: none; background: transparent; padding: 0;
  text-align: left; cursor: pointer; display: flex; flex-direction: column; gap: 4px;
}
.chl__top { display: flex; align-items: center; gap: 7px; min-width: 0; }
.chl__plat {
  flex: none; padding: 1px 7px; border-radius: 999px; background: var(--os-bg-subtle);
  color: var(--os-text-2); font-size: 11px; font-weight: 500; white-space: nowrap;
}
.chl__name {
  min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-size: 13px; color: var(--os-text);
}
.chl__main:hover .chl__name { color: var(--os-primary); }
.chl__scene {
  flex: none; padding: 1px 6px; border-radius: 4px; font-size: 10.5px; font-weight: 500; white-space: nowrap;
}
.chl__scene.is-disc { background: var(--gn-accent-soft); color: var(--os-primary); }
.chl__scene.is-comm { background: var(--dsw-static-green-100); color: var(--os-success); }
.chl__meta {
  display: flex; flex-wrap: wrap; gap: 6px 12px; font-size: 11.5px;
  color: var(--os-text-3); font-variant-numeric: tabular-nums;
}
.chl__id-chip { font-family: ui-monospace, monospace; color: var(--os-text-4); }
.chl__ops { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.chl__btn {
  height: 26px; padding: 0 9px; border: 1px solid var(--os-border); border-radius: 6px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 11.5px; cursor: pointer; white-space: nowrap;
}
.chl__btn:hover { border-color: var(--os-primary); color: var(--os-primary); }
.chl__btn--accent { border-color: color-mix(in srgb, var(--os-primary) 40%, transparent); color: var(--os-primary); }
.chl__btn--accent:hover { background: var(--gn-accent-soft); }
.chl__btn--danger:hover { border-color: var(--os-danger); color: var(--os-danger); }
.chl__pager {
  display: flex; align-items: center; justify-content: center; gap: 10px;
  padding-top: 6px; border-top: 1px solid var(--os-border-soft);
  font-size: 12px; color: var(--os-text-3);
}
.chl__pager button {
  height: 26px; padding: 0 10px; border: 1px solid var(--os-border); border-radius: 6px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 11.5px; cursor: pointer;
}
.chl__pager button:hover:not(:disabled) { border-color: var(--os-primary); color: var(--os-primary); }
.chl__pager button:disabled { opacity: 0.45; cursor: not-allowed; }
@keyframes chl-shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
</style>
