<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { dialogState, settleDialog } from '@/composables/useDialog'

const TITLE_ID = 'app-dialog-title'

const cancelRef = ref<HTMLButtonElement | null>(null)
const confirmRef = ref<HTMLButtonElement | null>(null)

const options = computed(() => dialogState.options)
const isAlert = computed(() => options.value?.mode === 'alert')
const isDanger = computed(() => options.value?.tone === 'danger')

const confirmText = computed(
  () => options.value?.confirmText ?? (isAlert.value ? '知道了' : '确定')
)
const cancelText = computed(() => options.value?.cancelText ?? '取消')

function confirm() {
  settleDialog(true)
}

function cancel() {
  settleDialog(false)
}

function onKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  event.preventDefault()
  if (isAlert.value) confirm()
  else cancel()
}

function lockScroll(locked: boolean) {
  document.body.style.overflow = locked ? 'hidden' : ''
}

watch(
  () => dialogState.open,
  async (open) => {
    if (open) {
      lockScroll(true)
      window.addEventListener('keydown', onKeydown)
      await nextTick()
      // 危险操作默认聚焦取消，避免回车误删
      ;(isDanger.value ? cancelRef.value : confirmRef.value)?.focus()
      return
    }

    lockScroll(false)
    window.removeEventListener('keydown', onKeydown)
  }
)

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  lockScroll(false)
})
</script>

<template>
  <Teleport to="body">
    <Transition name="dialog">
      <div
        v-if="dialogState.open"
        class="dialog-mask"
        @click.self="isAlert ? confirm() : cancel()"
      >
        <div class="dialog" role="dialog" aria-modal="true" :aria-labelledby="TITLE_ID">
          <h2 :id="TITLE_ID" class="dialog__title">{{ options?.title }}</h2>
          <p v-if="options?.description" class="dialog__body">{{ options.description }}</p>

          <div class="dialog__actions">
            <button
              v-if="!isAlert"
              ref="cancelRef"
              type="button"
              class="dialog__btn"
              @click="cancel"
            >
              {{ cancelText }}
            </button>
            <button
              ref="confirmRef"
              type="button"
              class="dialog__btn is-primary"
              :class="{ 'is-danger': isDanger }"
              @click="confirm"
            >
              {{ confirmText }}
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.dialog-mask {
  position: fixed;
  inset: 0;
  z-index: 80;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(30, 24, 20, 0.42);
}

.dialog {
  width: min(420px, 100%);
  padding: 22px 24px 18px;
  border: 1px solid var(--os-border);
  border-radius: 14px;
  background: var(--gn-card, #fff);
  box-shadow: 0 24px 60px rgba(46, 32, 20, 0.22);
}

.dialog__title {
  margin: 0;
  color: var(--os-text);
  font-size: 15px;
  font-weight: 600;
  line-height: 1.4;
}

.dialog__body {
  margin: 10px 0 0;
  color: var(--os-text-3);
  font-size: 13px;
  line-height: 1.7;
  white-space: pre-wrap;
}

.dialog__actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 20px;
}

.dialog__btn {
  height: 32px;
  padding: 0 14px;
  border: 1px solid var(--os-border);
  border-radius: 8px;
  background: var(--gn-card);
  color: var(--os-text-2);
  font-family: inherit;
  font-size: 13px;
  cursor: pointer;
  transition:
    background-color 0.14s ease,
    color 0.14s ease,
    opacity 0.14s ease;
}

.dialog__btn:hover {
  background: var(--os-bg-hover);
  color: var(--os-text);
}

.dialog__btn:focus-visible {
  outline: 2px solid var(--os-accent, #b4552d);
  outline-offset: 2px;
}

.dialog__btn.is-primary {
  border-color: transparent;
  background: var(--os-text);
  color: var(--gn-card);
}

.dialog__btn.is-primary:hover {
  opacity: 0.88;
}

.dialog__btn.is-primary.is-danger {
  background: var(--os-danger);
  color: #fff;
}

.dialog-enter-active,
.dialog-leave-active {
  transition: opacity 0.16s ease;
}

.dialog-enter-from,
.dialog-leave-to {
  opacity: 0;
}

.dialog-enter-active .dialog,
.dialog-leave-active .dialog {
  transition: transform 0.16s ease;
}

.dialog-enter-from .dialog,
.dialog-leave-to .dialog {
  transform: translateY(6px) scale(0.99);
}
</style>