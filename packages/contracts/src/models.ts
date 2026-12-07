import { z } from 'zod'

export const MODEL_PROVIDERS = ['openai', 'openai-compatible', 'deepseek'] as const
export type ModelProvider = (typeof MODEL_PROVIDERS)[number]

export const modelConfigInputSchema = z.object({
  provider: z.enum(MODEL_PROVIDERS).default('openai-compatible'),
  baseUrl: z.string().url(),
  apiKey: z.string().max(500).optional(),
  model: z.string().min(1).max(200)
})
export type ModelConfigInput = z.infer<typeof modelConfigInputSchema>

export type ModelConfigPublic = {
  provider: ModelProvider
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

export type AvailableModelItem = {
  id: string
  label: string
  recommended?: boolean
  vision?: boolean
  webSearch?: boolean
  costTier?: 'flash' | 'standard' | 'high'
}

export type AvailableModelsResponse = {
  models: AvailableModelItem[]
  error?: string
}
