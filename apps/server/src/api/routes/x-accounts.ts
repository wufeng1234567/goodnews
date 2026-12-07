import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { PlatformLoginService } from '../../services/credentials/login-service.js'
import type { XAccountService } from '../../services/credentials/x-accounts.js'
import type { XAccountScheduler } from '../../services/credentials/x-scheduler.js'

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

const createAccountSchema = z.object({
  label: z.string().trim().max(60).optional(),
  role: z.enum(['main', 'worker']).optional(),
  email: z.string().trim().max(320).nullable().optional(),
  cookie: z.string().max(20_000).optional(),
  autoAuth: autoAuthSchema.optional(),
  isDefault: z.boolean().optional()
})

const updateAccountSchema = z.object({
  label: z.string().trim().max(60).optional(),
  role: z.enum(['main', 'worker']).optional(),
  email: z.string().trim().max(320).nullable().optional(),
  enabled: z.boolean().optional(),
  isDefault: z.boolean().optional()
})

const cookieSchema = z.object({
  cookie: z.string().trim().min(1, 'Cookie 不能为空').max(20_000)
})

const schedulerSchema = z.object({
  maxConcurrent: z.number().int().min(1).max(4).optional(),
  allowMainFallback: z.boolean().optional(),
  cooldownBaseMinutes: z.number().int().min(5).max(120).optional()
})

export async function xAccountRoutes(
  app: FastifyInstance,
  xAccounts: XAccountService,
  loginService: PlatformLoginService,
  xScheduler: XAccountScheduler
): Promise<void> {
  app.get('/x/accounts', async () =>
    xAccounts.getOverview((id) => xScheduler.isAccountBusy(id))
  )

  app.post('/x/accounts/verify-all', async () =>
    xAccounts.verifyAllAccounts(undefined, (id) => xScheduler.isAccountBusy(id))
  )

  app.post('/x/accounts', async (request) => {
    const body = createAccountSchema.parse(request.body ?? {})
    const created = xAccounts.create({
      ...(body.label !== undefined ? { label: body.label } : {}),
      ...(body.role ? { role: body.role } : {}),
      ...(body.email !== undefined ? { email: body.email } : {}),
      ...(body.cookie ? { cookie: body.cookie } : {}),
      ...(body.autoAuth ? { autoAuth: body.autoAuth } : {}),
      ...(body.isDefault !== undefined ? { isDefault: body.isDefault } : {})
    })
    if (body.cookie?.trim() && process.env.NODE_ENV !== 'test') {
      void xAccounts.verifyAccount(created.id).catch(() => undefined)
    }
    return created
  })

  app.patch('/x/accounts/:id', async (request) => {
    const { id } = request.params as { id: string }
    const body = updateAccountSchema.parse(request.body ?? {})
    return xAccounts.update(id, {
      ...(body.label !== undefined ? { label: body.label } : {}),
      ...(body.role ? { role: body.role } : {}),
      ...(body.email !== undefined ? { email: body.email } : {}),
      ...(body.enabled !== undefined ? { enabled: body.enabled } : {}),
      ...(body.isDefault !== undefined ? { isDefault: body.isDefault } : {})
    })
  })

  app.put('/x/accounts/:id/cookie', async (request) => {
    const { id } = request.params as { id: string }
    const body = cookieSchema.parse(request.body ?? {})
    const updated = xAccounts.saveCookie(id, body.cookie)
    if (process.env.NODE_ENV !== 'test') {
      void xAccounts.verifyAccount(updated.id).catch(() => undefined)
    }
    return updated
  })

  app.put('/x/accounts/:id/auto-auth', async (request) => {
    const { id } = request.params as { id: string }
    const body = autoAuthSchema.parse(request.body ?? {})
    return xAccounts.saveAutoAuth(id, body)
  })

  app.delete('/x/accounts/:id/auto-auth', async (request) => {
    const { id } = request.params as { id: string }
    return xAccounts.clearAutoAuth(id)
  })

  app.post('/x/accounts/:id/login', async (request) => {
    const { id } = request.params as { id: string }
    if (!xAccounts.get(id)) {
      throw Object.assign(new Error('X 账号不存在'), { code: 'NOT_FOUND', statusCode: 404 })
    }
    return loginService.start('x', { accountId: id })
  })

  app.post('/x/accounts/:id/verify', async (request) => {
    const { id } = request.params as { id: string }
    return xAccounts.verifyAccount(id)
  })

  app.post('/x/accounts/:id/reset-health', async (request) => {
    const { id } = request.params as { id: string }
    return xAccounts.resetHealth(id)
  })

  app.delete('/x/accounts/:id', async (request) => {
    const { id } = request.params as { id: string }
    return { id, removed: xAccounts.remove(id) }
  })

  app.put('/x/scheduler', async (request) => {
    const body = schedulerSchema.parse(request.body ?? {})
    return xAccounts.updateSchedulerConfig({
      ...(body.maxConcurrent !== undefined ? { maxConcurrent: body.maxConcurrent } : {}),
      ...(body.allowMainFallback !== undefined
        ? { allowMainFallback: body.allowMainFallback }
        : {}),
      ...(body.cooldownBaseMinutes !== undefined
        ? { cooldownBaseMinutes: body.cooldownBaseMinutes }
        : {})
    })
  })
}
