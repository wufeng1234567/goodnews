<script setup lang="ts">
defineProps<{
  title: string
  description?: string
}>()
</script>

<template>
  <div class="empty">
    <div class="empty__mark" aria-hidden="true">◌</div>
    <h2 class="empty__title">{{ title }}</h2>
    <p v-if="description" class="empty__desc">{{ description }}</p>
    <slot />
  </div>
</template>

<style scoped>
.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  padding: var(--space-10) var(--space-6);
  text-align: center;
  color: var(--color-text-secondary);
}

.empty__mark {
  font-size: 40px;
  color: var(--color-text-tertiary);
}

.empty__title {
  margin: 0;
  font-size: var(--font-lg);
  color: var(--color-text);
}

.empty__desc {
  margin: 0;
  font-size: var(--font-sm);
  max-width: 420px;
}
</style>
