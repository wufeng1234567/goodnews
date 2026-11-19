<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import OsIcon from './OsIcon.vue'
import { deleteAgentSession, type AgentSession } from '@/api/resources'
import { confirmAction } from '@/composables/useDialog'

const props = defineProps<{
  sessions: AgentSession[]
  activeId: string | null
}>()

const emit = defineEmits<{
  (event: 'select', id: string): void
  (event: 'deleted', id: string): void
}>()

const searchOpen = ref(false)
const keyword = ref('')
const menu = ref<{ id: string; title: string; x: number; y: number } | null>(null)
const toast = ref('')

const MENU_WIDTH = 168
const MENU_HEIGHT = 84

const filtered = computed(() => {
  const q = keyword.value.trim().toLowerCase()
  if (!q) return props.sessions
  return props.sessions.filter((item) => item.title.toLowerCase().includes(q))
})

function formatTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getMonth() + 1}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function showToast(text: string) {
  toast.value = text
  window.setTimeout(() => {
    if (toast.value === text) toast.value = ''
  }, 1800)
}

function openMenu(item: AgentSession, event: MouseEvent) {
  const x = Math.min(event.clientX, window.innerWidth - MENU_WIDTH - 8)
  const y = Math.min(event.clientY, window.innerHeight - MENU_HEIGHT - 8)
  menu.value = { id: item.id, title: item.title, x, y }
}

function closeMenu() {
  menu.value = null
}

async function copySessionId() {
  const id = menu.value?.id
  if (!id) return
  closeMenu()

  try {
    await navigator.clipboard.writeText(id)
    showToast('会话 ID 已复制')
  } catch {
    window.prompt('复制失败，请手动复制会话 ID', id)
  }
}

async function removeSession() {
  const id = menu.value?.id
  if (!id) return
  closeMenu()

  const confirmed = await confirmAction({
    title: '删除会话',
    description: '删除后无法恢复，确定删除这个会话？',
    confirmText: '删除',
    tone: 'danger'
  })
  if (!confirmed) return

  try {
    await deleteAgentSession(id)
    emit('deleted', id)
    showToast('会话已删除')
  } catch (error) {
    showToast(error instanceof Error ? error.message : '删除失败')
  }
}

function onWindowClick() {
  if (menu.value) closeMenu()
}

function onWindowKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') closeMenu()
}

function onWindowScroll() {
  if (menu.value) closeMenu()
}

onMounted(() => {
  window.addEventListener('click', onWindowClick)
  window.addEventListener('keydown', onWindowKeydown)
  window.addEventListener('scroll', onWindowScroll, true)
})

onBeforeUnmount(() => {
  window.removeEventListener('click', onWindowClick)
  window.removeEventListener('keydown', onWindowKeydown)
  window.removeEventListener('scroll', onWindowScroll, true)
})
</script>

<template>
  <section class="sb-conv">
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
        :class="{ 'is-active': props.activeId === item.id }"
        :title="item.title"
        @click="emit('select', item.id)"
        @contextmenu.prevent="openMenu(item, $event)"
      >
        <span class="sb-conv__name">{{ item.title }}</span>
        <span class="sb-conv__meta">{{ formatTime(item.updated_at) }}</span>
      </button>

      <p v-if="filtered.length === 0" class="sb-conv__empty">
        还没有对话，点上方“新建对话”开始
      </p>
    </div>
  </section>

  <Teleport to="body">
    <div
      v-if="menu"
      class="sb-menu"
      :style="{ left: `${menu.x}px`, top: `${menu.y}px` }"
      role="menu"
      @click.stop
    >
      <button type="button" class="sb-menu__item" role="menuitem" @click="copySessionId">
        <OsIcon name="copy" :size="14" />
        <span>复制会话 ID</span>
      </button>
      <button type="button" class="sb-menu__item is-danger" role="menuitem" @click="removeSession">
        <OsIcon name="trash" :size="14" />
        <span>删除会话</span>
      </button>
    </div>
  </Teleport>

  <Teleport to="body">
    <p v-if="toast" class="sb-toast" role="status">{{ toast }}</p>
  </Teleport>
</template>

<style scoped>
.sb-conv {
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

.sb-menu {
  position: fixed;
  z-index: 60;
  width: 168px;
  padding: 4px;
  border: 1px solid var(--os-border);
  border-radius: 10px;
  background: var(--gn-card, #fff);
  box-shadow: 0 10px 26px rgba(60, 42, 24, 0.14);
}

.sb-menu__item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  height: 32px;
  padding: 0 9px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--os-text-2);
  font-family: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}

.sb-menu__item:hover {
  background: var(--os-bg-hover);
  color: var(--os-text);
}

.sb-menu__item.is-danger {
  color: var(--os-danger);
}

.sb-menu__item.is-danger:hover {
  background: color-mix(in srgb, var(--os-danger) 8%, transparent);
}

.sb-toast {
  position: fixed;
  left: 50%;
  bottom: 40px;
  z-index: 70;
  transform: translateX(-50%);
  margin: 0;
  padding: 7px 12px;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.72);
  color: #fff;
  font-size: 12.5px;
  pointer-events: none;
}
</style>