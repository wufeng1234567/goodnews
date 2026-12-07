import { extractJson } from '../../diagnosis/parser.js'
import type { LlmClient } from '../../llm/client.js'
import type { HotCategory, TriageMethod, TriageStatus, TriagedHotItem } from './types.js'

const MAX_FLASH_CANDIDATES = 32
const BATCH_SIZE = 16
const BATCH_TIMEOUT_MS = 30_000
const VALID_CATEGORIES = new Set<HotCategory>(['ai', 'tech', 'politics', 'other'])

export type FlashLlm = Pick<LlmClient, 'hasApiKey' | 'complete'>

export type CachedBriefEntry = {
  zhBrief: string | null
  category: HotCategory
  triageStatus?: TriageStatus
  triageMethod?: TriageMethod
  dropReason?: string | null
}

export type Layer3FlashOptions = {
  llm?: FlashLlm
  existingBriefs?: Map<string, CachedBriefEntry>
  useLlm?: boolean
  signal?: AbortSignal
  onReadyBeforeLlm?: (items: TriagedHotItem[]) => void
  onBatchStart?: (info: { batchIndex: number; batchTotal: number; count: number }) => void
  onBatchDone?: (info: { batchIndex: number; batchTotal: number; updated: TriagedHotItem[] }) => void
}

const SYSTEM_PROMPT = `You are a strict editor for a Chinese global tech and geopolitics briefing tool.
For each numbered item ([index] source | hint | title | summary), do three things:
1. Decide "keep": true if it is substantive news, research, product release, policy, or notable technical/political discussion; false ONLY if it is clickbait without real substance, NSFW/meme noise, spam, or completely outside AI, tech, and world politics.
2. Assign "cat": one of "ai", "tech", "politics", "other".
3. Write "brief": an objective 25-45 Chinese character summary strictly based ONLY on the given title and summary. Never invent facts, numbers, or conclusions not present in the input. Never use ASCII double quotes (") inside brief or reason values; use Chinese corner quotes 「」 or single quotes instead.

Output strict JSON only, no markdown fences, no commentary:
{"items":[{"i":0,"keep":true,"cat":"ai","brief":"...","reason":""}]}
When keep is false, set brief to "" and put a short Chinese reason (<15 chars) in "reason".`

function buildBatchSignal(signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(BATCH_TIMEOUT_MS)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

function asCategory(value: unknown, fallback: HotCategory): HotCategory {
  return typeof value === 'string' && VALID_CATEGORIES.has(value as HotCategory)
    ? (value as HotCategory)
    : fallback
}

function formatBatchInput(batch: Array<{ globalIndex: number; item: TriagedHotItem }>): string {
  return batch
    .map(({ item }, localIdx) => {
      const safeTitle = item.title.replace(/"/g, "'")
      const snippet = item.summary.slice(0, 160).replace(/"/g, "'").replace(/\s+/g, ' ').trim()
      return `[${localIdx}] ${item.sourceName} | ${item.category} | ${safeTitle}${snippet ? ` | ${snippet}` : ''}`
    })
    .join('\n')
}

async function processBatch(
  batch: Array<{ globalIndex: number; item: TriagedHotItem }>,
  llm: FlashLlm,
  signal?: AbortSignal
): Promise<Map<number, { keep: boolean; cat: HotCategory; brief: string; reason: string }>> {
  const updates = new Map<
    number,
    { keep: boolean; cat: HotCategory; brief: string; reason: string }
  >()
  const raw = await llm.complete(
    [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: formatBatchInput(batch) }
    ],
    buildBatchSignal(signal)
  )

  const parsed = extractJson(raw) as { items?: unknown } | null
  const rows = Array.isArray(parsed?.items) ? parsed.items : null
  if (!rows) {
    throw new Error('Flash 返回结果无法解析为 items 数组')
  }

  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    const entry = row as Record<string, unknown>
    const localIdx = Number(entry.i)
    if (!Number.isInteger(localIdx) || localIdx < 0 || localIdx >= batch.length) continue
    const target = batch[localIdx]!
    const keep = entry.keep !== false
    const cat = asCategory(entry.cat, target.item.category)
    const brief = typeof entry.brief === 'string' ? entry.brief.trim().slice(0, 120) : ''
    const reason = typeof entry.reason === 'string' ? entry.reason.trim().slice(0, 40) : ''
    updates.set(target.globalIndex, { keep, cat, brief, reason })
  }

  return updates
}

type BatchUpdate = { keep: boolean; cat: HotCategory; brief: string; reason: string }

async function runBatchWithSplitRetry(
  batch: Array<{ globalIndex: number; item: TriagedHotItem }>,
  llm: FlashLlm,
  signal?: AbortSignal
): Promise<Map<number, BatchUpdate>> {
  try {
    return await processBatch(batch, llm, signal)
  } catch {
    if (signal?.aborted || batch.length <= 4) {
      return new Map()
    }
    const merged = new Map<number, BatchUpdate>()
    const mid = Math.ceil(batch.length / 2)
    for (const half of [batch.slice(0, mid), batch.slice(mid)]) {
      if (half.length === 0 || signal?.aborted) continue
      try {
        const part = await processBatch(half, llm, signal)
        for (const [idx, val] of part.entries()) {
          merged.set(idx, val)
        }
      } catch {
        // 半批仍失败则保留该半批为 rule_only
      }
    }
    return merged
  }
}

/**
 * 第三层 Flash 模型批量语义复筛 + 一句话中文速览：
 * 1. 先复用 existingBriefs 缓存避免重复消耗 Token；
 * 2. 仅取 Top 32 分批（每批 16 条）发标题与 160 字摘要；
 * 3. 无 Key 或单批失败自动平滑降级为 rule_only。
 */
export async function runLayer3Flash(
  items: TriagedHotItem[],
  options: Layer3FlashOptions = {}
): Promise<{ items: TriagedHotItem[]; flashUsed: boolean }> {
  const result = items.map((item) => ({ ...item }))
  const needFlash: Array<{ globalIndex: number; item: TriagedHotItem }> = []

  for (let i = 0; i < result.length; i += 1) {
    const item = result[i]!
    if (item.triageStatus !== 'kept') continue

    const cached = options.existingBriefs?.get(item.contentHash)
    if (cached && (cached.zhBrief || cached.triageMethod === 'flash_llm')) {
      result[i] = {
        ...item,
        category: cached.category,
        zhBrief: cached.zhBrief,
        triageStatus: cached.triageStatus ?? item.triageStatus,
        triageMethod: cached.triageMethod ?? 'flash_llm',
        dropReason: cached.dropReason ?? item.dropReason
      }
      continue
    }

    needFlash.push({ globalIndex: i, item })
  }

  options.onReadyBeforeLlm?.(result)

  if (options.useLlm === false || !options.llm || !options.llm.hasApiKey() || needFlash.length === 0) {
    return { items: result, flashUsed: false }
  }

  const topCandidates = [...needFlash]
    .sort((a, b) => b.item.score - a.item.score)
    .slice(0, MAX_FLASH_CANDIDATES)
  const batchTotal = Math.ceil(topCandidates.length / BATCH_SIZE)

  let flashUsed = false
  for (let offset = 0; offset < topCandidates.length; offset += BATCH_SIZE) {
    if (options.signal?.aborted) break
    const batch = topCandidates.slice(offset, offset + BATCH_SIZE)
    const batchIndex = Math.floor(offset / BATCH_SIZE)
    options.onBatchStart?.({ batchIndex, batchTotal, count: batch.length })

    const updates = await runBatchWithSplitRetry(batch, options.llm, options.signal)
    if (updates.size > 0) flashUsed = true

    const updatedInBatch: TriagedHotItem[] = []
    for (const [globalIndex, update] of updates.entries()) {
      const current = result[globalIndex]!
      if (!update.keep) {
        result[globalIndex] = {
          ...current,
          category: update.cat,
          triageStatus: 'dropped',
          triageMethod: 'flash_llm',
          dropReason: update.reason ? `Flash复筛：${update.reason}` : 'Flash复筛：低质或偏题内容',
          zhBrief: null
        }
      } else {
        result[globalIndex] = {
          ...current,
          category: update.cat,
          triageMethod: 'flash_llm',
          zhBrief: update.brief || current.zhBrief
        }
      }
      updatedInBatch.push(result[globalIndex]!)
    }

    if (updatedInBatch.length > 0) {
      options.onBatchDone?.({ batchIndex, batchTotal, updated: updatedInBatch })
    }
  }

  return { items: result, flashUsed }
}
