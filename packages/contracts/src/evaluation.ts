import { z } from 'zod'

export const DIMENSION_KEYS = [
  'source_transparency',
  'evidence_support',
  'timeliness',
  'completeness',
  'stance_emotion',
  'propagation_quality'
] as const
export type DimensionKey = (typeof DIMENSION_KEYS)[number]

export const SCORED_DIMENSION_KEYS = [
  'source_transparency',
  'evidence_support',
  'timeliness',
  'completeness'
] as const
export type ScoredDimensionKey = (typeof SCORED_DIMENSION_KEYS)[number]

export const FACT_STATUSES = [
  'supported',
  'partially_supported',
  'insufficient',
  'conflicting',
  'unverifiable',
  'opinion'
] as const
export type FactStatus = (typeof FACT_STATUSES)[number]

export const factStatusSchema = z.enum(FACT_STATUSES)

export const ELEMENT_IDS = {
  source_transparency: ['publisher', 'original_link', 'published_at', 'citation'],
  evidence_support: ['original_material', 'third_party', 'multi_domain', 'no_contradiction'],
  timeliness: ['has_date', 'within_2y', 'within_12m', 'within_6m'],
  completeness: ['background', 'multiple_sides', 'opponent_response', 'boundary']
} as const

export const elementStateSchema = z.object({
  id: z.string(),
  met: z.boolean()
})
export type ElementState = z.infer<typeof elementStateSchema>

export const graphCheckInputSchema = z.object({
  available: z.boolean().default(false),
  status: z
    .enum(['supported', 'contradicted', 'insufficient', 'unavailable'])
    .default('unavailable'),
  reason: z.string().optional()
})
export type GraphCheckInput = z.infer<typeof graphCheckInputSchema>

export const contentInputSchema = z.object({
  id: z.string().optional(),
  type: z.enum(['text', 'url', 'social']).default('text'),
  text: z.string().min(1).max(50_000),
  url: z.string().url().optional(),
  title: z.string().max(300).optional(),
  author: z.string().max(200).optional(),
  publishedAt: z.string().datetime().optional(),
  citations: z.array(z.string()).default([]),
  sourceUrls: z.array(z.string()).default([]),
  hasOriginalMaterial: z.boolean().default(false),
  thirdPartySources: z
    .array(
      z.object({
        url: z.string(),
        domain: z.string().optional(),
        independent: z.boolean().default(true)
      })
    )
    .default([]),
  background: z.boolean().default(false),
  multipleSides: z.boolean().default(false),
  explicitlySingleSide: z.boolean().default(false),
  opponentResponse: z.boolean().default(false),
  boundary: z.boolean().default(false),
  isSocial: z.boolean().default(false),
  comments: z.array(z.object({ text: z.string(), author: z.string().optional() })).default([]),
  forgedPublisher: z.boolean().default(false),
  unresolvedSourceLink: z.boolean().default(false),
  noContradiction: z.boolean().default(true)
})
export type ContentInput = z.infer<typeof contentInputSchema>

export const claimInputSchema = z.object({
  id: z.string().optional(),
  text: z.string().min(1).max(2_000),
  status: factStatusSchema.optional(),
  evidenceIds: z.array(z.string()).default([])
})
export type ClaimInput = z.infer<typeof claimInputSchema>

export const evaluationInputSchema = z.object({
  content: contentInputSchema,
  claims: z.array(claimInputSchema).default([]),
  graph: graphCheckInputSchema.optional()
})
export type EvaluationInput = z.infer<typeof evaluationInputSchema>

export type DimensionResult = {
  key: DimensionKey
  score: number | null
  status: 'scored' | 'unverifiable' | 'not_applicable'
  label?: string
  intensity?: number
  elements: ElementState[]
  evidenceIds: string[]
  note?: string
}

export type ClaimResult = {
  id: string
  text: string
  factStatus: FactStatus
  evidenceIds: string[]
}

export type EvaluationResult = {
  id: string
  platform: string | null
  contentId: string | null
  sourceUrl: string | null
  title: string | null
  factStatus: FactStatus
  overall: number | null
  usableWeight: number
  confidence: number | null
  dimensions: DimensionResult[]
  claims: ClaimResult[]
  warnings: string[]
  limitations: string[]
  reason?: 'no_claims'
  summary: string
  createdAt: string
}

export const historyQuerySchema = z.object({
  platform: z.string().max(40).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  q: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20)
})
export type HistoryQuery = z.infer<typeof historyQuerySchema>

export type HistoryItem = {
  id: string
  platform: string | null
  title: string | null
  sourceUrl: string | null
  factStatus: FactStatus
  overall: number | null
  createdAt: string
}

export type HistoryListResponse = {
  items: HistoryItem[]
  total: number
}
