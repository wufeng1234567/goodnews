import { effectScope, nextTick, ref, type Ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useDelayedLoading } from '../src/composables/useDelayedLoading'

describe('useDelayedLoading', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('suppresses skeleton flash when fast local requests finish within delayMs', async () => {
    const scope = effectScope()
    const loading = ref(false)
    let visible: Readonly<Ref<boolean>> | undefined

    scope.run(() => {
      visible = useDelayedLoading(loading, 180)
    })

    loading.value = true
    await nextTick()
    expect(visible?.value).toBe(false)

    vi.advanceTimersByTime(60)
    loading.value = false
    await nextTick()

    vi.advanceTimersByTime(300)
    expect(visible?.value).toBe(false)

    scope.stop()
  })

  it('reveals skeleton once loading exceeds delayMs and hides immediately on finish', async () => {
    const scope = effectScope()
    const loading = ref(true)
    let visible: Readonly<Ref<boolean>> | undefined

    scope.run(() => {
      visible = useDelayedLoading(loading, 180)
    })

    expect(visible?.value).toBe(false)
    vi.advanceTimersByTime(179)
    expect(visible?.value).toBe(false)

    vi.advanceTimersByTime(1)
    expect(visible?.value).toBe(true)

    loading.value = false
    await nextTick()
    expect(visible?.value).toBe(false)

    scope.stop()
  })
})
