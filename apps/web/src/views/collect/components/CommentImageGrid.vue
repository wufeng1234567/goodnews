<script setup lang="ts">
import { computed } from 'vue'
import { toMediaProxyUrl } from '@/api/intel'

const props = defineProps<{
  images: string[]
  compact?: boolean
}>()

const emit = defineEmits<{
  preview: [images: string[], index: number]
}>()

const visibleImages = computed(() =>
  props.compact ? props.images.slice(0, 4) : props.images
)
const extraCount = computed(() =>
  props.compact && props.images.length > 4 ? props.images.length - 4 : 0
)
</script>

<template>
  <div v-if="images.length > 0" class="cig" :class="{ 'is-compact': compact }">
    <button
      v-for="(imgUrl, idx) in visibleImages"
      :key="`${idx}-${imgUrl}`"
      type="button"
      class="cig__btn"
      title="点击放大查看原图"
      @click="emit('preview', images, idx)"
    >
      <img :src="toMediaProxyUrl(imgUrl)" :alt="`评论配图 ${idx + 1}`" loading="lazy" />
      <span v-if="idx === visibleImages.length - 1 && extraCount > 0" class="cig__more">+{{ extraCount }}</span>
    </button>
  </div>
</template>

<style scoped>
.cig {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 2px;
}
.cig.is-compact {
  margin-top: 5px;
  gap: 4px;
}
.cig__btn {
  position: relative;
  width: 58px;
  height: 58px;
  padding: 0;
  border: 1px solid var(--os-border-soft);
  border-radius: 6px;
  background: var(--os-bg-subtle);
  overflow: hidden;
  cursor: zoom-in;
  flex: none;
  transition: border-color 0.14s ease, transform 0.14s ease;
}
.cig.is-compact .cig__btn {
  width: 36px;
  height: 36px;
  border-radius: 5px;
}
.cig__btn:hover {
  border-color: var(--os-primary);
  transform: translateY(-1px);
}
.cig__btn img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.cig__more {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  background: rgba(15, 23, 42, 0.56);
  color: #fff;
  font-size: 11px;
  font-weight: 600;
}
</style>
