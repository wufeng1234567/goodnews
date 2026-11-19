<script setup lang="ts">
import { computed, ref } from 'vue'
import CopyButton from '@/components/CopyButton.vue'
import type { DiagnosisPoint } from '@/api/resources'
import PointCard from './PointCard.vue'

const props = defineProps<{
  points: DiagnosisPoint[]
  feedback: Record<string, 'confirmed' | 'false_positive'>
}>()

const emit = defineEmits<{
  (event: 'feedback', pointId: string, verdict: 'confirmed' | 'false_positive'): void
}>()

const showAll = ref(false)

const visiblePoints = computed(() =>
  showAll.value ? props.points : props.points.slice(0, 5)
)

const hiddenCount = computed(() => Math.max(0, props.points.length - 5))

const copyText = computed(() =>
  props.points.map((point) => `${point.summary}\n${point.sourceName} ${point.url}`).join('\n\n')
)
</script>

<template>
  <section class="block">
    <div class="block__head">
      <h3>要点卡片（{{ points.length }}）</h3>
      <CopyButton :text="copyText" label="复制要点" />
    </div>

    <p v-if="points.length === 0" class="muted">这次没有找到可以展示的要点。</p>

    <PointCard
      v-for="point in visiblePoints"
      :key="point.id"
      :point="point"
      :feedback="feedback[point.id]"
      @feedback="(verdict) => emit('feedback', point.id, verdict)"
    />

    <button
      v-if="hiddenCount > 0 && !showAll"
      type="button"
      class="more-btn"
      @click="showAll = true"
    >
      查看更多 {{ hiddenCount }} 条
    </button>
  </section>
</template>

<style scoped>
.block {
  margin-top: 18px;
}

.block__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}

.block__head h3 {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--os-text-2);
}

.muted {
  margin: 0;
  color: var(--os-text-4);
  font-size: 12px;
  line-height: 1.6;
}

.more-btn {
  margin-top: 10px;
  padding: 6px 12px;
  border: 1px solid var(--os-border);
  border-radius: var(--os-radius-sm);
  background: transparent;
  color: var(--os-text-3);
  font-size: 12px;
  cursor: pointer;
}
</style>