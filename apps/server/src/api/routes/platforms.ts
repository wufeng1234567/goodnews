import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import {
  isPlatformName,
  type PlatformCredentialService,
  type PlatformName
} from '../../services/credentials/platform-credentials.js'
import type { PlatformLoginService } from '../../services/credentials/login-service.js'
import type { PlatformAccountService } from '../../services/credentials/platform-accounts.js'
import { isSocialAccountPlatform } from '../../services/credentials/platform-identity.js'
import type { XAccountService } from '../../services/credentials/x-accounts.js'

const saveSchema = z.object({
  cookie: z.string().min(1).max(20_000),
  xsecToken: z.string().max(500).optional(),
  expiresAt: z.string().datetime().optional()
})

const autoAuthSchema = z.object({
  email: z.string().trim().max(320).optional(),
  usernameHandle: z.string().trim().max(120).optional(),
  password: z.string().max(500).optional(),
  pin: z
    .string()
    .trim()
    .regex(/^\d{4,8}$/, 'PIN 需为 4 至 8 位数字')
    .optional()
    .or(z.literal(''))
})

function parsePlatform(value: string): PlatformName {
  if (!isPlatformName(value)) {
    throw Object.assign(new Error('不支持的平台'), { statusCode: 400 })
  }
  return value
}

export async function platformRoutes(
  app: FastifyInstance,
  service: PlatformCredentialService,
  loginService: PlatformLoginService,
  xAccounts?: XAccountService,
  platformAccounts?: PlatformAccountService
): Promise<void> {
  app.get('/platforms', async () => ({ items: service.list() }))

  app.post('/platforms/:platform/login', async (request) => {
    const { platform } = request.params as { platform: string }
    return loginService.start(parsePlatform(platform))
  })

  app.get('/platforms/login/:loginId', async (request) => {
    const { loginId } = request.params as { loginId: string }
    const view = loginService.get(loginId)
    if (!view) {
      throw Object.assign(new Error('登录任务不存在或已过期'), { statusCode: 404 })
    }
    return view
  })

  app.post('/platforms/login/:loginId/resume', async (request) => {
    const { loginId } = request.params as { loginId: string }
    const view = await loginService.resume(loginId)
    if (!view) {
      throw Object.assign(new Error('登录任务不存在或已过期'), { statusCode: 404 })
    }
    return view
  })

  app.post('/platforms/login/:loginId/cancel', async (request) => {
    const { loginId } = request.params as { loginId: string }
    const view = loginService.get(loginId)
    if (!view) {
      throw Object.assign(new Error('登录任务不存在或已过期'), { statusCode: 404 })
    }
    loginService.cancel(loginId)
    return loginService.get(loginId) ?? view
  })

  app.get('/platforms/:platform/auth', async (request) => {
    const { platform } = request.params as { platform: string }
    return service.get(parsePlatform(platform))
  })

  app.put('/platforms/:platform/auth', async (request) => {
    const { platform } = request.params as { platform: string }
    const target = parsePlatform(platform)
    const input = saveSchema.parse(request.body)
    const saved = service.save(target, input)
    if (target === 'x') xAccounts?.syncFromLegacyX()
    else if (isSocialAccountPlatform(target)) platformAccounts?.syncFromLegacy(target)
    return saved
  })

  app.delete('/platforms/:platform/auth', async (request) => {
    const { platform } = request.params as { platform: string }
    const target = parsePlatform(platform)
    service.remove(target)
    if (target === 'x') xAccounts?.syncFromLegacyX()
    else if (isSocialAccountPlatform(target)) platformAccounts?.syncFromLegacy(target)
    return { platform, removed: true }
  })

  app.put('/platforms/:platform/auto-auth', async (request) => {
    const { platform } = request.params as { platform: string }
    const target = parsePlatform(platform)
    if (target !== 'x') {
      throw Object.assign(new Error('当前仅 X 平台支持保存自动登录凭据'), {
        code: 'INVALID_ARGUMENT',
        statusCode: 400
      })
    }
    const input = autoAuthSchema.parse(request.body)
    const saved = service.saveAutoAuth(target, input)
    xAccounts?.syncFromLegacyX()
    return saved
  })

  app.delete('/platforms/:platform/auto-auth', async (request) => {
    const { platform } = request.params as { platform: string }
    const target = parsePlatform(platform)
    const saved = service.clearAutoAuth(target)
    if (target === 'x') xAccounts?.syncFromLegacyX()
    return saved
  })
}
