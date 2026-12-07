export type DiagnosisTag =
  | 'context_omission'
  | 'stale_content'
  | 'ai_generated'
  | 'misleading_image'
  | 'speech_attribution'
  | 'unverified'
  | 'no_issue_found'

export type DiagnosisEntityType =
  | 'person'
  | 'organization'
  | 'time'
  | 'number'
  | 'policy'
  | 'location'
  | 'other'

export type DiagnosisEntity = {
  id: string
  name: string
  type: DiagnosisEntityType
}

/** LLM 判定的可核查性类型，不靠关键词表硬编码。 */
export type DiagnosisVerifiability =
  | 'public_fact'
  | 'internal_policy'
  | 'attributed_statement'
  | 'explanation'

export type DiagnosisClaim = {
  id: string
  text: string
  /** 可核查性；未判定时按公开事实处理。 */
  verifiability?: DiagnosisVerifiability
  /** 内部规定所属范围（如「学校」「某公司」），由 LLM 从原文提取。 */
  scope?: string
}

export type DiagnosisEvidenceRelation = 'supports' | 'refutes' | 'context' | 'unknown'

export type DiagnosisSourceTier = 'official' | 'media' | 'academic' | 'other'

/** 证据来源：常规检索 / 审查员补充 / 上一轮复用。 */
export type DiagnosisEvidenceOrigin = 'search' | 'reviewer' | 'previous'

export type DiagnosisEvidence = {
  id: string
  claimId: string | null
  sourceName: string
  url: string
  title: string
  publishedAt: string | null
  excerpt: string
  relation: DiagnosisEvidenceRelation
  sourceTier: DiagnosisSourceTier
  origin?: DiagnosisEvidenceOrigin
}

export type DiagnosisDetectorKey =
  | 'input_parse'
  | 'source_retrieval'
  | 'image_reverse'
  | 'context_sampling'

export type DiagnosisDetectorStatus = 'ok' | 'degraded' | 'failed' | 'skipped'

export type DiagnosisDetector = {
  key: DiagnosisDetectorKey
  status: DiagnosisDetectorStatus
  durationMs: number
  message: string | null
}

export type DiagnosisSearchLink = {
  label: string
  url: string
}

export type DiagnosisLanguage = 'zh' | 'en' | 'mixed'

export type DiagnosisRegion = 'domestic' | 'international' | 'mixed'

export type DiagnosisQuestionType =
  | 'statement'
  | 'verification'
  | 'timeline'
  | 'price'
  | 'other'

export type DiagnosisTopic =
  | 'health'
  | 'science'
  | 'tech'
  | 'policy'
  | 'finance'
  | 'education'
  | 'general'

export type DiagnosisEntityProfile = {
  language: DiagnosisLanguage
  region: DiagnosisRegion
  questionType: DiagnosisQuestionType
  timeHint: string | null
  speechType: string | null
  occasion: string | null
  englishQuery: string | null
  /** 问题所属领域，用于决定检索哪些来源域。 */
  topic?: DiagnosisTopic
}

export type DiagnosisDomainKey =
  | 'gov_cn'
  | 'health_official'
  | 'edu_official'
  | 'tech_official'
  | 'en_web'
  | 'academic'
  | 'bing_zh'
  | 'reuters'
  | 'ap'
  | 'bbc'
  | 'youtube'
  | 'fact_check'

export type DiagnosisDomainOutcome = 'ok' | 'empty' | 'failed' | 'skipped'

export type DiagnosisDomainStatus = {
  key: DiagnosisDomainKey
  label: string
  status: DiagnosisDomainOutcome
  resultCount: number
  durationMs: number
  message: string | null
}

export type DiagnosisSourceIdentity =
  | 'primary'
  | 'wire'
  | 'official_response'
  | 'fact_check'
  | 'media'
  | 'personal'

export type DiagnosisPoint = {
  id: string
  summary: string
  sourceIdentity: DiagnosisSourceIdentity
  sourceName: string
  url: string
  publishedAt: string | null
  relation: DiagnosisEvidenceRelation
  stance: 'claim_a' | 'claim_b' | null
  excerpt: string
  /** 该观点对应的原子陈述下标（从 0 开始）。 */
  claimIndex?: number
  /** 专家审查判定为 blocker 的意见，按观点 id 聚合，用于卡片角标。 */
  reviewBlockers?: string[]
}

export type DiagnosisContradiction = {
  label: string
  pointIds: string[]
}

export type DiagnosisReviewSeverity = 'blocker' | 'warning' | 'info'

export type DiagnosisReviewFinding = {
  severity: DiagnosisReviewSeverity
  target: string
  code: string
  message: string
  suggestion: string | null
}

export type DiagnosisReviewerId = 'evidence' | 'attribution' | 'redteam'

export type DiagnosisReview = {
  reviewerId: DiagnosisReviewerId
  version: string
  findings: DiagnosisReviewFinding[]
  degraded: boolean
  durationMs: number
}

export type DiagnosisCard = {
  id: string
  inputText: string
  imageUrls: string[]
  understanding: string
  entityProfile: DiagnosisEntityProfile
  headline: string
  analysisSummary?: string
  keyFacts?: string[]
  tags: DiagnosisTag[]
  entities: DiagnosisEntity[]
  claims: DiagnosisClaim[]
  evidence: DiagnosisEvidence[]
  points: DiagnosisPoint[]
  contradictions: DiagnosisContradiction[]
  notFound: string[]
  domains: DiagnosisDomainStatus[]
  uncoveredDomains: string[]
  nextSteps: DiagnosisSearchLink[]
  searchLinks: DiagnosisSearchLink[]
  detectors: DiagnosisDetector[]
  reviews?: DiagnosisReview[]
  needsHumanReview: boolean
  createdAt: string
}

export type CreateDiagnosisRequest = {
  text: string
  imageUrls?: string[]
  imageIds?: string[]
}

export type DiagnosisFeedbackRequest = {
  tag: DiagnosisTag
  verdict: 'confirmed' | 'false_positive'
  note?: string
  pointId?: string
}

export type DiagnosisListResponse = {
  items: DiagnosisCard[]
}

export const DIAGNOSIS_TAG_LABELS: Record<DiagnosisTag, string> = {
  context_omission: '语境缺失',
  stale_content: '过时消息',
  ai_generated: 'AI 生成',
  misleading_image: '配图误导',
  speech_attribution: '言论归属',
  unverified: '未找到一手来源',
  no_issue_found: '未见明显问题'
}

export const DIAGNOSIS_RELATION_LABELS: Record<DiagnosisEvidenceRelation, string> = {
  supports: '支持',
  refutes: '反驳',
  context: '补充语境',
  unknown: '待判断'
}

export const DIAGNOSIS_IDENTITY_LABELS: Record<DiagnosisSourceIdentity, string> = {
  primary: '一手文件',
  wire: '国际通讯社',
  official_response: '官方回应',
  fact_check: '事实核查机构',
  media: '一般媒体',
  personal: '个人观点'
}

export const DIAGNOSIS_QUESTION_LABELS: Record<DiagnosisQuestionType, string> = {
  statement: '言论核实',
  verification: '事实核对',
  timeline: '时间线',
  price: '价格核实',
  other: '综合问题'
}