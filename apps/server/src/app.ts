import { join } from 'node:path'
import Fastify, { type FastifyInstance } from 'fastify'
import fastifyStatic from '@fastify/static'
import { openDatabase, type Db } from './infra/db/connection.js'
import { runMigrations } from './infra/db/migrate.js'
import { assertFtsReady } from './infra/db/probe.js'
import { EvaluationRepository } from './infra/db/repositories/evaluation-repository.js'
import { DiagnosisRepository } from './infra/db/repositories/diagnosis-repository.js'
import { SettingsRepository } from './infra/db/repositories/settings-repository.js'
import { ContentRepository } from './infra/db/repositories/content-repository.js'
import { SecretBox } from './services/credentials/crypto.js'
import { PlatformCredentialService } from './services/credentials/platform-credentials.js'
import { PlatformLoginService } from './services/credentials/login-service.js'
import { ModelConfigService } from './services/model-config/service.js'
import { LlmClient } from './services/llm/client.js'
import { CommentService } from './services/comments/service.js'
import { JobRunner } from './services/comments/job-runner.js'
import { DiagnosisService } from './services/diagnosis/service.js'
import { ExportService } from './services/export/service.js'
import { HotService } from './services/hot/service.js'
import { IngestService } from './services/ingest/service.js'
import { sourceRoutes } from './api/routes/sources.js'
import { registerSecurity } from './plugins/security.js'
import { registerErrorHandler } from './plugins/error-handler.js'
import { healthRoutes } from './api/routes/health.js'
import { uploadRoutes } from './api/routes/uploads.js'
import { evaluationRoutes } from './api/routes/evaluations.js'
import { factcheckRoutes } from './api/routes/factcheck.js'
import { historyRoutes } from './api/routes/history.js'
import { modelRoutes } from './api/routes/models.js'
import { capabilitiesRoutes } from './api/routes/capabilities.js'
import {
  activeProviderId,
  listProviderAvailability
} from './services/diagnosis/search-providers/index.js'
import { commentRoutes } from './api/routes/comments.js'
import { exportRoutes } from './api/routes/exports.js'
import { hotRoutes } from './api/routes/hot.js'
import { agentRoutes } from './api/routes/agent.js'
import { platformRoutes } from './api/routes/platforms.js'
import { diagnosisRoutes } from './api/routes/diagnoses.js'
import { AgentRuntime } from './agent/runtime.js'
import type { Env } from './config/env.js'

export type AppDeps = {
  db?: Db
  secretBox?: SecretBox
  platformLogin?: PlatformLoginService
}

export function buildApp(env: Env, deps: AppDeps = {}): FastifyInstance {
  const dbFile = env.NODE_ENV === 'test' ? ':memory:' : join(env.DATA_DIR, 'goodnews.db')
  const db = deps.db ?? openDatabase(dbFile)
  runMigrations(db)
  const probe = assertFtsReady(db)
  const secretBox = deps.secretBox ?? new SecretBox(env.DATA_DIR)

  const evaluationRepo = new EvaluationRepository(db)
  const diagnosisRepo = new DiagnosisRepository(db)
  const settingsRepo = new SettingsRepository(db)
  const contentRepo = new ContentRepository(db)
  const modelConfig = new ModelConfigService(settingsRepo, secretBox, {
    provider: env.LLM_PROVIDER,
    baseUrl: env.OPENAI_BASE_URL,
    model: env.OPENAI_MODEL,
    apiKey: env.OPENAI_API_KEY
  })
  const credentialService = new PlatformCredentialService(db, secretBox)
  const platformLoginService =
    deps.platformLogin ?? new PlatformLoginService(credentialService, env.DATA_DIR)
  const llmClient = new LlmClient(modelConfig)
  const diagnosisService = new DiagnosisService(diagnosisRepo, llmClient, modelConfig)
  const commentService = new CommentService(contentRepo, credentialService, env.DATA_DIR)
  const jobRunner = new JobRunner(db, commentService)
  const exportService = new ExportService(db, contentRepo, join(env.DATA_DIR, 'exports'))
  const hotService = new HotService(db)
  const ingestService = new IngestService(db)
  const hasApiKey = () => modelConfig.getPublic().hasApiKey
  const agentRuntime = new AgentRuntime(db, {
    comments: commentService,
    hot: hotService,
    exports: exportService,
    modelConfig,
    evaluations: evaluationRepo,
    contents: contentRepo,
    llm: llmClient,
    diagnosis: diagnosisService,
    dataDir: env.DATA_DIR
  })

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

  const isProduction = env.NODE_ENV === 'production'
  if (isProduction) {
    app.register(fastifyStatic, {
      root: join(process.cwd(), 'apps/web/dist'),
      prefix: '/'
    })
  }

  registerErrorHandler(app, { spaFallback: isProduction })

  app.register(
    async (instance) => {
      await healthRoutes(instance, { probe, hasApiKey, graphEnabled: false })
      await evaluationRoutes(instance, evaluationRepo)
      await factcheckRoutes(instance, evaluationRepo)
      await historyRoutes(instance, evaluationRepo)
      await modelRoutes(instance, modelConfig)
      await capabilitiesRoutes(instance, {
        hasApiKey,
        search: () => {
          const config = modelConfig.resolve()
          return {
            providers: listProviderAvailability(config),
            activeProvider: activeProviderId(config)
          }
        }
      })
      await commentRoutes(instance, {
        comments: commentService,
        jobs: jobRunner,
        contents: contentRepo
      })
      await exportRoutes(instance, exportService)
      await hotRoutes(instance, hotService, db)
      await sourceRoutes(instance, ingestService)
      await agentRoutes(instance, agentRuntime, db)
      await platformRoutes(instance, credentialService, platformLoginService)
      await diagnosisRoutes(instance, diagnosisService, diagnosisRepo)
      await uploadRoutes(instance, env.DATA_DIR, db, { enableOcr: env.NODE_ENV !== 'test' })
    },
    { prefix: '/api/v1' }
  )

  app.addHook('onClose', async () => {
    if (!deps.db) db.close()
  })

  return app
}
