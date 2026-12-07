import { cleanAndDedupeCandidates } from './layer1-clean.js'
import { scoreCandidates } from './layer2-score.js'
import { runLayer3Flash, type CachedBriefEntry, type FlashLlm } from './layer3-flash.js'
import type { RawGlobalCandidate, TriagedHotItem } from './types.js'

export type TriagePipelineOptions = {
  llm?: FlashLlm
  existingBriefs?: Map<string, CachedBriefEntry>
  useLlm?: boolean
  fetchedAt?: string
  now?: number
  signal?: AbortSignal
  onRuleTriageDone?: (info: { items: TriagedHotItem[]; droppedCount: number }) => void
  onFlashBatchStart?: (info: { batchIndex: number; batchTotal: number; count: number }) => void
  onFlashBatchDone?: (info: { batchIndex: number; batchTotal: number; updated: TriagedHotItem[] }) => void
}

export type TriagePipelineResult = {
  items: TriagedHotItem[]
  kept: TriagedHotItem[]
  dropped: TriagedHotItem[]
  flashUsed: boolean
}

function sortKeptItems(items: TriagedHotItem[]): TriagedHotItem[] {
  return [...items].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    const timeA = a.publishedAt ? Date.parse(a.publishedAt) : 0
    const timeB = b.publishedAt ? Date.parse(b.publishedAt) : 0
    return (Number.isFinite(timeB) ? timeB : 0) - (Number.isFinite(timeA) ? timeA : 0)
  })
}

/**
 * 外网热点三层可解释筛选总管线：
 * Layer 1（清洗去重与硬噪声剔除） -> Layer 2（白盒领域打分与时效衰减） -> Layer 3（Flash 语义复筛与中文速览）。
 */
export async function runTriagePipeline(
  candidates: RawGlobalCandidate[],
  options: TriagePipelineOptions = {}
): Promise<TriagePipelineResult> {
  const fetchedAt = options.fetchedAt ?? new Date().toISOString()
  const cleaned = cleanAndDedupeCandidates(candidates, fetchedAt)
  const scored = scoreCandidates(cleaned.passed, options.now)

  const { items: afterFlash, flashUsed } = await runLayer3Flash(scored, {
    llm: options.llm,
    existingBriefs: options.existingBriefs,
    useLlm: options.useLlm,
    signal: options.signal,
    ...(options.onRuleTriageDone
      ? {
          onReadyBeforeLlm: (readyItems) =>
            options.onRuleTriageDone?.({
              items: sortKeptItems(readyItems),
              droppedCount:
                cleaned.dropped.length +
                readyItems.filter((item) => item.triageStatus === 'dropped').length
            })
        }
      : {}),
    ...(options.onFlashBatchStart ? { onBatchStart: options.onFlashBatchStart } : {}),
    ...(options.onFlashBatchDone ? { onBatchDone: options.onFlashBatchDone } : {})
  })

  const kept = sortKeptItems(afterFlash.filter((item) => item.triageStatus === 'kept'))
  const dropped = [
    ...cleaned.dropped,
    ...afterFlash.filter((item) => item.triageStatus === 'dropped')
  ]

  return {
    items: [...kept, ...dropped],
    kept,
    dropped,
    flashUsed
  }
}
