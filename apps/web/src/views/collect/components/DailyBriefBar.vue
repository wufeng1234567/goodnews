<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import {
  getMonitorStatus,
  listMonitorBriefs,
  runMonitorNow,
  updateMonitorConfig,
  type MonitorBriefView,
  type MonitorStatusView
} from '@/api/monitor'
import { useBookmarks } from '@/composables/useBookmarks'
import { useItemInspector } from '@/composables/useItemInspector'

const EXPANDED_KEY = 'goodnews:monitor:expanded:v1'

const INTERVAL_OPTIONS = [
  { value: 30, label: '30 分钟' },
  { value: 60, label: '1 小时' },
  { value: 120, label: '2 小时' },
  { value: 240, label: '4 小时' },
  { value: 360, label: '6 小时' }
]

function readExpanded(): boolean {
  try {
    return localStorage.getItem(EXPANDED_KEY) === '1'
  } catch {
    return false
  }
}

const { ensureLoaded: ensureBookmarksLoaded, isBookmarked, toggleBookmark } = useBookmarks()
const { openInspect, isInspectingUrl } = useItemInspector()

const expanded = ref(readExpanded())
const settingsOpen = ref(false)
const loading = ref(false)
const running = ref(false)
const saving = ref(false)
const error = ref('')

const status = ref<MonitorStatusView | null>(null)
const briefs = ref<MonitorBriefView[]>([])
const selectedBriefId = ref<string>('')

const draft = reactive({
  enabled: false,
  intervalMinutes: 120,
  includeGlobal: true,
  includeDomestic: true,
  keywordsText: ''
})

watch(expanded, (val) => {
  try {
    localStorage.setItem(EXPANDED_KEY, val ? '1' : '0')
  } catch {
    // 忽略受限环境
  }
})

const activeBrief = computed<MonitorBriefView | null>(() => {
  if (briefs.value.length > 0) {
    return briefs.value.find((item) => item.id === selectedBriefId.value) ?? briefs.value[0] ?? null
  }
  return status.value?.latestBrief ?? null
})

const scheduleLabel = computed(() => {
  const cfg = status.value?.config
  if (!cfg?.enabled) return ''
  return cfg.intervalMinutes < 60
    ? `每 ${cfg.intervalMinutes} 分钟`
    : `每 ${Math.round((cfg.intervalMinutes / 60) * 10) / 10} 小时`
})

function syncDraft(view: MonitorStatusView) {
  draft.enabled = view.config.enabled
  draft.intervalMinutes = view.config.intervalMinutes
  draft.includeGlobal = view.config.includeGlobal
  draft.includeDomestic = view.config.includeDomestic
  draft.keywordsText = view.config.keywords.join(', ')
}

function formatTime(iso?: string | null): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

async function loadAll() {
  loading.value = true
  error.value = ''
  try {
    const [nextStatus, briefsRes] = await Promise.all([getMonitorStatus(), listMonitorBriefs(6)])
    status.value = nextStatus
    syncDraft(nextStatus)
    briefs.value = briefsRes.items
    if (briefsRes.items[0] && !selectedBriefId.value) {
      selectedBriefId.value = briefsRes.items[0].id
    }
  } catch (err) {
    error.value = err instanceof Error ? err.message : '加载巡检状态失败'
  } finally {
    loading.value = false
  }
}

async function handleRunNow() {
  if (running.value) return
  running.value = true
  error.value = ''
  try {
    const result = await runMonitorNow()
    status.value = result.status
    syncDraft(result.status)
    const briefsRes = await listMonitorBriefs(6)
    briefs.value = briefsRes.items
    selectedBriefId.value = result.brief.id
    expanded.value = true
  } catch (err) {
    error.value = err instanceof Error ? err.message : '巡检执行失败'
  } finally {
    running.value = false
  }
}

async function handleSaveConfig() {
  if (saving.value) return
  saving.value = true
  error.value = ''
  try {
    const keywords = draft.keywordsText
      .split(/[,，\n]/)
      .map((item) => item.trim())
      .filter(Boolean)
    const updated = await updateMonitorConfig({
      enabled: draft.enabled,
      intervalMinutes: Number(draft.intervalMinutes) || 120,
      includeGlobal: draft.includeGlobal,
      includeDomestic: draft.includeDomestic,
      keywords
    })
    status.value = updated
    syncDraft(updated)
    settingsOpen.value = false
  } catch (err) {
    error.value = err instanceof Error ? err.message : '保存巡检设置失败'
  } finally {
    saving.value = false
  }
}

onMounted(() => {
  void ensureBookmarksLoaded()
  void loadAll()
})
</script>

<template>
  <section class="brief-bar" aria-label="今日速览">
    <div class="brief-bar__head">
      <div class="brief-bar__summary">
        <strong class="brief-bar__title">今日速览</strong>
        <span
          v-if="activeBrief"
          class="brief-bar__pill"
          :class="{ 'is-new': activeBrief.newCount > 0 }"
        >
          {{ activeBrief.newCount > 0 ? `新增 ${activeBrief.newCount} 条` : '已更新' }}
        </span>
        <span v-else class="brief-bar__pill">未巡检</span>
        <span v-if="scheduleLabel" class="brief-bar__sched">{{ scheduleLabel }}</span>
        <span class="brief-bar__line">
          {{ activeBrief?.summary || (loading ? '加载速览状态…' : '点击巡检生成今日热点速览') }}
        </span>
      </div>

      <div class="brief-bar__actions">
        <button
          type="button"
          class="brief-btn brief-btn--primary"
          :disabled="running || status?.running"
          @click="handleRunNow"
        >
          {{ running || status?.running ? '巡检中…' : '立即巡检' }}
        </button>
        <button
          type="button"
          class="brief-btn"
          :class="{ 'is-active': settingsOpen }"
          @click="settingsOpen = !settingsOpen"
        >
          巡检设置
        </button>
        <button
          v-if="activeBrief"
          type="button"
          class="brief-btn"
          @click="expanded = !expanded"
        >
          {{ expanded ? '收起' : '展开' }}
        </button>
      </div>
    </div>

    <div v-if="settingsOpen" class="brief-settings">
      <label class="brief-check">
        <input v-model="draft.enabled" type="checkbox" />
        <span>后台定时巡检</span>
      </label>

      <select v-model.number="draft.intervalMinutes" class="brief-select" aria-label="巡检频率">
        <option v-for="opt in INTERVAL_OPTIONS" :key="opt.value" :value="opt.value">
          {{ opt.label }}
        </option>
      </select>

      <label class="brief-check">
        <input v-model="draft.includeGlobal" type="checkbox" />
        <span>外网源</span>
      </label>

      <label class="brief-check">
        <input v-model="draft.includeDomestic" type="checkbox" />
        <span>国内源</span>
      </label>

      <input
        v-model="draft.keywordsText"
        type="text"
        class="brief-input"
        placeholder="关注关键词（逗号分隔）"
      />

      <button type="button" class="brief-btn brief-btn--primary" :disabled="saving" @click="handleSaveConfig">
        {{ saving ? '保存中…' : '保存' }}
      </button>
    </div>

    <p v-if="error" class="brief-error">{{ error }}</p>

    <div v-if="expanded && activeBrief" class="brief-body">
      <div class="brief-body__meta">
        <span>{{ formatTime(activeBrief.createdAt) }} · {{ activeBrief.triggerType === 'schedule' ? '定时巡检' : '手动巡检' }}</span>
        <div v-if="briefs.length > 1" class="brief-history">
          <button
            v-for="item in briefs"
            :key="item.id"
            type="button"
            class="brief-chip"
            :class="{ 'is-active': item.id === activeBrief.id }"
            @click="selectedBriefId = item.id"
          >
            {{ formatTime(item.createdAt) }}
          </button>
        </div>
      </div>

      <p class="brief-body__summary">{{ activeBrief.summary }}</p>

      <ul v-if="activeBrief.highlights.length > 0" class="brief-list">
        <li v-for="item in activeBrief.highlights" :key="item.url" class="brief-item">
          <div class="brief-item__main">
            <div class="brief-item__top">
              <span v-if="item.isNew" class="brief-new-tag">新增</span>
              <span class="brief-src-tag">{{ item.sourceName }}</span>
              <a :href="item.url" target="_blank" rel="noopener noreferrer" class="brief-item__link">
                {{ item.zhBrief || item.title }}
              </a>
            </div>
            <p v-if="item.zhBrief && item.zhBrief !== item.title" class="brief-item__orig">
              {{ item.title }}
            </p>
          </div>

          <div class="brief-item__ops">
            <button
              type="button"
              class="brief-btn"
              :class="{ 'is-saved': isBookmarked(item.url) }"
              @click="
                void toggleBookmark({
                  url: item.url,
                  title: item.zhBrief || item.title,
                  summary: item.title,
                  sourceName: item.sourceName,
                  sourceType: 'monitor'
                })
              "
            >
              {{ isBookmarked(item.url) ? '已收藏' : '收藏' }}
            </button>
            <button
              type="button"
              class="brief-btn"
              :class="{ 'is-active': isInspectingUrl(item.url) }"
              title="就地查看 AI 定性、实操步骤与避坑"
              @click="
                void openInspect({
                  url: item.url,
                  title: item.title,
                  zhBrief: item.zhBrief,
                  sourceName: item.sourceName
                })
              "
            >
              鉴定
            </button>
          </div>
        </li>
      </ul>
    </div>
  </section>
</template>

<style scoped>
.brief-bar {
  margin-bottom: 12px;
  padding: 9px 12px;
  border: 1px solid var(--os-border);
  border-radius: 10px;
  background: var(--gn-card);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.brief-bar__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.brief-bar__summary {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  flex: 1 1 320px;
}
.brief-bar__title { font-size: 13px; color: var(--os-text); flex: none; }
.brief-bar__pill {
  flex: none;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 11px;
  background: var(--os-bg-subtle);
  color: var(--os-text-3);
}
.brief-bar__pill.is-new { background: var(--dsw-static-amber-100); color: var(--os-warn); font-weight: 500; }
.brief-bar__sched {
  flex: none;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 11px;
  border: 1px solid var(--os-border-soft);
  color: var(--os-text-3);
}
.brief-bar__line {
  font-size: 12.5px;
  color: var(--os-text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.brief-bar__actions { display: flex; align-items: center; gap: 6px; flex: none; }
.brief-btn {
  height: 26px;
  padding: 0 9px;
  border: 1px solid var(--os-border-soft);
  border-radius: 7px;
  background: var(--os-bg);
  color: var(--os-text-2);
  font-size: 12px;
  cursor: pointer;
}
.brief-btn:hover { border-color: var(--os-border); color: var(--os-text); }
.brief-btn:disabled { opacity: 0.55; cursor: not-allowed; }
.brief-btn--primary {
  border-color: transparent;
  background: var(--os-primary);
  color: #fff;
}
.brief-btn--primary:hover { color: #fff; opacity: 0.92; }
.brief-btn.is-active { background: var(--os-bg-subtle); border-color: var(--os-border); color: var(--os-text); }
.brief-btn.is-saved { border-color: transparent; background: var(--dsw-static-amber-100); color: var(--os-warn); }
.brief-settings {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  padding-top: 8px;
  border-top: 1px solid var(--os-border-soft);
  font-size: 12px;
  color: var(--os-text-2);
}
.brief-check { display: inline-flex; align-items: center; gap: 5px; cursor: pointer; }
.brief-select,
.brief-input {
  height: 26px;
  padding: 0 8px;
  border: 1px solid var(--os-border-soft);
  border-radius: 6px;
  background: var(--os-bg);
  color: var(--os-text);
  font-size: 12px;
  outline: none;
}
.brief-input { width: 170px; }
.brief-error { margin: 0; font-size: 12px; color: var(--os-danger); }
.brief-body {
  padding-top: 8px;
  border-top: 1px solid var(--os-border-soft);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.brief-body__meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 11.5px;
  color: var(--os-text-4);
}
.brief-history { display: flex; align-items: center; gap: 4px; }
.brief-chip {
  padding: 1px 7px;
  border: 1px solid var(--os-border-soft);
  border-radius: 999px;
  background: transparent;
  color: var(--os-text-3);
  font-size: 11px;
  cursor: pointer;
}
.brief-chip.is-active { background: var(--os-bg-subtle); color: var(--os-text); border-color: var(--os-border); }
.brief-body__summary { margin: 0; font-size: 12.5px; line-height: 1.55; color: var(--os-text-2); }
.brief-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.brief-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 6px 8px;
  border-radius: 8px;
  background: var(--os-bg);
}
.brief-item__main { min-width: 0; flex: 1; }
.brief-item__top { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.brief-new-tag {
  padding: 0 5px;
  border-radius: 4px;
  font-size: 10.5px;
  background: var(--dsw-static-amber-100);
  color: var(--os-warn);
  font-weight: 500;
}
.brief-src-tag {
  padding: 0 6px;
  border-radius: 4px;
  font-size: 11px;
  background: var(--os-bg-subtle);
  color: var(--os-text-3);
}
.brief-item__link {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--os-text);
  text-decoration: none;
}
.brief-item__link:hover { color: var(--os-primary); text-decoration: underline; }
.brief-item__orig {
  margin: 2px 0 0;
  font-size: 11.5px;
  color: var(--os-text-4);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.brief-item__ops { display: flex; align-items: center; gap: 5px; flex: none; }
</style>
