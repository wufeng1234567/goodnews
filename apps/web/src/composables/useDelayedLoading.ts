import { onScopeDispose, readonly, ref, toValue, watch, type MaybeRefOrGetter, type Ref } from 'vue'

/**
 * 骨架屏防闪烁 Hook：
 * 本地 SQLite 接口通常在 5~40ms 内返回，若立即展示骨架屏会在切页/切筛选时造成刺眼单帧闪屏；
 * 仅当加载持续超过 `delayMs`（默认 180ms）时才显式展示骨架屏，加载结束立即关闭并清理定时器。
 */
export function useDelayedLoading(
  loading: MaybeRefOrGetter<boolean>,
  delayMs = 180
): Readonly<Ref<boolean>> {
  const visible = ref(false)
  let timer: ReturnType<typeof setTimeout> | null = null

  const clear = () => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }

  watch(
    () => Boolean(toValue(loading)),
    (active) => {
      clear()
      if (!active) {
        visible.value = false
        return
      }
      if (delayMs <= 0) {
        visible.value = true
        return
      }
      timer = setTimeout(() => {
        timer = null
        if (toValue(loading)) {
          visible.value = true
        }
      }, delayMs)
    },
    { immediate: true }
  )

  onScopeDispose(clear)

  return readonly(visible)
}
