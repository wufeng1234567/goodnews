import { join } from 'node:path'
import Fastify, { type FastifyInstance } from 'fastify'
import { openDatabase, type Db } from './infra/db/connection.js'
import { runMigrations } from './infra/db/migrate.js'
import { assertFtsReady } from './infra/db/probe.js'
import { EvaluationRepository } from './infra/db/repositories/evaluation-repository.js'
import { SettingsRepository } from './infra/db/repositories/settings-repository.js'
import { SecretBox } from './services/credentials/crypto.js'
import { ModelConfigService } from './services/model-config/service.js'
import { registerSecurity } from './plugins/security.js'
import { registerErrorHandler } from './plugins/error-handler.js'
import { healthRoutes } from './api/routes/health.js'
import { evaluationRoutes } from './api/routes/evaluations.js'
import { factcheckRoutes } from './api/routes/factcheck.js'
import { historyRoutes } from './api/routes/history.js'
import { modelRoutes } from './api/routes/models.js'
import { capabilitiesRoutes } from './api/routes/capabilities.js'
import type { Env } from './config/env.js'

export type AppDeps = {
  db?: Db
  secretBox?: SecretBox
}

export function buildApp(env: Env, deps: AppDeps = {}): FastifyInstance {
  const dbFile = env.NODE_ENV === 'test' ? ':memory:' : join(env.DATA_DIR, 'goodnews.db')
  const db = deps.db ?? openDatabase(dbFile)
  runMigrations(db)
  const probe = assertFtsReady(db)
  const secretBox = deps.secretBox ?? new SecretBox(env.DATA_DIR)

  const evaluationRepo = new EvaluationRepository(db)
  const settingsRepo = new SettingsRepository(db)
  const modelConfig = new ModelConfigService(settingsRepo, secretBox, {
    provider: env.LLM_PROVIDER,
    baseUrl: env.OPENAI_BASE_URL,
    model: env.OPENAI_MODEL,
    apiKey: env.OPENAI_API_KEY
  })
  const hasApiKey = () => modelConfig.getPublic().hasApiKey

  const app = Fastify({
    logger: {
      level: env.LOG_LEVEL,
      redact: {
        paths: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
        censor: '[redacted]'
      }
    },
    bodyLimit: 5 * 1024 * 1024
  })

  registerSecurity(app)
  registerErrorHandler(app)

  app.register(
    async (instance) => {
      await healthRoutes(instance, { probe, hasApiKey, graphEnabled: false })
      await evaluationRoutes(instance, evaluationRepo)
      await factcheckRoutes(instance, evaluationRepo)
      await historyRoutes(instance, evaluationRepo)
      await modelRoutes(instance, modelConfig)
      await capabilitiesRoutes(instance, { hasApiKey })
    },
    { prefix: '/api/v1' }
  )

  app.addHook('onClose', async () => {
    if (!deps.db) db.close()
  })

  return app
}
