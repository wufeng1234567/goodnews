import type { CreateDiagnosisRequest, DiagnosisCard, DiagnosisReview } from '@goodnews/contracts'
import { normalizeStage } from './normalize.js'
import { planStage } from './plan.js'
import { searchStage } from './search.js'
import { fetchStage } from './fetch.js'
import { alignStage } from './align.js'
import { reviewStage } from './review.js'
import { assembleStage } from './assemble.js'
import type { DiagnosisContext, PipelineDeps, Stage, StageName, StageTrace } from './types.js'

export type PipelineOptions = {
  onProgress?: (message: string) => void
  onReview?: (review: DiagnosisReview) => void
  /** 当前会话 id；有值时加载上一轮分析快照并在结束后写入新快照。 */
  sessionId?: string
  signal?: AbortSignal
}

const STAGE_LABELS: Record<StageName, string> = {
  normalize: '正在整理你发来的内容',
  plan: '正在拆解问题并准备搜索',
  search: '正在搜索来源',
  fetch: '正在读取原文',
  align: '正在整理要点',
  review: '正在复核',
  assemble: '正在整理结论'
}

export const DIAGNOSIS_STAGES: Stage[] = [
  normalizeStage,
  planStage,
  searchStage,
  fetchStage,
  alignStage,
  reviewStage,
  assembleStage
]

/**
 * 信息分析流程编排：按固定顺序执行 7 个阶段，逐阶段记录 trace。
 * trace 只用于观测，不进入分析卡契约，因此不影响对外输出。
 */
export async function runDiagnosisPipeline(
  deps: PipelineDeps,
  input: CreateDiagnosisRequest,
  options?: PipelineOptions
): Promise<DiagnosisCard> {
  const ctx: DiagnosisContext = {
    raw: input,
    text: '',
    imageUrls: [],
    now: new Date(),
    createdAt: '',
    detectors: [],
    trace: [],
    ...(options?.onProgress ? { progress: options.onProgress } : {}),
    ...(options?.onReview ? { onReview: options.onReview } : {}),
    ...(options?.signal ? { signal: options.signal } : {})
  }

  if (options?.sessionId) {
    ctx.previousCard = deps.repo.loadLatestSnapshot(options.sessionId) ?? undefined
  }

  for (const stage of DIAGNOSIS_STAGES) {
    if (options?.signal?.aborted) {
      throw Object.assign(new Error('已停止当前信息核查'), { name: 'AbortError' })
    }
    options?.onProgress?.(STAGE_LABELS[stage.name])
    const started = Date.now()
    const result = await stage.run(ctx, deps)
    const trace: StageTrace = {
      stage: stage.name,
      status: result.status,
      durationMs: Date.now() - started,
      warnings: result.warnings ?? []
    }
    ctx.trace.push(trace)
    deps.onStage?.(trace)
  }

  if (!ctx.card) throw new Error('信息分析流程未产出分析卡')

  deps.repo.save(ctx.card)

  if (options?.sessionId) {
    deps.repo.saveSnapshot(options.sessionId, ctx.card)
  }

  try {
    deps.repo.purgeExpiredCache(ctx.createdAt)
  } catch {
    // 缓存清理失败不影响分析结果，下次分析会再尝试
  }

  return ctx.card
}