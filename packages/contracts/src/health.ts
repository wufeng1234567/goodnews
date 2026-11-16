import { z } from 'zod'

export const healthStatusSchema = z.enum(['ok', 'degraded', 'error'])
export type HealthStatus = z.infer<typeof healthStatusSchema>

export const healthCheckSchema = z.enum(['ok', 'degraded', 'error', 'not_configured', 'disabled'])
export type HealthCheck = z.infer<typeof healthCheckSchema>

export const healthResponseSchema = z.object({
  status: healthStatusSchema,
  version: z.string(),
  uptimeSec: z.number().int().nonnegative(),
  node: z.string(),
  checks: z.object({
    db: healthCheckSchema,
    fts: healthCheckSchema,
    llm: healthCheckSchema,
    graph: healthCheckSchema
  })
})
export type HealthResponse = z.infer<typeof healthResponseSchema>
