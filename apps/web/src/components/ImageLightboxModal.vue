<script setup lang="ts">
import { computed, onBeforeUnmount, watch } from 'vue'
import { safeHttpUrl, toMediaProxyUrl } from '@/api/intel'

const props = defineProps<{
  images: string[]
  modelValue: number
}>()

const emit = defineEmits<{
  'update:modelValue': [index: number]
  close: []
}>()

const isOpen = computed(() => props.images.length > 0)
const currentIndex = computed(() =>
  Math.min(Math.max(0, props.modelValue), Math.max(0, props.images.length - 1))
)
const activeUrl = computed(() => props.images[currentIndex.value] ?? '')

function step(delta: number) {
  const total = props.images.length
  if (total <= 1) return
  emit('update:modelValue', (currentIndex.value + delta + total) % total)
}

function handleKeydown(event: KeyboardEvent) {
  if (!isOpen.value) return
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('close')
  } else if (event.key === 'ArrowLeft' && props.images.length > 1) {
    event.preventDefault()
    step(-1)
  } else if (event.key === 'ArrowRight' && props.images.length > 1) {
    event.preventDefault()
    step(1)
  }
}

watch(
  isOpen,
  (open) => {
    if (typeof window === 'undefined') return
    if (open) window.addEventListener('keydown', handleKeydown, true)
    else window.removeEventListener('keydown', handleKeydown, true)
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', handleKeydown, true)
  }
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="isOpen"
      class="gn-lb"
      role="dialog"
      aria-modal="true"
      aria-label="原图预览"
      @click.self="emit('close')"
    >
      <div class="gn-lb__bar">
        <span class="gn-lb__counter">{{ currentIndex + 1 }} / {{ images.length }}</span>
        <div class="gn-lb__ops">
          <a
            v-if="safeHttpUrl(activeUrl)"
            :href="safeHttpUrl(activeUrl)"
            target="_blank"
            rel="noopener noreferrer"
            class="gn-lb__btn"
          >
            原图 ↗
          </a>
          <button type="button" class="gn-lb__btn" aria-label="关闭预览" @click="emit('close')">
            关闭
          </button>
        </div>
      </div>

      <div class="gn-lb__stage" @click.self="emit('close')">
        <button
          v-if="images.length > 1"
          type="button"
          class="gn-lb__nav gn-lb__nav--prev"
          aria-label="上一张"
          @click="step(-1)"
        >
          ‹
        </button>
        <img
          :src="toMediaProxyUrl(activeUrl)"
          :alt="`预览图 ${currentIndex + 1}`"
          class="gn-lb__img"
        />
        <button
          v-if="images.length > 1"
          type="button"
          class="gn-lb__nav gn-lb__nav--next"
          aria-label="下一张"
          @click="step(1)"
        >
          ›
        </button>
      </div>

      <div v-if="images.length > 1" class="gn-lb__strip">
        <button
          v-for="(thumbUrl, idx) in images"
          :key="thumbUrl"
          type="button"
          class="gn-lb__thumb"
          :class="{ 'is-active': idx === currentIndex }"
          @click="emit('update:modelValue', idx)"
        >
          <img :src="toMediaProxyUrl(thumbUrl)" :alt="`缩略图 ${idx + 1}`" />
        </button>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.gn-lb {
  position: fixed;
  inset: 0;
  z-index: 1200;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  background: rgba(12, 14, 18, 0.86);
  backdrop-filter: blur(4px);
  padding: 14px 18px;
}
.gn-lb__bar {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  color: #f3f4f6;
  font-size: 12.5px;
}
.gn-lb__counter {
  font-variant-numeric: tabular-nums;
  opacity: 0.85;
}
.gn-lb__ops {
  display: flex;
  align-items: center;
  gap: 8px;
}
.gn-lb__btn {
  padding: 4px 10px;
  border: 1px solid rgba(255, 255, 255, 0.22);
  border-radius: 7px;
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
  font-size: 12px;
  text-decoration: none;
  cursor: pointer;
}
.gn-lb__btn:hover {
  background: rgba(255, 255, 255, 0.2);
}
.gn-lb__stage {
  flex: 1;
  min-height: 0;
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 12px 44px;
}
.gn-lb__img {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  border-radius: 6px;
  box-shadow: 0 12px 36px rgba(0, 0, 0, 0.45);
}
.gn-lb__nav {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  width: 36px;
  height: 48px;
  border: none;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.14);
  color: #fff;
  font-size: 26px;
  line-height: 1;
  cursor: pointer;
}
.gn-lb__nav:hover {
  background: rgba(255, 255, 255, 0.28);
}
.gn-lb__nav--prev {
  left: 4px;
}
.gn-lb__nav--next {
  right: 4px;
}
.gn-lb__strip {
  flex: none;
  display: flex;
  justify-content: center;
  gap: 8px;
  padding-top: 8px;
  overflow-x: auto;
}
.gn-lb__thumb {
  width: 56px;
  height: 42px;
  padding: 0;
  border: 2px solid transparent;
  border-radius: 6px;
  overflow: hidden;
  background: rgba(255, 255, 255, 0.08);
  cursor: pointer;
  opacity: 0.6;
  flex: none;
}
.gn-lb__thumb.is-active {
  border-color: #fff;
  opacity: 1;
}
.gn-lb__thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
</style>
