import type {
  CreateDiagnosisRequest,
  DiagnosisCard,
  DiagnosisContradiction,
  DiagnosisDetector,
  DiagnosisDomainStatus,
  DiagnosisEntityProfile,
  DiagnosisEvidence,
  DiagnosisPoint,
  DiagnosisReview,
  DiagnosisSearchLink,
  DiagnosisTag
} from '@goodnews/contracts'
import type { DiagnosisRepository } from '../../../infra/db/repositories/diagnosis-repository.js'
import type { LlmClient } from '../../llm/client.js'
import type { ModelConfigService, ResolvedModelConfig } from '../../model-config/service.js'
import type { DomainHit, DomainRun } from '../domains.js'
import type { ParsedInput } from '../parser.js'
import type { PlannedQuery } from '../search-providers/types.js'

export type StageName =
  | 'normalize'
  | 'plan'
  | 'search'
  | 'fetch'
  | 'align'
  | 'review'
  | 'assemble'

export type StageStatus = 'ok' | 'degraded' | 'skipped' | 'failed'

export type StageTrace = {
  stage: StageName
  status: StageStatus
  durationMs: number
  warnings: string[]
}

export type StageResult = {
  status: StageStatus
  warnings?: string[]
}

export type DiagnosisContext = {
  raw: CreateDiagnosisRequest
  text: string
  /** 剥离采集元信息与裸链接后的正文，供实体抽取与检索规划使用。 */
  cleanText?: string
  /** 输入原文中提取出的参考链接（例如外网热点原链接），在读取阶段顺便抓取正文。 */
  referenceUrls?: string[]
  imageUrls: string[]
  now: Date
  createdAt: string
  detectors: DiagnosisDetector[]
  trace: StageTrace[]
  parsed?: ParsedInput
  profile?: DiagnosisEntityProfile
  config?: ResolvedModelConfig
  query?: string
  queries?: PlannedQuery[]
  runs?: DomainRun[]
  domains?: DiagnosisDomainStatus[]
  uncoveredDomains?: string[]
  hits?: DomainHit[]
  points?: DiagnosisPoint[]
  contradictions?: DiagnosisContradiction[]
  evidence?: DiagnosisEvidence[]
  /** 审查员用 search_evidence 额外找到的来源，回灌到卡片与最终回复。 */
  supplementaryEvidence?: DiagnosisEvidence[]
  /** 同会话上一轮的分析卡，用于追问时复用证据。 */
  previousCard?: DiagnosisCard
  /** 新 claim 下标 → 上一轮 claim id 的复用映射。 */
  reusedClaimIds?: Map<number, string>
  /** 本轮问题与上一轮基本相同，直接复用上一轮全部证据。 */
  reuseAllEvidence?: boolean
  tags?: DiagnosisTag[]
  nextSteps?: DiagnosisSearchLink[]
  notFound?: string[]
  understanding?: string
  reviews?: DiagnosisReview[]
  card?: DiagnosisCard
  /** 面向用户的实时状态回调，由编排器注入。 */
  progress?: (message: string) => void
  /** 每位专家审查完成时回调，用于流式展示。 */
  onReview?: (review: DiagnosisReview) => void
  /** 外部取消信号（如 SSE 客户端断开或点击停止）。 */
  signal?: AbortSignal
}

export type StageDeps = {
  llm: LlmClient
  modelConfig: ModelConfigService
  repo: DiagnosisRepository
  dataDir?: string
}

export type PipelineDeps = StageDeps & {
  /** 阶段钩子：用于接入日志或测试观测，默认不传，不影响分析结果。 */
  onStage?: (trace: StageTrace) => void
}

export type Stage = {
  name: StageName
  run: (ctx: DiagnosisContext, deps: StageDeps) => Promise<StageResult>
}