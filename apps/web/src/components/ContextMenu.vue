<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import OsIcon from './OsIcon.vue'

export type ContextMenuItem = {
  id: string
  label: string
  icon?: string
  danger?: boolean
}

const props = defineProps<{
  open: boolean
  x: number
  y: number
  items: ContextMenuItem[]
}>()

const emit = defineEmits<{
  (event: 'select', id: string): void
  (event: 'close'): void
}>()

const MENU_WIDTH = 172

const menuStyle = computed(() => {
  const estHeight = Math.max(44, props.items.length * 36 + 10)
  const left = Math.max(8, Math.min(props.x, window.innerWidth - MENU_WIDTH - 8))
  const top = Math.max(8, Math.min(props.y, window.innerHeight - estHeight - 8))
  return { left: `${left}px`, top: `${top}px`, width: `${MENU_WIDTH}px` }
})

function onWindowClick() {
  if (props.open) emit('close')
}

function onWindowKeydown(event: KeyboardEvent) {
  if (props.open && event.key === 'Escape') emit('close')
}

function onWindowScroll() {
  if (props.open) emit('close')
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
  <Teleport to="body">
    <div
      v-if="open"
      class="gn-ctx-menu"
      :style="menuStyle"
      role="menu"
      @click.stop
    >
      <button
        v-for="item in items"
        :key="item.id"
        type="button"
        class="gn-ctx-menu__item"
        :class="{ 'is-danger': item.danger }"
        role="menuitem"
        @click="emit('select', item.id)"
      >
        <OsIcon v-if="item.icon" :name="item.icon" :size="14" />
        <span>{{ item.label }}</span>
      </button>
    </div>
  </Teleport>
</template>

<style scoped>
.gn-ctx-menu {
  position: fixed;
  z-index: 80;
  padding: 4px;
  border: 1px solid var(--os-border);
  border-radius: 10px;
  background: var(--gn-card, #fff);
  box-shadow: 0 10px 26px rgba(60, 42, 24, 0.14);
}

.gn-ctx-menu__item {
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

.gn-ctx-menu__item:hover {
  background: var(--os-bg-hover);
  color: var(--os-text);
}

.gn-ctx-menu__item.is-danger {
  color: var(--os-danger);
}

.gn-ctx-menu__item.is-danger:hover {
  background: color-mix(in srgb, var(--os-danger) 8%, transparent);
}
</style>
