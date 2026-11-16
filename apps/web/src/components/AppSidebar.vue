<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import OsIcon from './OsIcon.vue'
import { listAgentSessions, type AgentSession } from '@/api/resources'

const props = defineProps<{ collapsed: boolean }>()
const emit = defineEmits<{ (event: 'toggle'): void; (event: 'navigate'): void }>()

const route = useRoute()
const router = useRouter()
const sessions = ref<AgentSession[]>([])
const searchOpen = ref(false)
const keyword = ref('')
const activeSessionId = ref<string | null>(null)

const DEFAULT_WIDTH = 280
const MIN_WIDTH = 240
const MAX_WIDTH = 420
const WIDTH_KEY = 'gn_sidebar_width'

function clampWidth(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_WIDTH
  return Math.min(Math.max(value, MIN_WIDTH), MAX_WIDTH)
}

const width = ref(clampWidth(Number(localStorage.getItem(WIDTH_KEY)) || DEFAULT_WIDTH))
const resizing = ref(false)
const sidebarStyle = computed(() => ({ '--gn-sidebar-w': `${width.value}px` }))
let startX = 0
let startWidth = 0

function startResize(event: MouseEvent) {
  if (props.collapsed) return
  resizing.value = true
  startX = event.clientX
  startWidth = width.value
  document.addEventListener('mousemove', onResize, { passive: false })
  document.addEventListener('mouseup', stopResize)
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'
}

function onResize(event: MouseEvent) {
  if (!resizing.value) return
  event.preventDefault()
  width.value = clampWidth(startWidth + event.clientX - startX)
}

function stopResize() {
  if (!resizing.value) return
  resizing.value = false
  localStorage.setItem(WIDTH_KEY, String(width.value))
  document.removeEventListener('mousemove', onResize)
  document.removeEventListener('mouseup', stopResize)
  document.body.style.cursor = ''
  document.body.style.userSelect = ''
}

function resetWidth() {
  width.value = DEFAULT_WIDTH
  localStorage.setItem(WIDTH_KEY, String(DEFAULT_WIDTH))
}

const navItems = [
  { name: 'diagnose', path: '/diagnose', label: '可信度诊断', icon: 'shield' },
  { name: 'collect', path: '/collect', label: '手动采集', icon: 'inbox' },
  { name: 'history', path: '/history', label: '历史评价', icon: 'history' }
]

const filtered = computed(() => {
  const q = keyword.value.trim().toLowerCase()
  if (!q) return sessions.value
  return sessions.value.filter((item) => item.title.toLowerCase().includes(q))
})

async function loadSessions() {
  try {
    const result = await listAgentSessions()
    sessions.value = result.items
  } catch {
    sessions.value = []
  }
}

function newChat() {
  activeSessionId.value = null
  if (route.name !== 'chat') void router.push('/')
  window.dispatchEvent(new CustomEvent('goodnews:new-chat'))
  emit('navigate')
}

function go(path: string) {
  void router.push(path)
  emit('navigate')
}

function openSession(id: string) {
  activeSessionId.value = id
  void router.push('/')
  window.dispatchEvent(new CustomEvent('goodnews:switch-session', { detail: { id } }))
  emit('navigate')
}

function formatTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getMonth() + 1}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function onKeydown(event: KeyboardEvent) {
  if (!event.ctrlKey || !event.altKey) return
  if (event.key.toLowerCase() !== 'b') return
  const target = event.target as HTMLElement | null
  const tag = target?.tagName?.toLowerCase()
  if (tag === 'input' || tag === 'textarea') return
  event.preventDefault()
  emit('toggle')
}

onMounted(() => {
  void loadSessions()
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('goodnews:session-updated', loadSessions)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('goodnews:session-updated', loadSessions)
  stopResize()
})
</script>

<template>
  <aside
    class="os-sidebar"
    :class="{ 'is-collapsed': props.collapsed, 'is-resizing': resizing }"
    :style="sidebarStyle"
  >
    <div
      v-if="!props.collapsed"
      class="sb-resize-handle"
      title="拖动调整宽度，双击复位"
      @mousedown.stop="startResize"
      @dblclick.stop="resetWidth"
    />
    <div class="sb-head">
      <template v-if="!props.collapsed">
        <button class="sb-brand" type="button" title="回到智能对话" @click="newChat">
          <img class="sb-logo" src="/goodnews.ico" alt="goodnews" />
          <span class="sb-name">goodnews</span>
        </button>
        <button
          class="sb-toggle"
          type="button"
          aria-label="收起侧边栏"
          title="收起侧边栏（Ctrl + Alt + B）"
          @click="emit('toggle')"
        >
          <OsIcon name="panelClose" :size="17" />
        </button>
      </template>
      <template v-else>
        <button
          class="sb-toggle sb-rail-toggle"
          type="button"
          aria-label="展开侧边栏"
          title="展开侧边栏（Ctrl + Alt + B）"
          @click="emit('toggle')"
        >
          <OsIcon name="panel" :size="18" />
        </button>
      </template>
    </div>

    <button
      class="sb-new"
      type="button"
      :title="props.collapsed ? '新建对话' : ''"
      @click="newChat"
    >
      <OsIcon name="plus" :size="17" />
      <span v-if="!props.collapsed" class="sb-new__label">新建对话</span>
    </button>

    <div class="sb-scroll">
      <nav class="sb-features" aria-label="功能导航">
        <button
          v-for="item in navItems"
          :key="item.name"
          type="button"
          class="sb-item"
          :class="{ 'is-active': route.name === item.name }"
          :title="props.collapsed ? item.label : ''"
          @click="go(item.path)"
        >
          <span class="sb-ico"><OsIcon :name="item.icon" :size="18" /></span>
          <span v-if="!props.collapsed" class="sb-label">{{ item.label }}</span>
          <span v-if="props.collapsed && route.name === item.name" class="sb-pip" />
        </button>
      </nav>

      <section v-if="!props.collapsed" class="sb-conv">
        <div class="sb-conv__head">
          <span class="sb-conv__title">智能对话</span>
          <button
            type="button"
            class="sb-conv__icon"
            :class="{ 'is-on': searchOpen }"
            aria-label="搜索对话"
            @click="searchOpen = !searchOpen"
          >
            <OsIcon name="search" :size="15" />
          </button>
        </div>

        <div v-if="searchOpen" class="sb-conv__search">
          <input v-model="keyword" class="sb-search-input" placeholder="搜索对话标题" />
        </div>

        <div class="sb-conv__list">
          <button
            v-for="item in filtered"
            :key="item.id"
            type="button"
            class="sb-conv__item"
            :class="{ 'is-active': activeSessionId === item.id }"
            :title="item.title"
            @click="openSession(item.id)"
          >
            <span class="sb-conv__name">{{ item.title }}</span>
            <span class="sb-conv__meta">{{ formatTime(item.updated_at) }}</span>
          </button>

          <p v-if="filtered.length === 0" class="sb-conv__empty">
            还没有对话，点上方“新建对话”开始
          </p>
        </div>
      </section>
    </div>

    <div class="sb-foot">
      <button
        type="button"
        class="sb-item"
        :class="{ 'is-active': route.name === 'settings' }"
        :title="props.collapsed ? '设置' : ''"
        @click="go('/settings')"
      >
        <span class="sb-ico"><OsIcon name="settings" :size="18" /></span>
        <span v-if="!props.collapsed" class="sb-label">设置</span>
      </button>
      <p v-if="!props.collapsed" class="sb-status">
        <i class="sb-status__dot" />
        本机运行 · 127.0.0.1
      </p>
    </div>
  </aside>
</template>

<style scoped>
.os-sidebar {
  position: relative;
  width: var(--gn-sidebar-w, var(--os-sidebar-w));
  flex-shrink: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  padding: 6px 12px;
  background: var(--os-bg-sidebar);
  color: var(--os-text);
  font-size: 14px;
  overflow: hidden;
  transition:
    width var(--ds-duration-base) var(--ds-ease-in-out),
    padding var(--ds-duration-base) var(--ds-ease-in-out);
}

.os-sidebar.is-resizing {
  transition: none;
}

.sb-resize-handle {
  position: absolute;
  top: 0;
  right: 0;
  z-index: 6;
  width: 6px;
  height: 100%;
  cursor: col-resize;
}

.sb-resize-handle::after {
  content: '';
  position: absolute;
  top: 0;
  right: 2px;
  width: 2px;
  height: 100%;
  background: transparent;
  transition: background var(--ds-duration-fast) var(--ds-ease-in-out);
}

.sb-resize-handle:hover::after,
.is-resizing .sb-resize-handle::after {
  background: rgba(184, 66, 45, 0.32);
}

.os-sidebar.is-collapsed {
  width: var(--os-sidebar-w-collapsed);
  padding: 6px 10px;
}

.sb-head {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 60px;
  padding: 8px 0 8px 4px;
  margin-bottom: 4px;
  flex-shrink: 0;
}

.is-collapsed .sb-head {
  height: 44px;
  padding: 0;
  justify-content: center;
  margin-bottom: 10px;
}

.sb-brand {
  flex: 1;
  min-width: 0;
  display: inline-flex;
  align-items: center;
  gap: 9px;
  height: 34px;
  padding: 0;
  border: none;
  background: transparent;
  color: inherit;
  overflow: hidden;
}

.sb-logo {
  width: 26px;
  height: 26px;
  border-radius: 7px;
}

.sb-name {
  font-size: 17px;
  font-weight: 600;
  letter-spacing: 0.02em;
  white-space: nowrap;
}

.sb-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  flex: none;
  padding: 0;
  border: none;
  border-radius: var(--os-radius-sm);
  background: transparent;
  color: var(--os-text-3);
  transition:
    background-color var(--ds-duration-fast) var(--ds-ease-in-out),
    color var(--ds-duration-fast) var(--ds-ease-in-out);
}

.sb-toggle:hover {
  background: var(--os-bg-hover);
  color: var(--os-text);
}

.sb-rail-toggle {
  width: 36px;
  height: 36px;
  border-radius: 10px;
  color: var(--os-text-2);
}

.sb-new {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  width: 100%;
  height: 38px;
  margin: 0 0 10px;
  padding: 0 12px;
  box-sizing: border-box;
  flex-shrink: 0;
  border: 0.5px solid var(--os-border-strong);
  border-radius: 12px;
  background: var(--gn-card);
  color: var(--os-text);
  font-family: inherit;
  font-size: 14px;
  font-weight: 500;
  line-height: 1;
  cursor: pointer;
  transition: background-color var(--ds-duration-fast) var(--ds-ease-in-out);
}

.sb-new:hover {
  background: var(--dsw-static-neutral-bluish-75);
}

.is-collapsed .sb-new {
  width: 38px;
  padding: 0;
  border-color: transparent;
  background: transparent;
}

.is-collapsed .sb-new:hover {
  background: var(--os-bg-hover);
}

.sb-new__label {
  white-space: nowrap;
}

.sb-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  display: flex;
  flex-direction: column;
}

.sb-features {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: none;
}

.sb-item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 9px;
  flex: 1;
  min-width: 0;
  height: 36px;
  padding: 0 9px;
  border: none;
  border-radius: var(--os-radius);
  background: transparent;
  color: var(--os-text-2);
  font-size: 14px;
  text-align: left;
  transition:
    background-color var(--ds-duration-fast) var(--ds-ease-in-out),
    color var(--ds-duration-fast) var(--ds-ease-in-out);
}

.sb-item:hover {
  background: var(--os-bg-hover);
  color: var(--os-text);
}

.sb-item.is-active {
  background: var(--dsw-specific-sidebar-nav-item-active);
  color: var(--os-text);
  font-weight: 500;
}

.is-collapsed .sb-item {
  flex: none;
  width: 40px;
  height: 40px;
  padding: 0;
  justify-content: center;
}

.sb-ico {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  opacity: 0.9;
}

.sb-item.is-active .sb-ico {
  opacity: 1;
}

.sb-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sb-pip {
  position: absolute;
  left: 3px;
  top: 50%;
  width: 3px;
  height: 14px;
  margin-top: -7px;
  border-radius: 2px;
  background: var(--os-accent);
}

.sb-conv {
  flex: none;
  display: flex;
  flex-direction: column;
  margin-top: 16px;
  padding-bottom: 4px;
}

.sb-conv__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  height: 26px;
  padding: 0 4px 0 9px;
  flex-shrink: 0;
}

.sb-conv__title {
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.06em;
  color: var(--os-text-4);
  user-select: none;
}

.sb-conv__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--os-text-4);
}

.sb-conv__icon:hover,
.sb-conv__icon.is-on {
  background: var(--os-bg-hover);
  color: var(--os-text-2);
}

.sb-conv__search {
  padding: 2px 2px 6px;
}

.sb-search-input {
  width: 100%;
  height: 30px;
  padding: 0 9px;
  border: 1px solid var(--os-border);
  border-radius: var(--os-radius-sm);
  background: var(--gn-card);
  color: var(--os-text);
  font-size: 13px;
  outline: none;
}

.sb-search-input:focus {
  border-color: var(--dsw-static-neutral-bluish-400);
}

.sb-conv__list {
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 2px 2px 4px;
}

.sb-conv__item {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  padding: 7px 9px;
  border: none;
  border-radius: var(--os-radius-sm);
  background: transparent;
  color: var(--os-text-2);
  text-align: left;
  transition:
    background-color var(--ds-duration-fast) var(--ds-ease-in-out),
    color var(--ds-duration-fast) var(--ds-ease-in-out);
}

.sb-conv__item:hover {
  background: var(--os-bg-hover);
  color: var(--os-text);
}

.sb-conv__item.is-active {
  background: var(--os-bg-active);
}

.sb-conv__name {
  font-size: 13px;
  line-height: 1.4;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sb-conv__meta {
  font-size: 11px;
  line-height: 1.3;
  color: var(--os-text-4);
}

.sb-conv__empty {
  margin: 10px 4px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--os-text-4);
}

.sb-foot {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding-top: 8px;
  margin-top: 6px;
}

.is-collapsed .sb-foot {
  align-items: center;
}

.sb-status {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 4px 0 0;
  padding: 0 9px;
  font-size: 11px;
  color: var(--os-text-4);
}

.sb-status__dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--os-success);
}

@media (max-width: 900px) {
  .os-sidebar {
    width: min(86vw, 320px);
  }

  .sb-resize-handle {
    display: none;
  }
}
</style>
