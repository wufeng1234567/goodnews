<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = defineProps<{
  src: string
  alt?: string
  open: boolean
}>()

const emit = defineEmits<{
  (event: 'close'): void
}>()

const scale = ref(1)
const offset = ref({ x: 0, y: 0 })
const dragging = ref(false)
const start = ref({ x: 0, y: 0 })

function zoom(event: WheelEvent) {
  event.preventDefault()
  const next = scale.value * (event.deltaY < 0 ? 1.1 : 0.9)
  scale.value = Math.min(4, Math.max(0.5, Number(next.toFixed(2))))
}

function startDrag(event: PointerEvent) {
  dragging.value = true
  start.value = { x: event.clientX - offset.value.x, y: event.clientY - offset.value.y }
}

function moveDrag(event: PointerEvent) {
  if (!dragging.value) return
  offset.value = { x: event.clientX - start.value.x, y: event.clientY - start.value.y }
}

function endDrag() {
  dragging.value = false
}

function reset() {
  scale.value = 1
  offset.value = { x: 0, y: 0 }
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') emit('close')
}

watch(
  () => props.open,
  (open) => {
    if (open) reset()
  }
)

onMounted(() => document.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown))
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="preview" @click.self="emit('close')">
      <button type="button" class="preview__close" aria-label="关闭预览" @click="emit('close')">
        ✕
      </button>

      <img
        :src="src"
        :alt="alt ?? ''"
        class="preview__image"
        :class="{ 'is-dragging': dragging }"
        :style="{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})` }"
        @wheel="zoom"
        @pointerdown="startDrag"
        @pointermove="moveDrag"
        @pointerup="endDrag"
        @pointercancel="endDrag"
        @dblclick="reset"
      />

      <p class="preview__hint">滚轮缩放 · 拖拽移动 · 双击重置 · Esc 关闭</p>
    </div>
  </Teleport>
</template>

<style scoped>
.preview {
  position: fixed;
  inset: 0;
  z-index: 200;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgb(24 20 16 / 82%);
  overflow: hidden;
}

.preview__close {
  position: absolute;
  top: 18px;
  right: 20px;
  width: 34px;
  height: 34px;
  border: none;
  border-radius: 999px;
  background: rgb(255 255 255 / 14%);
  color: #fff;
  font-size: 15px;
  cursor: pointer;
}

.preview__close:hover {
  background: rgb(255 255 255 / 24%);
}

.preview__image {
  max-width: 86vw;
  max-height: 82vh;
  border-radius: 10px;
  cursor: grab;
  user-select: none;
  transition: transform 0.08s linear;
  touch-action: none;
}

.preview__image.is-dragging {
  cursor: grabbing;
  transition: none;
}

.preview__hint {
  position: absolute;
  bottom: 20px;
  margin: 0;
  color: rgb(255 255 255 / 62%);
  font-size: 12px;
}
</style>