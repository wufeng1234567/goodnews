import { z } from 'zod'

export const xFreeIndexProviderSchema = z.enum(['none', 'serper', 'brave', 'tavily', 'searxng'])
export type XFreeIndexProvider = z.infer<typeof xFreeIndexProviderSchema>

export const xSearchConfigInputSchema = z.object({
  indexProvider: xFreeIndexProviderSchema.optional(),
  indexApiKey: z.string().trim().max(300).optional(),
  clearIndexApiKey: z.boolean().optional(),
  searxngBaseUrl: z.string().trim().max(300).optional(),
  allowLocalCookieFallback: z.boolean().optional()
})
export type XSearchConfigInput = z.infer<typeof xSearchConfigInputSchema>

export type XSearchConfigPublic = {
  mode: 'zero_login'
  indexProvider: XFreeIndexProvider
  hasIndexApiKey: boolean
  indexApiKeyMasked: string | null
  searxngBaseUrl: string
  allowLocalCookieFallback: boolean
  updatedAt: string | null
}

export type XSearchTestResult = {
  ok: boolean
  message: string
  sampleCount?: number
}
