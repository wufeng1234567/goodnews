import { z } from 'zod'

export const CAPABILITY_REASONS = [
  'ok',
  'not_installed',
  'not_logged_in',
  'platform_unavailable',
  'model_unavailable',
  'not_configured'
] as const

export const capabilityReasonSchema = z.enum(CAPABILITY_REASONS)
export type CapabilityReason = z.infer<typeof capabilityReasonSchema>

export const capabilitySchema = z.object({
  id: z.string().min(1),
  available: z.boolean(),
  reason: capabilityReasonSchema
})
export type Capability = z.infer<typeof capabilitySchema>

export const capabilitiesResponseSchema = z.object({
  platforms: z.array(capabilitySchema),
  models: z.array(capabilitySchema)
})
export type CapabilitiesResponse = z.infer<typeof capabilitiesResponseSchema>
