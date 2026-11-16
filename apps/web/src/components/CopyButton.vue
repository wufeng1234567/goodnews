<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import OsIcon from './OsIcon.vue'

const props = withDefaults(
  defineProps<{
    text: string
    label?: string
  }>(),
  { label: '复制' }
)

const copied = ref(false)
let timer: ReturnType<typeof setTimeout> | null = null

async function copy() {
  if (!props.text) return
  try {
    await navigator.clipboard.writeText(props.text)
    copied.value = true
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      copied.value = false
      timer = null
    }, 2000)
  } catch {
    copied.value = false
  }
}

onBeforeUnmount(() => {
  if (timer) clearTimeout(timer)
})
</script>

<template>
  <button type="button" class="copy-btn" :title="label" @click="copy">
    <OsIcon name="copy" :size="13" />
    <span class="copy-btn__label">{{ copied ? '已复制' : label }}</span>
  </button>
</template>

<style scoped>
.copy-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 3px 7px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--os-text-4);
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
  transition:
    background-color 0.2s ease,
    color 0.2s ease;
}

.copy-btn:hover {
  background: var(--os-bg-hover);
  color: var(--os-text-2);
}

.copy-btn__label {
  margin-left: 3px;
}
</style>