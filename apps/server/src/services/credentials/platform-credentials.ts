import type { Db } from '../../infra/db/connection.js'
import { maskSecret, type SecretBox } from './crypto.js'

export const PLATFORM_NAMES = ['bilibili', 'douyin', 'xiaohongshu', 'taobao', 'jd', 'x'] as const
export type PlatformName = (typeof PLATFORM_NAMES)[number]

export type PlatformAutoAuthSecret = {
  email?: string
  usernameHandle?: string
  password?: string
  pin?: string
}

export type SaveAutoAuthInput = PlatformAutoAuthSecret

export type PlatformCredentialView = {
  platform: PlatformName
  hasCookie: boolean
  cookieMasked: string | null
  hasXsecToken: boolean
  hasAutoAuth: boolean
  autoEmailMasked: string | null
  hasAutoPin: boolean
  expiresAt: string | null
  updatedAt: string | null
}

export type SaveCredentialInput = {
  cookie: string
  xsecToken?: string
  expiresAt?: string
}

type CredentialRow = {
  platform: string
  cookie_encrypted: string | null
  xsec_token_encrypted: string | null
  auto_auth_encrypted: string | null
  expires_at: string | null
  updated_at: string
}

export function isPlatformName(value: string): value is PlatformName {
  return (PLATFORM_NAMES as readonly string[]).includes(value)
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

function validateXCookie(cookieHeader: string): void {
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

function maskEmail(email: string): string {
  const trimmed = email.trim()
  const at = trimmed.indexOf('@')
  if (at <= 0) return maskSecret(trimmed)
  const local = trimmed.slice(0, at)
  const domain = trimmed.slice(at + 1)
  const prefix = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2)
  return `${prefix}***@${domain}`
}

function cleanEnvValue(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  let val = raw.trim()
  if (
    val.length >= 2 &&
    ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'")))
  ) {
    val = val.slice(1, -1).trim()
  }
  return val || undefined
}

export class PlatformCredentialService {
  constructor(
    private readonly db: Db,
    private readonly secretBox: SecretBox
  ) {}

  save(platform: PlatformName, input: SaveCredentialInput): PlatformCredentialView {
    const trimmedCookie = input.cookie.trim()
    if (platform === 'x') {
      validateXCookie(trimmedCookie)
    }

    const cookieEncrypted = this.secretBox.encrypt(trimmedCookie)
    const xsecEncrypted = input.xsecToken?.trim()
      ? this.secretBox.encrypt(input.xsecToken.trim())
      : null
    const now = new Date().toISOString()

    this.db
      .prepare(
        `INSERT INTO platform_credentials (platform, cookie_encrypted, xsec_token_encrypted, expires_at, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(platform) DO UPDATE SET
           cookie_encrypted = excluded.cookie_encrypted,
           xsec_token_encrypted = COALESCE(excluded.xsec_token_encrypted, platform_credentials.xsec_token_encrypted),
           expires_at = COALESCE(excluded.expires_at, platform_credentials.expires_at),
           updated_at = excluded.updated_at`
      )
      .run(platform, cookieEncrypted, xsecEncrypted, input.expiresAt ?? null, now)

    return this.get(platform)
  }

  /** 保存加密后的自动登录凭据；留空字段沿用已存值，避免更新 PIN/Handle 时丢失原密码。 */
  saveAutoAuth(platform: PlatformName, input: SaveAutoAuthInput): PlatformCredentialView {
    const existing = this.readDbAutoAuth(this.row(platform)) ?? {}
    const merged: PlatformAutoAuthSecret = {
      ...(input.email?.trim() ? { email: input.email.trim() } : existing.email ? { email: existing.email } : {}),
      ...(input.usernameHandle?.trim()
        ? { usernameHandle: input.usernameHandle.trim() }
        : existing.usernameHandle
          ? { usernameHandle: existing.usernameHandle }
          : {}),
      ...(input.password ? { password: input.password } : existing.password ? { password: existing.password } : {}),
      ...(input.pin?.trim() ? { pin: input.pin.trim() } : existing.pin ? { pin: existing.pin } : {})
    }

    if (!merged.email && !merged.usernameHandle && !merged.password && !merged.pin) {
      throw Object.assign(new Error('请至少填写一项自动登录凭据'), {
        code: 'INVALID_ARGUMENT',
        statusCode: 400
      })
    }

    const encrypted = this.secretBox.encrypt(JSON.stringify(merged))
    const now = new Date().toISOString()

    this.db
      .prepare(
        `INSERT INTO platform_credentials (platform, auto_auth_encrypted, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(platform) DO UPDATE SET
           auto_auth_encrypted = excluded.auto_auth_encrypted,
           updated_at = excluded.updated_at`
      )
      .run(platform, encrypted, now)

    return this.get(platform)
  }

  /** 仅清空自动登录凭据，保留已保存 Cookie。 */
  clearAutoAuth(platform: PlatformName): PlatformCredentialView {
    const row = this.row(platform)
    if (row?.cookie_encrypted) {
      this.db
        .prepare('UPDATE platform_credentials SET auto_auth_encrypted = NULL, updated_at = ? WHERE platform = ?')
        .run(new Date().toISOString(), platform)
    } else if (row) {
      this.db.prepare('DELETE FROM platform_credentials WHERE platform = ?').run(platform)
    }
    return this.get(platform)
  }

  /** 仅在服务内解密供自动化登录使用；X 在库内为空时按内存环境变量回退，不落库不外露。 */
  resolveAutoAuth(platform: PlatformName): PlatformAutoAuthSecret | null {
    const fromDb = this.readDbAutoAuth(this.row(platform))
    if (fromDb) return fromDb

    if (platform === 'x') {
      const email = cleanEnvValue(process.env.X_LOGIN_EMAIL)
      const password = cleanEnvValue(process.env.X_LOGIN_PASSWORD)
      const pin = cleanEnvValue(process.env.X_LOGIN_PIN)
      if (email || password || pin) {
        return {
          ...(email ? { email } : {}),
          ...(password ? { password } : {}),
          ...(pin ? { pin } : {})
        }
      }
    }
    return null
  }

  get(platform: PlatformName): PlatformCredentialView {
    const row = this.row(platform)
    const autoAuth = this.readDbAutoAuth(row)
    const hasAutoAuth = Boolean(autoAuth?.email || autoAuth?.password || autoAuth?.usernameHandle)
    const autoEmailMasked = autoAuth?.email ? maskEmail(autoAuth.email) : null
    const hasAutoPin = Boolean(autoAuth?.pin)

    if (!row || !row.cookie_encrypted) {
      return {
        platform,
        hasCookie: false,
        cookieMasked: null,
        hasXsecToken: false,
        hasAutoAuth,
        autoEmailMasked,
        hasAutoPin,
        expiresAt: null,
        updatedAt: row?.updated_at ?? null
      }
    }

    let masked: string | null = null
    try {
      masked = maskSecret(this.secretBox.decrypt(row.cookie_encrypted))
    } catch {
      masked = '****（无法解密）'
    }

    return {
      platform,
      hasCookie: true,
      cookieMasked: masked,
      hasXsecToken: Boolean(row.xsec_token_encrypted),
      hasAutoAuth,
      autoEmailMasked,
      hasAutoPin,
      expiresAt: row.expires_at,
      updatedAt: row.updated_at
    }
  }

  list(): PlatformCredentialView[] {
    return PLATFORM_NAMES.map((platform) => this.get(platform))
  }

  remove(platform: PlatformName): void {
    const row = this.row(platform)
    if (row?.auto_auth_encrypted) {
      this.db
        .prepare(
          'UPDATE platform_credentials SET cookie_encrypted = NULL, xsec_token_encrypted = NULL, expires_at = NULL, updated_at = ? WHERE platform = ?'
        )
        .run(new Date().toISOString(), platform)
      return
    }
    this.db.prepare('DELETE FROM platform_credentials WHERE platform = ?').run(platform)
  }

  resolveCookie(platform: PlatformName): string | null {
    const row = this.row(platform)
    if (!row?.cookie_encrypted) return null
    try {
      return this.secretBox.decrypt(row.cookie_encrypted)
    } catch {
      return null
    }
  }

  resolveXsecToken(platform: PlatformName): string | null {
    const row = this.row(platform)
    if (!row?.xsec_token_encrypted) return null
    try {
      return this.secretBox.decrypt(row.xsec_token_encrypted)
    } catch {
      return null
    }
  }

  private readDbAutoAuth(row: CredentialRow | null): PlatformAutoAuthSecret | null {
    if (!row?.auto_auth_encrypted) return null
    try {
      const parsed = JSON.parse(this.secretBox.decrypt(row.auto_auth_encrypted)) as unknown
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

  private row(platform: PlatformName): CredentialRow | null {
    const row = this.db
      .prepare('SELECT * FROM platform_credentials WHERE platform = ?')
      .get(platform) as CredentialRow | undefined
    return row ?? null
  }
}
