import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import {
  isPlatformName,
  type PlatformCredentialService,
  type PlatformName
} from '../../services/credentials/platform-credentials.js'

const saveSchema = z.object({
  cookie: z.string().min(1).max(20_000),
  xsecToken: z.string().max(500).optional(),
  expiresAt: z.string().datetime().optional()
})

function parsePlatform(value: string): PlatformName {
  if (!isPlatformName(value)) {
    throw Object.assign(new Error('不支持的平台'), { statusCode: 400 })
  }
  return value
}

export async function platformRoutes(
  app: FastifyInstance,
  service: PlatformCredentialService
): Promise<void> {
  app.get('/platforms', async () => ({ items: service.list() }))

  app.get('/platforms/:platform/auth', async (request) => {
    const { platform } = request.params as { platform: string }
    return service.get(parsePlatform(platform))
  })

  app.put('/platforms/:platform/auth', async (request) => {
    const { platform } = request.params as { platform: string }
    const input = saveSchema.parse(request.body)
    return service.save(parsePlatform(platform), input)
  })

  app.delete('/platforms/:platform/auth', async (request) => {
    const { platform } = request.params as { platform: string }
    service.remove(parsePlatform(platform))
    return { platform, removed: true }
  })
}
