import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { SOCIAL_ACCOUNT_PLATFORMS, type SocialAccountPlatform } from '@goodnews/contracts'
import type { PlatformLoginService } from '../../services/credentials/login-service.js'
import type { PlatformAccountService } from '../../services/credentials/platform-accounts.js'
import { isSocialAccountPlatform } from '../../services/credentials/platform-identity.js'

const platformEnum = z.enum(SOCIAL_ACCOUNT_PLATFORMS)

const createSchema = z.object({
  platform: platformEnum,
  label: z.string().trim().max(60).optional(),
  role: z.enum(['main', 'worker']).optional(),
  cookie: z.string().max(20_000).optional(),
  xsecToken: z.string().max(500).optional(),
  isDefault: z.boolean().optional()
})

const updateSchema = z.object({
  label: z.string().trim().max(60).optional(),
  role: z.enum(['main', 'worker']).optional(),
  enabled: z.boolean().optional(),
  isDefault: z.boolean().optional()
})

const cookieSchema = z.object({
  cookie: z.string().trim().min(1, 'Cookie 不能为空').max(20_000),
  xsecToken: z.string().max(500).optional()
})

export async function platformAccountRoutes(
  app: FastifyInstance,
  platformAccounts: PlatformAccountService,
  loginService: PlatformLoginService
): Promise<void> {
  app.get('/platform-accounts', async (request) => {
    const query = request.query as { platform?: string }
    const rawPlatform = query.platform?.trim()
    let target: SocialAccountPlatform | undefined
    if (rawPlatform) {
      if (!isSocialAccountPlatform(rawPlatform)) {
        throw Object.assign(new Error('不支持的平台筛选'), { code: 'INVALID_ARGUMENT', statusCode: 400 })
      }
      target = rawPlatform
    }
    return platformAccounts.getOverview(target, (id) =>
      SOCIAL_ACCOUNT_PLATFORMS.some((plat) => loginService.hasActiveTask(plat, id))
    )
  })

  app.post('/platform-accounts', async (request) => {
    const body = createSchema.parse(request.body ?? {})
    const created = platformAccounts.create({
      platform: body.platform,
      ...(body.label !== undefined ? { label: body.label } : {}),
      ...(body.role ? { role: body.role } : {}),
      ...(body.cookie ? { cookie: body.cookie } : {}),
      ...(body.xsecToken ? { xsecToken: body.xsecToken } : {}),
      ...(body.isDefault !== undefined ? { isDefault: body.isDefault } : {})
    })
    if (body.cookie?.trim() && process.env.NODE_ENV !== 'test') {
      void platformAccounts.verifyAccount(created.id).catch(() => undefined)
    }
    return created
  })

  app.patch('/platform-accounts/:id', async (request) => {
    const { id } = request.params as { id: string }
    const body = updateSchema.parse(request.body ?? {})
    return platformAccounts.update(id, {
      ...(body.label !== undefined ? { label: body.label } : {}),
      ...(body.role ? { role: body.role } : {}),
      ...(body.enabled !== undefined ? { enabled: body.enabled } : {}),
      ...(body.isDefault !== undefined ? { isDefault: body.isDefault } : {})
    })
  })

  app.put('/platform-accounts/:id/cookie', async (request) => {
    const { id } = request.params as { id: string }
    const body = cookieSchema.parse(request.body ?? {})
    const updated = platformAccounts.saveCookie(id, body.cookie, {
      ...(body.xsecToken ? { xsecToken: body.xsecToken } : {})
    })
    if (process.env.NODE_ENV !== 'test') {
      void platformAccounts.verifyAccount(updated.id).catch(() => undefined)
    }
    return updated
  })

  app.delete('/platform-accounts/:id/cookie', async (request) => {
    const { id } = request.params as { id: string }
    return platformAccounts.clearCookie(id)
  })

  app.post('/platform-accounts/:id/login', async (request) => {
    const { id } = request.params as { id: string }
    const acc = platformAccounts.get(id)
    if (!acc) {
      throw Object.assign(new Error('平台账号不存在'), { code: 'NOT_FOUND', statusCode: 404 })
    }
    return loginService.start(acc.platform, { accountId: id })
  })

  app.post('/platform-accounts/:id/verify', async (request) => {
    const { id } = request.params as { id: string }
    return platformAccounts.verifyAccount(id)
  })

  app.post('/platform-accounts/verify-all', async (request) => {
    const query = request.query as { platform?: string }
    const rawPlatform = query.platform?.trim()
    let target: SocialAccountPlatform | undefined
    if (rawPlatform) {
      if (!isSocialAccountPlatform(rawPlatform)) {
        throw Object.assign(new Error('不支持的平台筛选'), { code: 'INVALID_ARGUMENT', statusCode: 400 })
      }
      target = rawPlatform
    }
    return platformAccounts.verifyAllAccounts(target)
  })

  app.post('/platform-accounts/:id/reset-health', async (request) => {
    const { id } = request.params as { id: string }
    return platformAccounts.resetHealth(id)
  })

  app.delete('/platform-accounts/:id', async (request) => {
    const { id } = request.params as { id: string }
    return { id, removed: platformAccounts.remove(id) }
  })
}
