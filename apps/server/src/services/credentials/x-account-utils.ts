import type {
  XAccountHealthStatus,
  XAccountRole,
  XAccountSearchStatus,
  XAccountView,
  XSchedulerConfig
} from '@goodnews/contracts'
import type { Db } from '../../infra/db/connection.js'
import { maskSecret, type SecretBox } from './crypto.js'
import type { PlatformAutoAuthSecret, SaveAutoAuthInput } from './platform-credentials.js'
import type { XIdentitySnapshot } from './x-identity.js'

export const SCHEDULER_SETTINGS_KEY = 'x_scheduler_config'

export const DEFAULT_SCHEDULER_CONFIG: XSchedulerConfig = {
  maxConcurrent: 2,
  allowMainFallback: true,
  cooldownBaseMinutes: 15
}

export type XAccountRow = {
  id: string
  label: string
  role: XAccountRole
  enabled: number
  is_default: number
  handle: string | null
  display_name: string | null
  x_user_id: string | null
  avatar_url: string | null
  email: string | null
  cookie_encrypted: string | null
  auto_auth_encrypted: string | null
  health_status: XAccountHealthStatus
  search_status: XAccountSearchStatus
  cooldown_until: string | null
  consecutive_429: number
  requests_today: number
  requests_day: string | null
  last_used_at: string | null
  last_checked_at: string | null
  last_error: string | null
  created_at: string
  updated_at: string
}

function parseCookiePairs(cookieHeader: string): Map<string, string> {
  const map = new Map<string, string>()
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=')
    if (eq <= 0) continue
    const name = part.slice(0, eq).trim()
    const value = part.slice(eq + 1).trim()
    if (name && value) map.set(name, value)
  }
  return map
}

export function validateXCookieHeader(cookieHeader: string): void {
  const map = parseCookiePairs(cookieHeader)
  const authToken = map.get('auth_token')
  const ct0 = map.get('ct0')
  if (!authToken || authToken.length < 10 || !ct0 || ct0.length < 10) {
    throw Object.assign(
      new Error('X 登录态必须同时包含有效的 auth_token 与 ct0（各至少 10 个字符）'),
      { code: 'INVALID_ARGUMENT', statusCode: 400 }
    )
  }
}

export function todayYmdLocal(now = Date.now()): string {
  const d = new Date(now)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function maskEmail(email: string): string {
  const trimmed = email.trim()
  const at = trimmed.indexOf('@')
  if (at <= 0) return maskSecret(trimmed)
  const local = trimmed.slice(0, at)
  const domain = trimmed.slice(at + 1)
  const prefix = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2)
  return `${prefix}***@${domain}`
}

export function cleanHandle(raw: string | null | undefined): string | null {
  if (!raw) return null
  const trimmed = raw.trim().replace(/^@+/, '')
  return trimmed || null
}

/** 校验并规范化用户输入的账号绑定邮箱（空串/null 转为 null，非空须含 `@`）。 */
export function normalizeInputEmail(raw: string | null | undefined): string | null | undefined {
  if (raw === undefined) return undefined
  if (raw === null) return null
  const trimmed = raw.trim().toLowerCase()
  if (!trimmed) return null
  if (!trimmed.includes('@')) {
    throw Object.assign(new Error('绑定邮箱格式无效，需包含 @'), {
      code: 'INVALID_ARGUMENT',
      statusCode: 400
    })
  }
  return trimmed
}

/** 从自动登录或页面探针提取合法邮箱（无效时静默返回 null）。 */
export function cleanEmailCandidate(
  raw: string | null | undefined,
  requireDot = false
): string | null {
  if (!raw) return null
  const trimmed = raw.trim().toLowerCase()
  if (!trimmed || !trimmed.includes('@')) return null
  if (requireDot && !trimmed.includes('.')) return null
  return trimmed
}

/** 仅当新探测结果明确为 `'ok'` 或 `'restricted'` 时覆写搜索状态，避免 `'unknown'` 洗掉已知结论。 */
export function resolveNextSearchStatus(
  incoming: XAccountSearchStatus | undefined,
  existing: XAccountSearchStatus | undefined
): XAccountSearchStatus {
  if (incoming === 'ok' || incoming === 'restricted') return incoming
  return existing ?? 'unknown'
}

/** 合并待写入的身份与搜索健康字段，缺失项沿用库内既有值。 */
export function resolveRowIdentityPatch(
  existing: XAccountRow,
  identity?: XIdentitySnapshot,
  fallbackUserId?: string | null
) {
  return {
    handle: cleanHandle(identity?.handle) ?? existing.handle,
    displayName: identity?.displayName?.trim() || existing.display_name,
    xUserId: identity?.xUserId?.trim() || fallbackUserId || existing.x_user_id,
    avatarUrl: identity?.avatarUrl?.trim() || existing.avatar_url,
    email: cleanEmailCandidate(identity?.email, true) ?? existing.email,
    searchStatus: resolveNextSearchStatus(identity?.searchStatus, existing.search_status)
  }
}

export function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback
  return Math.min(max, Math.max(min, Math.round(val)))
}

export function mergeAutoAuthSecret(
  existing: PlatformAutoAuthSecret | null,
  input: SaveAutoAuthInput
): PlatformAutoAuthSecret | null {
  const merged: PlatformAutoAuthSecret = {
    ...(input.email?.trim()
      ? { email: input.email.trim() }
      : existing?.email
        ? { email: existing.email }
        : {}),
    ...(input.usernameHandle?.trim()
      ? { usernameHandle: input.usernameHandle.trim() }
      : existing?.usernameHandle
        ? { usernameHandle: existing.usernameHandle }
        : {}),
    ...(input.password
      ? { password: input.password }
      : existing?.password
        ? { password: existing.password }
        : {}),
    ...(input.pin?.trim()
      ? { pin: input.pin.trim() }
      : existing?.pin
        ? { pin: existing.pin }
        : {})
  }
  return merged.email || merged.usernameHandle || merged.password || merged.pin ? merged : null
}

export function readRowAutoAuth(
  secretBox: SecretBox,
  autoAuthEncrypted: string | null
): PlatformAutoAuthSecret | null {
  if (!autoAuthEncrypted) return null
  try {
    const parsed = JSON.parse(secretBox.decrypt(autoAuthEncrypted)) as unknown
    if (!parsed || typeof parsed !== 'object') return null
    const obj = parsed as Record<string, unknown>
    const out: PlatformAutoAuthSecret = {}
    if (typeof obj.email === 'string' && obj.email.trim()) out.email = obj.email.trim()
    if (typeof obj.usernameHandle === 'string' && obj.usernameHandle.trim()) {
      out.usernameHandle = obj.usernameHandle.trim()
    }
    if (typeof obj.password === 'string' && obj.password) out.password = obj.password
    if (typeof obj.pin === 'string' && obj.pin.trim()) out.pin = obj.pin.trim()
    return Object.keys(out).length > 0 ? out : null
  } catch {
    return null
  }
}

export function readLegacyXAutoAuthFromDb(
  db: Db,
  secretBox: SecretBox
): PlatformAutoAuthSecret | null {
  const row = db
    .prepare('SELECT auto_auth_encrypted FROM platform_credentials WHERE platform = ?')
    .get('x') as { auto_auth_encrypted: string | null } | undefined
  return row?.auto_auth_encrypted ? readRowAutoAuth(secretBox, row.auto_auth_encrypted) : null
}

export function syncDefaultRowToLegacyDb(db: Db, row: XAccountRow | null): void {
  if (!row || row.is_default !== 1) return

  const now = new Date().toISOString()
  if (!row.cookie_encrypted && !row.auto_auth_encrypted) {
    db.prepare('DELETE FROM platform_credentials WHERE platform = ?').run('x')
    return
  }
  db.prepare(
    `INSERT INTO platform_credentials (platform, cookie_encrypted, auto_auth_encrypted, updated_at)
     VALUES ('x', ?, ?, ?)
     ON CONFLICT(platform) DO UPDATE SET
       cookie_encrypted = excluded.cookie_encrypted,
       auto_auth_encrypted = excluded.auto_auth_encrypted,
       updated_at = excluded.updated_at`
  ).run(row.cookie_encrypted, row.auto_auth_encrypted, now)
}

export function toAccountView(
  secretBox: SecretBox,
  row: XAccountRow,
  busy: boolean
): XAccountView {
  const autoAuth = readRowAutoAuth(secretBox, row.auto_auth_encrypted)
  let cookieMasked: string | null = null
  if (row.cookie_encrypted) {
    try {
      cookieMasked = maskSecret(secretBox.decrypt(row.cookie_encrypted))
    } catch {
      cookieMasked = '****（无法解密）'
    }
  }

  const today = todayYmdLocal()
  const nowIso = new Date().toISOString()
  let healthStatus: XAccountHealthStatus = row.health_status
  if (healthStatus === 'cooldown' && row.cooldown_until && row.cooldown_until <= nowIso) {
    healthStatus = row.cookie_encrypted ? 'ready' : 'unknown'
  }

  return {
    id: row.id,
    label: row.label,
    role: row.role,
    enabled: row.enabled === 1,
    isDefault: row.is_default === 1,
    handle: row.handle,
    displayName: row.display_name,
    xUserId: row.x_user_id,
    avatarUrl: row.avatar_url,
    email: row.email?.trim() || autoAuth?.email?.trim() || null,
    hasCookie: Boolean(row.cookie_encrypted),
    cookieMasked,
    hasAutoAuth: Boolean(autoAuth?.email || autoAuth?.password || autoAuth?.usernameHandle),
    autoEmailMasked: autoAuth?.email ? maskEmail(autoAuth.email) : null,
    hasAutoPin: Boolean(autoAuth?.pin),
    healthStatus,
    searchStatus: row.search_status ?? 'unknown',
    cooldownUntil: healthStatus === 'cooldown' ? row.cooldown_until : null,
    consecutive429: row.consecutive_429,
    requestsToday: row.requests_day === today ? row.requests_today : 0,
    lastUsedAt: row.last_used_at,
    lastCheckedAt: row.last_checked_at,
    lastError: row.last_error,
    busy,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

export function readSchedulerConfig(db: Db): XSchedulerConfig {
  const row = db
    .prepare('SELECT value_json FROM settings WHERE key = ?')
    .get(SCHEDULER_SETTINGS_KEY) as { value_json: string } | undefined
  if (!row) return { ...DEFAULT_SCHEDULER_CONFIG }
  try {
    const parsed = JSON.parse(row.value_json) as Partial<XSchedulerConfig>
    return {
      maxConcurrent: clampInt(parsed.maxConcurrent, 1, 4, DEFAULT_SCHEDULER_CONFIG.maxConcurrent),
      allowMainFallback:
        typeof parsed.allowMainFallback === 'boolean'
          ? parsed.allowMainFallback
          : DEFAULT_SCHEDULER_CONFIG.allowMainFallback,
      cooldownBaseMinutes: clampInt(
        parsed.cooldownBaseMinutes,
        5,
        120,
        DEFAULT_SCHEDULER_CONFIG.cooldownBaseMinutes
      )
    }
  } catch {
    return { ...DEFAULT_SCHEDULER_CONFIG }
  }
}

export function writeSchedulerConfig(db: Db, patch: Partial<XSchedulerConfig>): XSchedulerConfig {
  const current = readSchedulerConfig(db)
  const next: XSchedulerConfig = {
    maxConcurrent: clampInt(patch.maxConcurrent, 1, 4, current.maxConcurrent),
    allowMainFallback:
      typeof patch.allowMainFallback === 'boolean'
        ? patch.allowMainFallback
        : current.allowMainFallback,
    cooldownBaseMinutes: clampInt(patch.cooldownBaseMinutes, 5, 120, current.cooldownBaseMinutes)
  }

  const now = new Date().toISOString()
  db.prepare(
    `INSERT INTO settings (key, value_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
  ).run(SCHEDULER_SETTINGS_KEY, JSON.stringify(next), now)

  return next
}
