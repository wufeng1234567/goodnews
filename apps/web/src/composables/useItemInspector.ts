import { reactive, ref } from 'vue'
import type { Router } from 'vue-router'
import {
  INSPECT_VERDICT_LABELS,
  inspectItem,
  streamInspectItem,
  type InspectStep,
  type InspectVerdict,
  type ItemInspectionView
} from '@/api/inspect'
import { PENDING_CHAT_KEY } from './useDeepDive'
import { dismissReaderPane } from './useSourceReader'

export type InspectTarget = {
  url: string
  title: string
  zhBrief?: string | null
  summary?: string | null
  sourceName?: string | null
}

function cleanUrlKey(raw: string): string {
  try {
    const parsed = new URL(raw.trim())
    parsed.hash = ''
    for (const key of [...parsed.searchParams.keys()]) {
      if (/^(?:utm_|fbclid|gclid|ref|spm|vd_source)/i.test(key)) {
        parsed.searchParams.delete(key)
      }
    }
    return parsed.toString()
  } catch {
    return raw.trim()
  }
}

const isOpen = ref(false)
const target = ref<InspectTarget | null>(null)
const loading = ref(false)
const activeStep = ref<InspectStep>('page')
const progressMessage = ref('')
const error = ref<string | null>(null)
const current = ref<ItemInspectionView | null>(null)
const verdictCache = reactive<Record<string, InspectVerdict>>({})

let activeController: AbortController | null = null

export function dismissInspectPane(): void {
  activeController?.abort()
  activeController = null
  loading.value = false
  isOpen.value = false
}

export function useItemInspector() {
  async function openInspect(
    nextTarget: InspectTarget,
    opts?: { forceRefresh?: boolean }
  ): Promise<void> {
    const cleanUrl = nextTarget.url.trim()
    if (!cleanUrl) return

    dismissReaderPane()
    activeController?.abort()
    const controller = new AbortController()
    activeController = controller

    const displayTitle = (nextTarget.zhBrief || nextTarget.title).trim() || cleanUrl
    target.value = {
      ...nextTarget,
      url: cleanUrl,
      title: displayTitle
    }
    isOpen.value = true
    loading.value = true
    activeStep.value = 'page'
    progressMessage.value = '① 正在直读原文提取额度、参数与条款…'
    error.value = null
    if (opts?.forceRefresh) {
      current.value = null
    } else if (current.value && cleanUrlKey(current.value.url) !== cleanUrlKey(cleanUrl)) {
      current.value = null
    }

    const payload = {
      url: cleanUrl,
      title: displayTitle,
      ...(nextTarget.summary?.trim() ? { summary: nextTarget.summary.trim().slice(0, 2800) } : {}),
      ...(nextTarget.sourceName?.trim() ? { sourceName: nextTarget.sourceName.trim().slice(0, 100) } : {}),
      ...(opts?.forceRefresh ? { forceRefresh: true } : {})
    }

    let gotDone = false
    try {
      await streamInspectItem(payload, {
        signal: controller.signal,
        onEvent(event) {
          if (controller.signal.aborted) return
          if (event.type === 'progress') {
            activeStep.value = event.step
            progressMessage.value = event.message
            return
          }
          if (event.type === 'done') {
            gotDone = true
            current.value = event.item
            verdictCache[cleanUrlKey(event.item.url)] = event.item.verdict
            verdictCache[cleanUrlKey(cleanUrl)] = event.item.verdict
            return
          }
          if (event.type === 'error') {
            error.value = event.message
          }
        }
      })

      if (!gotDone && !error.value && !controller.signal.aborted) {
        const item = await inspectItem(payload)
        current.value = item
        verdictCache[cleanUrlKey(item.url)] = item.verdict
        verdictCache[cleanUrlKey(cleanUrl)] = item.verdict
      }
    } catch (cause) {
      if (cause instanceof Error && cause.name === 'AbortError') return
      error.value = cause instanceof Error ? cause.message : '内容鉴定失败'
    } finally {
      if (activeController === controller) {
        loading.value = false
        activeController = null
      }
    }
  }

  function openSavedInspection(item: ItemInspectionView): void {
    dismissReaderPane()
    activeController?.abort()
    activeController = null
    loading.value = false
    error.value = null
    target.value = {
      url: item.url,
      title: item.title,
      summary: item.summary,
      sourceName: item.sourceName
    }
    current.value = item
    verdictCache[cleanUrlKey(item.url)] = item.verdict
    isOpen.value = true
  }

  function closeInspect(): void {
    activeController?.abort()
    activeController = null
    loading.value = false
    isOpen.value = false
  }

  function isInspectingUrl(url: string): boolean {
    if (!isOpen.value || !target.value) return false
    return cleanUrlKey(target.value.url) === cleanUrlKey(url)
  }

  function cachedVerdict(url: string): InspectVerdict | null {
    return verdictCache[cleanUrlKey(url)] ?? null
  }

  async function inspectToChat(router: Router): Promise<void> {
    const t = target.value
    if (!t) return
    const item = current.value
    const lines = [
      '请结合刚才的鉴定线索继续深入排查并回答实操疑问：',
      `标题：${t.title}`,
      ...(t.sourceName ? [`来源：${t.sourceName}`] : []),
      `原文链接：${t.url}`
    ]
    if (item) {
      lines.push(`初筛定性：${INSPECT_VERDICT_LABELS[item.verdict]}（${item.verdictReason}）`)
      if (item.quotaAndPrice) lines.push(`额度/门槛：${item.quotaAndPrice}`)
      if (item.pitfalls.length > 0) lines.push(`已排查避坑点：${item.pitfalls.join('；')}`)
    } else if (t.summary) {
      lines.push(`摘要：${t.summary.slice(0, 600)}`)
    }
    sessionStorage.setItem(PENDING_CHAT_KEY, lines.join('\n'))
    closeInspect()
    await router.push({ path: '/', query: { run: '1' } })
  }

  return {
    isOpen,
    target,
    loading,
    activeStep,
    progressMessage,
    error,
    current,
    openInspect,
    openSavedInspection,
    closeInspect,
    isInspectingUrl,
    cachedVerdict,
    inspectToChat
  }
}
