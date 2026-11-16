import type { Db } from '../../infra/db/connection.js'
import { maskSecret, type SecretBox } from './crypto.js'

export const PLATFORM_NAMES = ['bilibili', 'douyin', 'xiaohongshu'] as const
export type PlatformName = (typeof PLATFORM_NAMES)[number]

export type PlatformCredentialView = {
  platform: PlatformName
  hasCookie: boolean
  cookieMasked: string | null
  hasXsecToken: boolean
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
  expires_at: string | null
  updated_at: string
}

export function isPlatformName(value: string): value is PlatformName {
  return (PLATFORM_NAMES as readonly string[]).includes(value)
}

export class PlatformCredentialService {
  constructor(
    private readonly db: Db,
    private readonly secretBox: SecretBox
  ) {}

  save(platform: PlatformName, input: SaveCredentialInput): PlatformCredentialView {
    const cookieEncrypted = this.secretBox.encrypt(input.cookie.trim())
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

  get(platform: PlatformName): PlatformCredentialView {
    const row = this.row(platform)
    if (!row || !row.cookie_encrypted) {
      return {
        platform,
        hasCookie: false,
        cookieMasked: null,
        hasXsecToken: false,
        expiresAt: null,
        updatedAt: null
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
      expiresAt: row.expires_at,
      updatedAt: row.updated_at
    }
  }

  list(): PlatformCredentialView[] {
    return PLATFORM_NAMES.map((platform) => this.get(platform))
  }

  remove(platform: PlatformName): void {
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

  private row(platform: PlatformName): CredentialRow | null {
    const row = this.db
      .prepare('SELECT * FROM platform_credentials WHERE platform = ?')
      .get(platform) as CredentialRow | undefined
    return row ?? null
  }
}
