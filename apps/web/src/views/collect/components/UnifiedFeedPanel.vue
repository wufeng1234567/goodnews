<script setup lang="ts">
import DomesticFeedPanel from './DomesticFeedPanel.vue'
import GlobalHotPanel from './GlobalHotPanel.vue'

defineProps<{
  region: 'overseas' | 'domestic'
}>()

const emit = defineEmits<{
  (event: 'update:region', value: 'overseas' | 'domestic'): void
}>()
</script>

<template>
  <KeepAlive>
    <GlobalHotPanel v-if="region === 'overseas'">
      <template #region-switch>
        <div class="uf-seg" role="tablist" aria-label="订阅区域">
          <button
            type="button"
            class="is-active"
            @click="emit('update:region', 'overseas')"
          >
            海外
          </button>
          <button type="button" @click="emit('update:region', 'domestic')">国内</button>
        </div>
      </template>
    </GlobalHotPanel>

    <DomesticFeedPanel v-else>
      <template #region-switch>
        <div class="uf-seg" role="tablist" aria-label="订阅区域">
          <button type="button" @click="emit('update:region', 'overseas')">海外</button>
          <button
            type="button"
            class="is-active"
            @click="emit('update:region', 'domestic')"
          >
            国内
          </button>
        </div>
      </template>
    </DomesticFeedPanel>
  </KeepAlive>
</template>

<style scoped>
.uf-seg {
  display: inline-flex; padding: 2px; border-radius: 8px;
  background: var(--os-bg-subtle); border: 1px solid var(--os-border-soft);
}
.uf-seg button {
  height: 26px; padding: 0 11px; border: none; border-radius: 6px;
  background: transparent; color: var(--os-text-3); font-size: 12.5px; cursor: pointer; white-space: nowrap;
}
.uf-seg button.is-active { background: var(--gn-card); color: var(--os-text); font-weight: 600; }
</style>
