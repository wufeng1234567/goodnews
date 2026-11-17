<script setup lang="ts">
import { ref } from 'vue'
import OsIcon from './OsIcon.vue'

const props = withDefaults(
  defineProps<{
    title: string
    subtitle?: string
    defaultOpen?: boolean
  }>(),
  { defaultOpen: true }
)

const open = ref(props.defaultOpen)

function toggle() {
  open.value = !open.value
}
</script>

<template>
  <section class="fold-card" :class="{ 'is-collapsed': !open }">
    <header class="fold-card__head" @click="toggle">
      <div class="fold-card__titles">
        <h3>{{ title }}</h3>
        <p v-if="subtitle">{{ subtitle }}</p>
      </div>

      <div class="fold-card__tools">
        <slot name="actions" />
        <button
          type="button"
          class="fold-card__toggle"
          :aria-expanded="open"
          @click.stop="toggle"
        >
          <OsIcon name="chevron" :size="14" :class="{ 'is-open': open }" />
          <span>{{ open ? '收起' : '展开' }}</span>
        </button>
      </div>
    </header>

    <div v-show="open" class="fold-card__body">
      <slot />
    </div>
  </section>
</template>

<style scoped>
.fold-card {
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
}

.fold-card__head {
  position: sticky;
  top: 0;
  z-index: 8;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 16px;
  border-radius: var(--radius-md) var(--radius-md) 0 0;
  border-bottom: 1px solid transparent;
  background: color-mix(in srgb, var(--color-surface) 92%, transparent);
  backdrop-filter: blur(10px);
  cursor: pointer;
}

.fold-card:not(.is-collapsed) .fold-card__head {
  border-bottom-color: var(--color-border);
}

.fold-card.is-collapsed .fold-card__head {
  border-radius: var(--radius-md);
}

.fold-card__titles {
  min-width: 0;
}

.fold-card__titles h3 {
  margin: 0;
  font-size: var(--font-md);
  font-weight: 600;
  color: var(--color-text);
}

.fold-card__titles p {
  margin: 2px 0 0;
  color: var(--color-text-tertiary);
  font-size: var(--font-xs);
}

.fold-card__tools {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
}

.fold-card__toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 9px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  background: var(--color-surface);
  color: var(--color-text-secondary);
  font-size: 11.5px;
  line-height: 1.4;
  cursor: pointer;
  transition:
    border-color 0.16s ease,
    color 0.16s ease;
}

.fold-card__toggle:hover {
  border-color: var(--color-primary);
  color: var(--color-primary);
}

.fold-card__toggle :deep(svg) {
  transition: transform 0.18s ease;
}

.fold-card__toggle :deep(svg.is-open) {
  transform: rotate(90deg);
}

.fold-card__body {
  padding: 0 16px 16px;
}
</style>