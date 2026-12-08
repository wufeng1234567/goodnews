import type {
  CollectRecordSummary,
  CommentHotVoiceSummary,
  CommentInsightScene,
  CommentSortMode,
  CommentThreadDebateItem,
  ExportField,
  ExportFilter,
  ExportFormat
} from './social-collect'
import { apiFetch } from './client'
import { readPostSse } from './sse'

export type ModelConfigPublic = {
  provider: 'openai' | 'openai-compatible' | 'deepseek'
  baseUrl: string
  model: string
  hasApiKey: boolean
  apiKeyMasked: string | null
}

export type ModelTestResult = {
  ok: boolean
  text: boolean
  tools: boolean
  vision: boolean
  webSearch?: boolean
  message: string
}

export function getModelConfig(): Promise<ModelConfigPublic> {
  return apiFetch<ModelConfigPublic>('/models')
}

export function saveModelConfig(input: {
  provider: ModelConfigPublic['provider']
  baseUrl: string
  model: string
  apiKey?: string
}): Promise<ModelConfigPublic> {
  return apiFetch<ModelConfigPublic>('/models', {
    method: 'PUT',
    body: JSON.stringify(input)
  })
}

export function testModelConfig(): Promise<ModelTestResult> {
  return apiFetch<ModelTestResult>('/models/test', { method: 'POST', body: '{}' })
}

export type UploadedFile = {
  id: string
  name: string
  mime: string
  size: number
  url: string
  kind: 'image' | 'document'
  createdAt: string
  text?: string
  /** 图片 OCR 识别出的文字；识别不出时为空。 */
  ocrText?: string
  docKind?: string
  images?: UploadedFile[]
}

export function uploadFile(file: File, sessionId?: string): Promise<UploadedFile> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const data = typeof reader.result === 'string' ? reader.result : ''
      apiFetch<UploadedFile>('/uploads', {
        method: 'POST',
        body: JSON.stringify({
          name: file.name,
          mime: file.type,
          data,
          ...(sessionId ? { sessionId } : {})
        })
      })
        .then(resolve)
        .catch(reject)
    }
    reader.onerror = () => reject(new Error('读取文件失败'))
    reader.readAsDataURL(file)
  })
}

export const uploadImage = uploadFile

/** 对已上传的图片补做 OCR；识别不出时返回空字符串。 */
export async function recognizeUpload(id: string): Promise<string> {
  const result = await apiFetch<{ ocrText?: string }>(`/uploads/${id}/ocr`, {
    method: 'POST',
    body: '{}'
  })
  return result.ocrText ?? ''
}

export type ModelProfile = {
  id: 'local' | 'deepseek'
  label: string
  model: string
  baseUrl: string
  available: boolean
}

export type ModelProfilesResponse = {
  active: 'local' | 'deepseek' | 'custom'
  profiles: ModelProfile[]
}

export function getModelProfiles(): Promise<ModelProfilesResponse> {
  return apiFetch<ModelProfilesResponse>('/models/profiles')
}

export function activateModelProfile(id: string): Promise<ModelProfilesResponse> {
  return apiFetch<ModelProfilesResponse>('/models/profile', {
    method: 'PUT',
    body: JSON.stringify({ id })
  })
}

export type HistoryItem = {
  id: string
  platform: string | null
  title: string | null
  sourceUrl: string | null
  factStatus: string
  overall: number | null
  createdAt: string
}

export type AgentSession = {
  id: string
  title: string
  created_at: string
  updated_at: string
}

export function listAgentSessions(): Promise<{ items: AgentSession[] }> {
  return apiFetch<{ items: AgentSession[] }>('/agent/sessions')
}

export function deleteAgentSession(id: string): Promise<{ id: string; deleted: boolean }> {
  return apiFetch<{ id: string; deleted: boolean }>(`/agent/sessions/${id}`, {
    method: 'DELETE'
  })
}

export function listHistory(params: {
  platform?: string
  q?: string
  limit?: number
}): Promise<{ items: HistoryItem[]; total: number }> {
  const search = new URLSearchParams()
  if (params.platform) search.set('platform', params.platform)
  if (params.q) search.set('q', params.q)
  search.set('limit', String(params.limit ?? 20))
  return apiFetch(`/history?${search.toString()}`)
}

export {
  cancelCommentJob,
  collectComments,
  createCommentJob,
  deleteCollectRecord,
  discoverSocialVideos,
  fetchBilibiliCreator,
  fetchCapabilities,
  getCommentJob,
  listCollectRecords,
  listStoredComments,
  queryRecordComments,
  type BilibiliCreatorFeedResult,
  type BilibiliCreatorVideoItem,
  type CapabilitiesResponse,
  type CollectCandidateAdvisory,
  type CollectContentKind,
  type CollectRecordSummary,
  type CollectResponse,
  type CollectWorthinessTier,
  type CommentAuthorMeta,
  type CommentFetchStats,
  type CommentHotVoiceSummary,
  type CommentInsightScene,
  type CommentJobStatus,
  type CommentJobView,
  type CommentQueryResult,
  type CommentRow,
  type CommentSortMode,
  type CommentThreadDebateItem,
  type CommentThreadDebateKind,
  type DiscoverSocialVideosOrder,
  type DiscoverSocialVideosResult,
  type EcommerceCollectMode,
  type ExportField,
  type ExportFilter,
  type ExportFormat,
  type PlatformAuthMode,
  type PlatformCapabilityItem,
  type PlatformRiskLevel,
  type ReviewFilter,
  type SocialVideoCandidate,
  type StoredCommentRow,
  type XhsCollectMode
} from './social-collect'

export type ExportView = {
  id: string
  status: string
  format: string
  progress: number
  error: string | null
}

export function createExport(input: {
  targetType: 'content'
  targetId: string
  format: ExportFormat
  fields?: ExportField[]
  filter?: ExportFilter
}): Promise<{ id: string; status: string }> {
  return apiFetch('/exports', { method: 'POST', body: JSON.stringify(input) })
}

export function getExport(id: string): Promise<ExportView> {
  return apiFetch<ExportView>(`/exports/${id}`)
}

export function downloadUrl(id: string): string {
  return `/api/v1/exports/${id}/download`
}

export type HotItem = {
  title: string
  summary: string
  source: string
  url: string
  publishedAt: string | null
  provider: string
  sourceLinkResolved: boolean
}

export function fetchHot(input: { keyword: string; limit: number }): Promise<{
  items: HotItem[]
  warnings: string[]
}> {
  return apiFetch('/hot', { method: 'POST', body: JSON.stringify(input) })
}
export type AgentSessionRun = {
  id: string
  status: string
  inputText: string
  events: unknown
  startedAt: string
  finishedAt: string | null
}

export function getAgentSession(
  id: string
): Promise<{ sessionId: string; runs: AgentSessionRun[] }> {
  return apiFetch(`/agent/sessions/${id}`)
}

export type PlatformName = 'bilibili' | 'douyin' | 'xiaohongshu' | 'taobao' | 'jd' | 'x'

export type PlatformCredentialView = {
  platform: PlatformName
  hasCookie: boolean
  cookieMasked: string | null
  hasXsecToken: boolean
  hasAutoAuth?: boolean
  autoEmailMasked?: string | null
  hasAutoPin?: boolean
  expiresAt: string | null
  updatedAt: string | null
}

export function listPlatformCredentials(): Promise<{ items: PlatformCredentialView[] }> {
  return apiFetch('/platforms')
}

export function savePlatformCredential(
  platform: PlatformName,
  input: { cookie: string; xsecToken?: string }
): Promise<PlatformCredentialView> {
  return apiFetch(`/platforms/${platform}/auth`, {
    method: 'PUT',
    body: JSON.stringify(input)
  })
}

export function removePlatformCredential(
  platform: PlatformName
): Promise<{ platform: string; removed: boolean }> {
  return apiFetch(`/platforms/${platform}/auth`, { method: 'DELETE' })
}
export type PlatformLoginStatus = 'pending' | 'needs_human' | 'success' | 'failed' | 'cancelled' | 'timeout'

export type HumanInterventionReason =
  | 'CAPTCHA' | 'X_USERNAME_OR_PHONE' | 'EMAIL_OTP' | 'HARDWARE_KEY' | 'MANUAL_LOGIN_REQUIRED'

export type PlatformLoginView = {
  loginId: string
  platform: PlatformName
  accountId?: string
  status: PlatformLoginStatus
  humanReason?: HumanInterventionReason | string
  message: string
  createdAt: number
}

export function startPlatformLogin(platform: PlatformName): Promise<PlatformLoginView> {
  return apiFetch(`/platforms/${platform}/login`, { method: 'POST', body: '{}' })
}

export function getPlatformLogin(loginId: string): Promise<PlatformLoginView> {
  return apiFetch(`/platforms/login/${loginId}`)
}

export function cancelPlatformLogin(loginId: string): Promise<PlatformLoginView> {
  return apiFetch(`/platforms/login/${loginId}/cancel`, { method: 'POST', body: '{}' })
}
export type DiagnosisTag =
  | 'context_omission' | 'stale_content' | 'ai_generated' | 'misleading_image'
  | 'speech_attribution' | 'unverified' | 'no_issue_found'

export type DiagnosisEntity = {
  id: string
  name: string
  type: string
}

export type DiagnosisClaim = {
  id: string
  text: string
  verifiability?: 'public_fact' | 'internal_policy' | 'attributed_statement' | 'explanation'
  scope?: string
}

export type DiagnosisEvidence = {
  id: string
  claimId: string | null
  sourceName: string
  url: string
  title: string
  publishedAt: string | null
  excerpt: string
  relation: 'supports' | 'refutes' | 'context' | 'unknown'
  sourceTier: 'official' | 'media' | 'academic' | 'other'
  origin?: 'search' | 'reviewer' | 'previous'
}

export type DiagnosisDetector = {
  key: string
  status: 'ok' | 'degraded' | 'failed' | 'skipped'
  durationMs: number
  message: string | null
}

export type DiagnosisSearchLink = {
  label: string
  url: string
}

export type DiagnosisEntityProfile = {
  language: 'zh' | 'en' | 'mixed'
  region: 'domestic' | 'international' | 'mixed'
  questionType: 'statement' | 'verification' | 'timeline' | 'price' | 'other'
  timeHint: string | null
  speechType: string | null
  occasion: string | null
  englishQuery: string | null
  topic?: 'health' | 'science' | 'tech' | 'policy' | 'finance' | 'education' | 'general'
}

export type DiagnosisDomainStatus = {
  key: string
  label: string
  status: 'ok' | 'empty' | 'failed' | 'skipped'
  resultCount: number
  durationMs: number
  message: string | null
}

export type DiagnosisSourceIdentity = 'primary' | 'wire' | 'official_response' | 'fact_check' | 'media' | 'personal'

export type DiagnosisPoint = {
  id: string
  summary: string
  sourceIdentity: DiagnosisSourceIdentity
  sourceName: string
  url: string
  publishedAt: string | null
  relation: 'supports' | 'refutes' | 'context' | 'unknown'
  stance: 'claim_a' | 'claim_b' | null
  excerpt: string
  claimIndex?: number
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

export const DIAGNOSIS_TAG_LABELS: Record<DiagnosisTag, string> = {
  context_omission: '语境缺失', stale_content: '过时消息', ai_generated: 'AI 生成',
  misleading_image: '配图误导', speech_attribution: '言论归属',
  unverified: '未找到原始来源', no_issue_found: '未见明显问题'
}

export const DIAGNOSIS_IDENTITY_LABELS: Record<DiagnosisSourceIdentity, string> = {
  primary: '原始文件', wire: '国际通讯社', official_response: '官方回应',
  fact_check: '事实核查网站', media: '一般媒体', personal: '个人观点'
}

export const DIAGNOSIS_QUESTION_LABELS: Record<DiagnosisEntityProfile['questionType'], string> = {
  statement: '言论核实', verification: '事实核对', timeline: '时间线', price: '价格核实', other: '综合问题'
}

export const DIAGNOSIS_REVIEWER_LABELS: Record<DiagnosisReviewerId, string> = {
  evidence: '来源核对', attribution: '出处与时间', redteam: '反方挑错'
}

export const DIAGNOSIS_SEVERITY_LABELS: Record<DiagnosisReviewSeverity, string> = {
  blocker: '严重', warning: '注意', info: '提示'
}

export const DIAGNOSIS_RELATION_LABELS: Record<DiagnosisPoint['relation'], string> = {
  supports: '支持', refutes: '反驳', context: '补充语境', unknown: '待判断'
}

export type DiagnosisStreamEvent =
  | { type: 'progress'; message: string }
  | { type: 'review'; review: DiagnosisReview }
  | { type: 'done'; card: DiagnosisCard }
  | { type: 'error'; message: string }

export function createDiagnosis(input: {
  text: string
  imageUrls?: string[]
  imageIds?: string[]
}): Promise<DiagnosisCard> {
  return apiFetch<DiagnosisCard>('/diagnoses', {
    method: 'POST',
    body: JSON.stringify(input)
  })
}

export function streamCreateDiagnosis(
  input: { text: string; imageUrls?: string[]; imageIds?: string[] },
  handlers: { onEvent: (event: DiagnosisStreamEvent) => void; signal?: AbortSignal }
): Promise<void> {
  return readPostSse('/diagnoses/stream', input, {
    ...handlers,
    errorMessage: '信息核查流式接口不可用'
  })
}

export function listDiagnoses(): Promise<{ items: DiagnosisCard[] }> {
  return apiFetch<{ items: DiagnosisCard[] }>('/diagnoses')
}

export function getDiagnosis(id: string): Promise<DiagnosisCard> {
  return apiFetch<DiagnosisCard>(`/diagnoses/${id}`)
}

export function submitDiagnosisFeedback(
  id: string,
  input: { tag: DiagnosisTag; verdict: 'confirmed' | 'false_positive'; pointId?: string }
): Promise<{ id: string; saved: boolean }> {
  return apiFetch(`/diagnoses/${id}/feedback`, {
    method: 'POST',
    body: JSON.stringify(input)
  })
}
export type ManagedSource = {
  id: string
  name: string
  platform: string
  kind: 'rss' | 'hot' | 'api'
  url: string
  enabled: boolean
  intervalMinutes: number
  lastCursor: string | null
  lastRunAt: string | null
  lastStatus: string | null
  lastError: string | null
}

export type SourceCollectSummary = {
  sourceId: string
  sourceName: string
  fetched: number
  inserted: number
  duplicated: number
  failed: number
  error?: string
}

export type StoredDocument = {
  id: string
  sourceId: string
  platform: string
  title: string
  content: string
  author: string | null
  publishedAt: string | null
  url: string
  fetchedAt: string
  status: 'new' | 'duplicate'
}

export function listSources(): Promise<{ items: ManagedSource[] }> {
  return apiFetch<{ items: ManagedSource[] }>('/sources')
}

export function setSourceEnabled(id: string, enabled: boolean): Promise<ManagedSource> {
  return apiFetch<ManagedSource>(`/sources/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ enabled })
  })
}

export function collectSource(id: string): Promise<SourceCollectSummary> {
  return apiFetch<SourceCollectSummary>(`/sources/${id}/collect`, { method: 'POST' })
}

export function collectAllSources(): Promise<{ items: SourceCollectSummary[] }> {
  return apiFetch<{ items: SourceCollectSummary[] }>('/sources/collect-all', {
    method: 'POST'
  })
}

export function listDocuments(
  keyword = '',
  limit = 50,
  platform = ''
): Promise<{ items: StoredDocument[] }> {
  const query = new URLSearchParams()
  if (keyword.trim()) query.set('keyword', keyword.trim())
  if (platform.trim()) query.set('platform', platform.trim())
  query.set('limit', String(limit))
  return apiFetch<{ items: StoredDocument[] }>(`/documents?${query.toString()}`)
}

export type CommentInsightStance = 'praise' | 'complaint' | 'question' | 'neutral'

export type CommentInsightSourcePlatform =
  | 'bilibili' | 'douyin' | 'xiaohongshu' | 'taobao' | 'jd' | 'pasted' | 'other'

export type CommentInsightSnippet = {
  id: string
  text: string
  author?: string | null
  authorUid?: string | null
  ipLocation?: string | null
  likeCount: number
  replyCount: number
  stance: CommentInsightStance
  dimensions: string[]
  isReply?: boolean
  parentId?: string | null
  parentQuote?: string | null
}

export type CommentInsightDimensionSummary = {
  key: string; label: string; totalHits: number; praiseCount: number
  complaintCount: number; questionCount: number; sampleQuotes: string[]
}

export type CommentInsightTopicIdea = {
  angle: string; hookTitle: string; targetPain: string; evidenceCount: number
}

export type CommentInsightFaqItem = { question: string; frequency: number; sampleComment: string }

export type CommentInsightsInput = {
  contentId?: string
  url?: string
  rawText?: string
  sourcePlatform?: CommentInsightSourcePlatform
  productName?: string
  category?: 'auto' | 'daily_care' | 'general'
  sceneOverride?: 'auto' | 'commerce' | 'discussion'
  forceRefresh?: boolean
  maxComments?: number
  includeReplies?: boolean
  sortMode?: CommentSortMode
  maxParentPages?: number
  maxReplyRoots?: number
  maxReplyPagesPerRoot?: number
}

export type CommentInsightsResult = {
  ok: boolean
  source: {
    mode: 'content_id' | 'url_collect' | 'pasted_text'; platform: CommentInsightSourcePlatform
    title: string; url: string | null; author: string | null; contentId: string | null
    productName: string | null; category: 'daily_care' | 'general'; scene?: CommentInsightScene
  }
  stats: {
    totalRaw: number; effectiveCount: number; collapsedWaterCount: number
    praiseCount: number; complaintCount: number; questionCount: number; neutralCount: number
  }
  dimensions: CommentInsightDimensionSummary[]
  topPraises: CommentInsightSnippet[]; topComplaints: CommentInsightSnippet[]; topQuestions: CommentInsightSnippet[]
  faqItems: CommentInsightFaqItem[]; topicIdeas: CommentInsightTopicIdea[]
  complianceReminders: string[]; warnings: string[]; markdownBrief: string; generatedAt: string
  hotVoice?: CommentHotVoiceSummary
  topParentHot?: CommentInsightSnippet[]
  topReplyHot?: CommentInsightSnippet[]
  threadDebates?: CommentThreadDebateItem[]
}

export type CollectRecordDetail = {
  record: CollectRecordSummary & {
    raw: {
      desc?: string
      images?: string[]
      tags?: string[]
      metrics?: Record<string, number>
      stats?: Record<string, number>
      coverUrl?: string | null
    } & Record<string, unknown>
  }
  insights: CommentInsightsResult | null
  insightsUpdatedAt: string | null
}

export function getCollectRecord(recordId: string): Promise<CollectRecordDetail> {
  return apiFetch<CollectRecordDetail>(`/comments/records/${encodeURIComponent(recordId)}`)
}

export function analyzeCommentInsights(
  input: CommentInsightsInput,
  options?: { signal?: AbortSignal }
): Promise<CommentInsightsResult> {
  return apiFetch<CommentInsightsResult>('/comments/insights', {
    method: 'POST',
    body: JSON.stringify(input),
    ...(options?.signal ? { signal: options.signal } : {})
  })
}
