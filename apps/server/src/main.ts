import { loadDotEnv, loadEnv } from './config/env.js'
import { buildApp } from './app.js'

loadDotEnv()
const env = loadEnv()
const app = buildApp(env)

let shuttingDown = false

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return
  shuttingDown = true
  app.log.info({ signal }, 'shutting down')
  try {
    await app.close()
    process.exit(0)
  } catch (error) {
    app.log.error({ err: error }, 'shutdown failed')
    process.exit(1)
  }
}

process.on('SIGINT', () => {
  void shutdown('SIGINT')
})
process.on('SIGTERM', () => {
  void shutdown('SIGTERM')
})

try {
  await app.listen({ host: '127.0.0.1', port: env.PORT })
} catch (error) {
  app.log.error({ err: error }, 'server failed to start')
  process.exit(1)
}
