<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  createExport,
  downloadUrl,
  getExport,
  type ExportField,
  type ExportFilter,
  type ExportFormat
} from '@/api/resources'

const FIELDS_STORAGE_KEY = 'goodnews:collect:export:fields:v1'
const FORMAT_STORAGE_KEY = 'goodnews:collect:export:format:v1'

const DEFAULT_FIELDS: ExportField[] = [
  'depth',
  'authorName',
  'authorUid',
  'ipLocation',
  'authorMeta',
  'text',
  'likeCount',
  'replyCount',
  'publishedAt'
]

const FORMAT_OPTIONS: Array<{ id: ExportFormat; label: string }> = [
  { id: 'xlsx', label: 'Excel (.xlsx)' },
  { id: 'csv', label: 'CSV (.csv)' },
  { id: 'json', label: 'JSON (.json)' },
  { id: 'md', label: 'Markdown (.md)' },
  { id: 'txt', label: 'TXT (.txt)' }
]

const FIELD_OPTIONS: Array<{ id: ExportField; label: string }> = [
  { id: 'text', label: '评论正文' },
  { id: 'images', label: '评论图片' },
  { id: 'authorName', label: '评论者昵称' },
  { id: 'authorUid', label: '用户 UID' },
  { id: 'authorUrl', label: '用户主页' },
  { id: 'ipLocation', label: 'IP 属地' },
  { id: 'authorMeta', label: '等级/规格标签' },
  { id: 'likeCount', label: '点赞数' },
  { id: 'replyCount', label: '回复数' },
  { id: 'publishedAt', label: '发布时间' },
  { id: 'depth', label: '层级' },
  { id: 'platformCommentId', label: '评论 ID' },
  { id: 'parentPlatformCommentId', label: '父评论 ID' }
]

const props = defineProps<{
  recordId: string
  totalCount: number
  filteredCount: number
  activeFilter: ExportFilter
  disabled?: boolean
}>()

function loadSavedFields(): ExportField[] {
  try {
    const raw = localStorage.getItem(FIELDS_STORAGE_KEY)
    if (!raw) return [...DEFAULT_FIELDS]
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return [...DEFAULT_FIELDS]
    const valid = parsed.filter((f): f is ExportField =>
      FIELD_OPTIONS.some((opt) => opt.id === f)
    )
    return valid.length > 0 ? valid : [...DEFAULT_FIELDS]
  } catch {
    return [...DEFAULT_FIELDS]
  }
}

function loadSavedFormat(): ExportFormat {
  try {
    const raw = localStorage.getItem(FORMAT_STORAGE_KEY) as ExportFormat | null
    return FORMAT_OPTIONS.some((opt) => opt.id === raw) ? raw! : 'xlsx'
  } catch {
    return 'xlsx'
  }
}

const open = ref(false)
const rootRef = ref<HTMLElement | null>(null)
const format = ref<ExportFormat>(loadSavedFormat())
const scope = ref<'all' | 'filtered'>('all')
const selectedFields = ref<ExportField[]>(loadSavedFields())
const exporting = ref(false)
const exportTip = ref<string | null>(null)
let unmounted = false

const hasFilterActive = computed(
  () =>
    (props.activeFilter.level && props.activeFilter.level !== 'all') ||
    Boolean(props.activeFilter.q?.trim())
)

watch(hasFilterActive, (active) => {
  if (!active && scope.value === 'filtered') scope.value = 'all'
})

watch(format, (val) => {
  try {
    localStorage.setItem(FORMAT_STORAGE_KEY, val)
  } catch {
    // 忽略受限存储
  }
})

watch(
  selectedFields,
  (val) => {
    try {
      localStorage.setItem(FIELDS_STORAGE_KEY, JSON.stringify(val))
    } catch {
      // 忽略受限存储
    }
  },
  { deep: true }
)

function toggleField(field: ExportField) {
  const nextSet = new Set(selectedFields.value)
  if (nextSet.has(field)) {
    if (nextSet.size <= 1) return
    nextSet.delete(field)
  } else {
    nextSet.add(field)
  }
  selectedFields.value = FIELD_OPTIONS.map((f) => f.id).filter((id) => nextSet.has(id))
}

function triggerDownload(url: string) {
  const link = document.createElement('a')
  link.href = url
  link.download = ''
  link.rel = 'noopener'
  document.body.appendChild(link)
  link.click()
  link.remove()
}

function selectAllFields() {
  selectedFields.value = FIELD_OPTIONS.map((f) => f.id)
}

function resetFields() {
  selectedFields.value = [...DEFAULT_FIELDS]
}

async function runExport() {
  if (
    exporting.value ||
    !props.recordId ||
    props.totalCount === 0 ||
    (scope.value === 'filtered' && props.filteredCount === 0)
  ) {
    return
  }
  exporting.value = true
  exportTip.value = '正在生成文件…'
  try {
    const created = await createExport({
      targetType: 'content',
      targetId: props.recordId,
      format: format.value,
      fields: selectedFields.value,
      filter:
        scope.value === 'filtered'
          ? props.activeFilter
          : { ...(props.activeFilter.sort ? { sort: props.activeFilter.sort } : {}) }
    })
    for (let attempt = 0; attempt < 25; attempt += 1) {
      await new Promise((r) => setTimeout(r, 350))
      if (unmounted) return
      const view = await getExport(created.id)
      if (unmounted) return
      if (view.status === 'completed') {
        exportTip.value = '已生成，开始下载'
        triggerDownload(downloadUrl(created.id))
        return
      }
      if (view.status === 'failed') {
        exportTip.value = view.error ?? '导出失败'
        return
      }
    }
    if (!unmounted) exportTip.value = '导出超时，请稍后重试'
  } catch (cause) {
    if (!unmounted) exportTip.value = cause instanceof Error ? cause.message : '导出失败'
  } finally {
    if (!unmounted) exporting.value = false
  }
}

function onDocPointerDown(ev: MouseEvent) {
  if (open.value && rootRef.value && !rootRef.value.contains(ev.target as Node)) open.value = false
}

function onDocKeyDown(ev: KeyboardEvent) {
  if (ev.key === 'Escape' && open.value) open.value = false
}

onMounted(() => {
  window.addEventListener('pointerdown', onDocPointerDown)
  window.addEventListener('keydown', onDocKeyDown)
})

onBeforeUnmount(() => {
  unmounted = true
  window.removeEventListener('pointerdown', onDocPointerDown)
  window.removeEventListener('keydown', onDocKeyDown)
})
</script>

<template>
  <div ref="rootRef" class="ecp">
    <button
      type="button"
      class="ecp-trigger"
      :class="{ 'is-active': open }"
      :disabled="disabled || totalCount === 0"
      title="自由选择格式、数据范围与用户信息字段导出"
      @click="open = !open"
    >
      自由导出 ▾
    </button>

    <div v-if="open" class="ecp-panel" role="dialog" aria-label="自由导出原始评论">
      <div class="ecp-sec">
        <span class="ecp-label">导出格式</span>
        <div class="ecp-chips">
          <button
            v-for="opt in FORMAT_OPTIONS"
            :key="opt.id"
            type="button"
            class="ecp-chip"
            :class="{ 'is-active': format === opt.id }"
            @click="format = opt.id"
          >
            {{ opt.label }}
          </button>
        </div>
      </div>

      <div class="ecp-sec">
        <span class="ecp-label">导出范围</span>
        <div class="ecp-seg">
          <button
            type="button"
            class="ecp-seg__btn"
            :class="{ 'is-active': scope === 'all' }"
            @click="scope = 'all'"
          >
            全部 ({{ totalCount }})
          </button>
          <button
            type="button"
            class="ecp-seg__btn"
            :class="{ 'is-active': scope === 'filtered' }"
            :disabled="!hasFilterActive"
            @click="scope = 'filtered'"
          >
            当前筛选 ({{ filteredCount }})
          </button>
        </div>
      </div>

      <div class="ecp-sec">
        <div class="ecp-sec__head">
          <span class="ecp-label">包含字段（{{ selectedFields.length }}/{{ FIELD_OPTIONS.length }}）</span>
          <div class="ecp-mini-ops">
            <button type="button" @click="selectAllFields">全选</button>
            <button type="button" @click="resetFields">默认</button>
          </div>
        </div>
        <div class="ecp-fields">
          <label
            v-for="field in FIELD_OPTIONS"
            :key="field.id"
            class="ecp-check"
          >
            <input
              type="checkbox"
              :checked="selectedFields.includes(field.id)"
              @change="toggleField(field.id)"
            />
            <span>{{ field.label }}</span>
          </label>
        </div>
      </div>

      <div class="ecp-foot">
        <span v-if="exportTip" class="ecp-tip">{{ exportTip }}</span>
        <button
          type="button"
          class="ecp-submit"
          :disabled="exporting || totalCount === 0 || (scope === 'filtered' && filteredCount === 0)"
          @click="void runExport()"
        >
          {{ exporting ? '生成中…' : '立即生成并下载' }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ecp { position: relative; }
.ecp-trigger {
  height: 30px; padding: 0 11px; border: 1px solid color-mix(in srgb, var(--os-primary) 40%, transparent);
  border-radius: 7px; background: var(--gn-accent-soft); color: var(--os-primary);
  font-size: 12px; font-weight: 500; cursor: pointer; white-space: nowrap;
}
.ecp-trigger:hover:not(:disabled),
.ecp-trigger.is-active { background: var(--os-primary); color: #fff; }
.ecp-trigger:disabled { opacity: 0.45; cursor: not-allowed; }

.ecp-panel {
  position: absolute; right: 0; top: calc(100% + 6px); z-index: 35;
  width: min(360px, 90vw); padding: 12px; border: 1px solid var(--os-border); border-radius: 10px;
  background: var(--gn-card); box-shadow: 0 12px 30px rgba(15, 23, 42, 0.14);
  display: flex; flex-direction: column; gap: 11px;
}
.ecp-sec { display: flex; flex-direction: column; gap: 6px; }
.ecp-sec__head { display: flex; align-items: center; justify-content: space-between; }
.ecp-label { font-size: 11.5px; font-weight: 600; color: var(--os-text-2); }
.ecp-chips { display: flex; flex-wrap: wrap; gap: 5px; }
.ecp-chip {
  height: 25px; padding: 0 9px; border: 1px solid var(--os-border-soft); border-radius: 6px;
  background: var(--os-bg-subtle); color: var(--os-text-2); font-size: 11.5px; cursor: pointer;
}
.ecp-chip.is-active { border-color: transparent; background: var(--os-text); color: var(--gn-card); font-weight: 500; }
.ecp-seg { display: inline-flex; gap: 3px; padding: 2px; border-radius: 7px; background: var(--os-bg-subtle); align-self: flex-start; }
.ecp-seg__btn {
  height: 24px; padding: 0 10px; border: none; border-radius: 5px; background: transparent;
  color: var(--os-text-3); font-size: 11.5px; cursor: pointer;
}
.ecp-seg__btn.is-active { background: var(--gn-card); color: var(--os-text); font-weight: 500; }
.ecp-seg__btn:disabled { opacity: 0.45; cursor: not-allowed; }
.ecp-mini-ops { display: flex; gap: 8px; }
.ecp-mini-ops button { border: none; background: transparent; padding: 0; color: var(--os-primary); font-size: 11.5px; cursor: pointer; }
.ecp-fields { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 5px 6px; }
.ecp-check { display: inline-flex; align-items: center; gap: 4px; font-size: 11.5px; color: var(--os-text-2); cursor: pointer; white-space: nowrap; }
.ecp-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding-top: 6px; border-top: 1px solid var(--os-border-soft); }
.ecp-tip { font-size: 11.5px; color: var(--os-text-3); }
.ecp-submit {
  margin-left: auto; height: 29px; padding: 0 12px; border: none; border-radius: 7px;
  background: var(--os-primary); color: #fff; font-size: 12px; font-weight: 500; cursor: pointer; white-space: nowrap;
}
.ecp-submit:hover:not(:disabled) { background: var(--os-primary-hover); }
.ecp-submit:disabled { opacity: 0.5; cursor: not-allowed; }
</style>
