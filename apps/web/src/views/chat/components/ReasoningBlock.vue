<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import OsIcon from '@/components/OsIcon.vue'

const props = defineProps<{
  content: string
  secs: number | null
}>()

const userToggled = ref(false)
const expanded = ref(true)

const running = computed(() => props.secs === null)

watch(
  () => props.secs,
  (secs) => {
    if (secs !== null && !userToggled.value) {
      // 收口后稍等再折叠，避免与最后几个增量“打架”
      window.setTimeout(() => {
        if (!userToggled.value) expanded.value = false
      }, 320)
    }
  }
)

function toggle() {
  userToggled.value = true
  expanded.value = !expanded.value
}
</script>

<template>
  <div class="reasoning" :class="{ 'is-running': running, 'is-collapsed': !expanded }">
    <button class="reasoning__head" type="button" @click="toggle">
      <span class="reasoning__spark" :class="{ 'is-spinning': running }" aria-hidden="true">
        <OsIcon name="sparkle" :size="13" />
      </span>
      <span class="reasoning__title">
        <template v-if="running">深度思考中…</template>
        <template v-else>已深度思考 {{ secs }} 秒</template>
      </span>
      <span v-if="running" class="reasoning__live">实时</span>
      <span class="reasoning__caret" :class="{ 'is-open': expanded }" aria-hidden="true">
        <OsIcon name="chevron" :size="14" />
      </span>
    </button>

    <div v-if="expanded && content" class="reasoning__body">
      {{ content }}
    </div>
  </div>
</template>

<style scoped>
.reasoning {
  margin: 2px 0 10px;
  max-width: 100%;
}

.reasoning__head {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 0;
  border: none;
  background: transparent;
  color: var(--os-text-3);
  font-size: 12.5px;
  font-family: inherit;
  cursor: pointer;
  user-select: none;
}

.reasoning__head:hover {
  color: var(--os-text-2);
}

.reasoning__spark {
  display: inline-flex;
  color: var(--os-text-4);
}

.reasoning__spark.is-spinning {
  animation: spark-spin 2.4s linear infinite;
  color: var(--os-accent);
}

.reasoning__live {
  padding: 0 6px;
  border-radius: 999px;
  background: var(--gn-accent-soft);
  color: var(--os-primary);
  font-size: 10.5px;
  line-height: 16px;
}

.reasoning__caret {
  display: inline-flex;
  color: var(--os-text-4);
  transition: transform var(--ds-duration-fast) var(--ds-ease-in-out);
}

.reasoning__caret.is-open {
  transform: rotate(90deg);
}

.reasoning__body {
  margin: 6px 0 0;
  padding: 0 0 0 18px;
  max-height: 320px;
  overflow-y: auto;
  color: var(--os-text-3);
  font-size: 12.5px;
  line-height: 1.7;
  white-space: pre-wrap;
  word-break: break-word;
  border-left: 1px solid var(--os-border-soft);
}

@keyframes spark-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
