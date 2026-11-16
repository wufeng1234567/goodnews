export type DiagnosisTag =
  | 'context_omission'
  | 'stale_content'
  | 'ai_generated'
  | 'misleading_image'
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

export type DiagnosisClaim = {
  id: string
  text: string
}

export type DiagnosisEvidenceRelation = 'supports' | 'refutes' | 'context' | 'unknown'

export type DiagnosisSourceTier = 'official' | 'media' | 'academic' | 'other'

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

export type DiagnosisCard = {
  id: string
  inputText: string
  imageUrls: string[]
  headline: string
  tags: DiagnosisTag[]
  entities: DiagnosisEntity[]
  claims: DiagnosisClaim[]
  evidence: DiagnosisEvidence[]
  nextSteps: string[]
  searchLinks: DiagnosisSearchLink[]
  detectors: DiagnosisDetector[]
  needsHumanReview: boolean
  createdAt: string
}

export type CreateDiagnosisRequest = {
  text: string
  imageUrls?: string[]
}

export type DiagnosisFeedbackRequest = {
  tag: DiagnosisTag
  verdict: 'confirmed' | 'false_positive'
  note?: string
}

export type DiagnosisListResponse = {
  items: DiagnosisCard[]
}

export const DIAGNOSIS_TAG_LABELS: Record<DiagnosisTag, string> = {
  context_omission: '春秋笔法',
  stale_content: '过时消息',
  ai_generated: 'AI 生成',
  misleading_image: '配图误导',
  unverified: '未找到一手来源',
  no_issue_found: '未见明显问题'
}

export const DIAGNOSIS_RELATION_LABELS: Record<DiagnosisEvidenceRelation, string> = {
  supports: '支持',
  refutes: '反驳',
  context: '补充语境',
  unknown: '待判断'
}