import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { z } from 'zod'

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(18600),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATA_DIR: z.string().min(1).default('data'),
  LLM_PROVIDER: z.enum(['openai', 'openai-compatible', 'deepseek']).default('openai-compatible'),
  OPENAI_BASE_URL: z.string().default(''),
  OPENAI_API_KEY: z.string().default(''),
  OPENAI_MODEL: z.string().default('deepseek-flash')
})

export type Env = z.infer<typeof envSchema>

/**
 * 读取 .env 到 process.env。
 * - 默认从当前目录向上最多 4 层查找 `.env`（兼容在 apps/server 下启动 dev 的情况）；
 * - 已存在的环境变量优先（命令行 / CI 覆盖文件），与 Node `--env-file` 语义一致。
 */
export function loadDotEnv(file = '.env'): void {
  const fullPath = file === '.env' ? findEnvFile(process.cwd()) : resolve(process.cwd(), file)
  if (!fullPath || !existsSync(fullPath)) return

  const content = readFileSync(fullPath, 'utf8')
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const separator = trimmed.indexOf('=')
    if (separator === -1) continue

    const key = trimmed.slice(0, separator).trim()
    if (!key) continue

    let value = trimmed.slice(separator + 1).trim()
    const quoted =
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    if (quoted && value.length >= 2) value = value.slice(1, -1)

    if (process.env[key] === undefined) process.env[key] = value
  }
}

function findEnvFile(start: string): string | null {
  let dir = start
  for (let depth = 0; depth < 4; depth += 1) {
    const candidate = resolve(dir, '.env')
    if (existsSync(candidate)) return candidate
    const parent = resolve(dir, '..')
    if (parent === dir) break
    dir = parent
  }
  return null
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source)
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
      .join('; ')
    throw new Error(`环境变量校验失败: ${issues}`)
  }
  return parsed.data
}
