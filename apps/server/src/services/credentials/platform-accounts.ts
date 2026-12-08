import { randomUUID } from 'node:crypto'
import { existsSync, rmSync } from 'node:fs'
import {
  SOCIAL_ACCOUNT_PLATFORMS,
  type PlatformAccountBucketSummary,
  type PlatformAccountHealthStatus,
  type PlatformAccountRole,
  type PlatformAccountView,
  type PlatformAccountsOverview,
  type SocialAccountPlatform
} from '@goodnews/contracts'
import type { Db } from '../../infra/db/connection.js'
import { maskSecret, type SecretBox } from './crypto.js'
import type { PlatformCredentialService } from './platform-credentials.js'
import {
  extractIdentityFromCookie,
  extractImportantCookieKeys,
  isSocialAccountPlatform,
  resolvePlatformProfileDir,
  verifyPlatformSession,
  type PlatformIdentitySnapshot
} from './platform-identity.js'
import { todayYmdLocal } from './x-account-utils.js'

type PlatformAccountRow = {
  id: string
  platform: SocialAccountPlatform
  label: string
  role: PlatformAccountRole
  enabled: number
  is_default: number
  nickname: string | null
  handle: string | null
  account_uid: string | null
  avatar_url: string | null
  login_meta_json: string
  cookie_encrypted: string | null
  xsec_token_encrypted: string | null
  health_status: PlatformAccountHealthStatus
  cooldown_until: string | null
  requests_today: number
  requests_day: string | null
  last_login_at: string | null
  last_used_at: string | null
  last_checked_at: string | null
  last_error: string | null
  created_at: string
  updated_at: string
}

export type CreatePlatformAccountInput = {
  platform: SocialAccountPlatform
  label?: string
  role?: PlatformAccountRole
  cookie?: string
  xsecToken?: string
  isDefault?: boolean
}

export type UpdatePlatformAccountInput = {
  label?: string
  role?: PlatformAccountRole
  enabled?: boolean
  isDefault?: boolean
}

export type ActivePlatformAuth = {
  id: string
  label: string
  nickname: string | null
  cookie: string | null
  xsecToken: string | null
  profileDir: string
}

function parseLoginMeta(raw: string): Record<string, string | number | boolean> {
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, string | number | boolean> = {}
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
        out[k] = v
      }
    }
    return out
  } catch {
    return {}
  }
}

export class PlatformAccountService {
  constructor(
    private readonly db: Db,
    private readonly secretBox: SecretBox,
    private readonly legacyCredentials: PlatformCredentialService,
    private readonly dataDir: string
  ) {
    this.ensureLegacySynced()
  }

  /** 启动时自动将 platform_credentials 中已有的五大平台旧凭据迁入账号池默认位 */
  ensureLegacySynced(): void {
    const now = new Date().toISOString()
    for (const platform of SOCIAL_ACCOUNT_PLATFORMS) {
      const cnt = (
        this.db.prepare('SELECT COUNT(*) AS cnt FROM platform_accounts WHERE platform = ?').get(platform) as {
          cnt: number
        }
      ).cnt
      if (cnt > 0) continue

      const legacyCookie = this.legacyCredentials.resolveCookie(platform)
      const legacyXsec = this.legacyCredentials.resolveXsecToken(platform)
      if (!legacyCookie && !legacyXsec) continue

      const identity = extractIdentityFromCookie(platform, legacyCookie)
      this.db
        .prepare(
          `INSERT OR IGNORE INTO platform_accounts (
             id, platform, label, role, enabled, is_default,
             nickname, handle, account_uid, avatar_url, login_meta_json,
             cookie_encrypted, xsec_token_encrypted, health_status,
             last_login_at, created_at, updated_at
           ) VALUES (?, ?, '默认账号', 'main', 1, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          `${platform}-default`,
          platform,
          identity.nickname ?? null,
          identity.handle ?? null,
          identity.accountUid ?? null,
          identity.avatarUrl ?? null,
          JSON.stringify(identity.loginMeta ?? {}),
          legacyCookie ? this.secretBox.encrypt(legacyCookie) : null,
          legacyXsec ? this.secretBox.encrypt(legacyXsec) : null,
          legacyCookie ? 'ready' : 'unknown',
          legacyCookie ? now : null,
          now,
          now
        )
    }
  }

  /** 旧版 /platforms/:platform/auth 写入或删除时同步默认账号 */
  syncFromLegacy(platform: SocialAccountPlatform): void {
    const legacyCookie = this.legacyCredentials.resolveCookie(platform)
    const legacyXsec = this.legacyCredentials.resolveXsecToken(platform)
    const defRow = this.defaultRow(platform)
    const now = new Date().toISOString()

    if (!defRow) {
      if (!legacyCookie && !legacyXsec) return
      const identity = extractIdentityFromCookie(platform, legacyCookie)
      this.db
        .prepare(
          `INSERT INTO platform_accounts (
             id, platform, label, role, enabled, is_default,
             nickname, handle, account_uid, avatar_url, login_meta_json,
             cookie_encrypted, xsec_token_encrypted, health_status,
             last_login_at, created_at, updated_at
           ) VALUES (?, ?, '默认账号', 'main', 1, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          `${platform}-default`,
          platform,
          identity.nickname ?? null,
          identity.handle ?? null,
          identity.accountUid ?? null,
          identity.avatarUrl ?? null,
          JSON.stringify(identity.loginMeta ?? {}),
          legacyCookie ? this.secretBox.encrypt(legacyCookie) : null,
          legacyXsec ? this.secretBox.encrypt(legacyXsec) : null,
          legacyCookie ? 'ready' : 'unknown',
          legacyCookie ? now : null,
          now,
          now
        )
      return
    }

    const identity = extractIdentityFromCookie(platform, legacyCookie)
    const nextHealth: PlatformAccountHealthStatus = legacyCookie
      ? defRow.health_status === 'cooldown'
        ? 'cooldown'
        : 'ready'
      : 'unknown'
    this.db
      .prepare(
        `UPDATE platform_accounts
         SET cookie_encrypted = ?, xsec_token_encrypted = ?,
             nickname = COALESCE(?, nickname), handle = COALESCE(?, handle),
             account_uid = COALESCE(?, account_uid),
             health_status = ?, last_login_at = COALESCE(last_login_at, ?), updated_at = ?
         WHERE id = ?`
      )
      .run(
        legacyCookie ? this.secretBox.encrypt(legacyCookie) : null,
        legacyXsec ? this.secretBox.encrypt(legacyXsec) : null,
        identity.nickname ?? null,
        identity.handle ?? null,
        identity.accountUid ?? null,
        nextHealth,
        legacyCookie ? now : null,
        now,
        defRow.id
      )
  }

  private syncDefaultToLegacy(platform: SocialAccountPlatform): void {
    const defRow = this.defaultRow(platform)
    if (!defRow || !defRow.cookie_encrypted) {
      this.legacyCredentials.remove(platform)
      return
    }
    try {
      const cookie = this.secretBox.decrypt(defRow.cookie_encrypted)
      const xsec = defRow.xsec_token_encrypted ? this.secretBox.decrypt(defRow.xsec_token_encrypted) : undefined
      this.legacyCredentials.save(platform, { cookie, ...(xsec ? { xsecToken: xsec } : {}) })
    } catch {
      this.legacyCredentials.remove(platform)
    }
  }

  list(platform?: SocialAccountPlatform, isBusy?: (accountId: string) => boolean): PlatformAccountView[] {
    const rows = (
      platform
        ? this.db
            .prepare(
              `SELECT * FROM platform_accounts WHERE platform = ?
               ORDER BY is_default DESC, CASE WHEN role = 'main' THEN 0 ELSE 1 END, created_at ASC`
            )
            .all(platform)
        : this.db
            .prepare(
              `SELECT * FROM platform_accounts
               ORDER BY platform ASC, is_default DESC, CASE WHEN role = 'main' THEN 0 ELSE 1 END, created_at ASC`
            )
            .all()
    ) as PlatformAccountRow[]
    return rows.map((row) => this.toView(row, Boolean(isBusy?.(row.id))))
  }

  get(id: string, isBusy?: (accountId: string) => boolean): PlatformAccountView | null {
    const row = this.rowById(id)
    return row ? this.toView(row, Boolean(isBusy?.(row.id))) : null
  }

  getOverview(
    platform?: SocialAccountPlatform,
    isBusy?: (accountId: string) => boolean
  ): PlatformAccountsOverview {
    const items = this.list(platform, isBusy)
    const emptyBucket = (): PlatformAccountBucketSummary => ({ total: 0, ready: 0, expired: 0, cooldown: 0 })
    const byPlatform: Record<SocialAccountPlatform, PlatformAccountBucketSummary> = {
      bilibili: emptyBucket(),
      douyin: emptyBucket(),
      xiaohongshu: emptyBucket(),
      taobao: emptyBucket(),
      jd: emptyBucket()
    }

    let ready = 0
    let expired = 0
    let cooldown = 0
    let unverified = 0
    const nowIso = new Date().toISOString()

    for (const item of items) {
      const bucket = byPlatform[item.platform]
      bucket.total += 1
      const coolingActive =
        item.healthStatus === 'cooldown' && Boolean(item.cooldownUntil && item.cooldownUntil > nowIso)
      if (coolingActive) {
        bucket.cooldown += 1
        cooldown += 1
      } else if (item.healthStatus === 'expired') {
        bucket.expired += 1
        expired += 1
      } else if (item.enabled && item.hasCookie && item.healthStatus === 'ready') {
        bucket.ready += 1
        ready += 1
      } else {
        unverified += 1
      }
    }

    return {
      items,
      byPlatform,
      summary: { total: items.length, ready, expired, cooldown, unverified }
    }
  }

  create(input: CreatePlatformAccountInput): PlatformAccountView {
    if (!isSocialAccountPlatform(input.platform)) {
      throw Object.assign(new Error('不支持的平台'), { code: 'INVALID_ARGUMENT', statusCode: 400 })
    }
    const cnt = (
      this.db.prepare('SELECT COUNT(*) AS cnt FROM platform_accounts WHERE platform = ?').get(input.platform) as {
        cnt: number
      }
    ).cnt
    const isFirst = cnt === 0
    const id = isFirst ? `${input.platform}-default` : `${input.platform}-${randomUUID().slice(0, 8)}`
    const label = input.label?.trim() || (isFirst ? '默认账号' : `采集号 ${cnt + 1}`)
    const role: PlatformAccountRole = input.role ?? (isFirst ? 'main' : 'worker')
    const makeDefault = Boolean(input.isDefault) || isFirst
    const trimmedCookie = input.cookie?.trim() || ''
    const trimmedXsec = input.xsecToken?.trim() || ''
    const identity = extractIdentityFromCookie(input.platform, trimmedCookie)
    const now = new Date().toISOString()

    this.db.transaction(() => {
      if (makeDefault) {
        this.db
          .prepare('UPDATE platform_accounts SET is_default = 0 WHERE platform = ? AND is_default = 1')
          .run(input.platform)
      }
      this.db
        .prepare(
          `INSERT INTO platform_accounts (
             id, platform, label, role, enabled, is_default,
             nickname, handle, account_uid, avatar_url, login_meta_json,
             cookie_encrypted, xsec_token_encrypted, health_status,
             last_login_at, created_at, updated_at
           ) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          input.platform,
          label,
          role,
          makeDefault ? 1 : 0,
          identity.nickname ?? null,
          identity.handle ?? null,
          identity.accountUid ?? null,
          identity.avatarUrl ?? null,
          JSON.stringify(identity.loginMeta ?? {}),
          trimmedCookie ? this.secretBox.encrypt(trimmedCookie) : null,
          trimmedXsec ? this.secretBox.encrypt(trimmedXsec) : null,
          trimmedCookie ? 'ready' : 'unknown',
          trimmedCookie ? now : null,
          now,
          now
        )
    })()

    if (makeDefault) this.syncDefaultToLegacy(input.platform)
    return this.requireView(id)
  }

  update(id: string, input: UpdatePlatformAccountInput): PlatformAccountView {
    const existing = this.requireRow(id)
    const label = input.label !== undefined ? input.label.trim() || existing.label : existing.label
    const role = input.role ?? existing.role
    const enabled = input.enabled !== undefined ? (input.enabled ? 1 : 0) : existing.enabled
    const now = new Date().toISOString()

    this.db.transaction(() => {
      if (input.isDefault) {
        this.db
          .prepare('UPDATE platform_accounts SET is_default = 0 WHERE platform = ? AND is_default = 1')
          .run(existing.platform)
      }
      this.db
        .prepare(
          `UPDATE platform_accounts
           SET label = ?, role = ?, enabled = ?, is_default = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(label, role, enabled, input.isDefault ? 1 : existing.is_default, now, id)
    })()

    if (input.isDefault) this.syncDefaultToLegacy(existing.platform)
    return this.requireView(id)
  }

  saveCookie(
    id: string,
    cookie: string,
    options?: {
      xsecToken?: string
      identity?: PlatformIdentitySnapshot
      markLoggedIn?: boolean
      healthStatus?: PlatformAccountHealthStatus
    }
  ): PlatformAccountView {
    const existing = this.requireRow(id)
    const trimmed = cookie.trim()
    if (!trimmed) {
      throw Object.assign(new Error('Cookie 不能为空'), { code: 'INVALID_ARGUMENT', statusCode: 400 })
    }
    const baseIdentity = extractIdentityFromCookie(existing.platform, trimmed)
    const inc = options?.identity
    const incomingUid = inc?.accountUid || baseIdentity.accountUid || null
    const switchedUser = Boolean(incomingUid && existing.account_uid && incomingUid !== existing.account_uid)

    const nextNick = inc?.nickname || baseIdentity.nickname || (switchedUser ? null : existing.nickname)
    const nextHandle = inc?.handle || baseIdentity.handle || (switchedUser ? null : existing.handle)
    const nextUid = incomingUid || (switchedUser ? null : existing.account_uid)
    const nextAvatar = inc?.avatarUrl || baseIdentity.avatarUrl || (switchedUser ? null : existing.avatar_url)
    const prevMeta = switchedUser ? {} : parseLoginMeta(existing.login_meta_json)
    const mergedMeta = { ...prevMeta, ...(baseIdentity.loginMeta ?? {}), ...(inc?.loginMeta ?? {}) }

    const xsecEnc = options?.xsecToken?.trim()
      ? this.secretBox.encrypt(options.xsecToken.trim())
      : existing.xsec_token_encrypted
    const now = new Date().toISOString()

    this.db
      .prepare(
        `UPDATE platform_accounts
         SET cookie_encrypted = ?, xsec_token_encrypted = ?,
             nickname = ?, handle = ?, account_uid = ?, avatar_url = ?, login_meta_json = ?,
             health_status = ?, cooldown_until = NULL, last_error = NULL,
             last_login_at = ?, last_checked_at = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        this.secretBox.encrypt(trimmed),
        xsecEnc,
        nextNick,
        nextHandle,
        nextUid,
        nextAvatar,
        JSON.stringify(mergedMeta),
        options?.healthStatus ?? 'ready',
        options?.markLoggedIn !== false ? now : existing.last_login_at,
        now,
        now,
        id
      )

    if (existing.is_default === 1) this.syncDefaultToLegacy(existing.platform)
    return this.requireView(id)
  }

  clearCookie(id: string): PlatformAccountView {
    const existing = this.requireRow(id)
    const now = new Date().toISOString()
    this.db
      .prepare(
        `UPDATE platform_accounts
         SET cookie_encrypted = NULL, xsec_token_encrypted = NULL,
             health_status = 'unknown', cooldown_until = NULL, last_error = NULL, updated_at = ?
         WHERE id = ?`
      )
      .run(now, id)
    if (existing.is_default === 1) this.syncDefaultToLegacy(existing.platform)
    return this.requireView(id)
  }

  async verifyAccount(id: string, options?: { fetchFn?: typeof fetch }): Promise<PlatformAccountView> {
    const existing = this.requireRow(id)
    const cookie = this.decryptField(existing.cookie_encrypted)
    const now = new Date().toISOString()
    if (!cookie) {
      this.db
        .prepare(
          `UPDATE platform_accounts
           SET health_status = 'unknown', last_checked_at = ?, last_error = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(now, '尚未保存 Cookie，请先浏览器登录或粘贴 Cookie', now, id)
      return this.requireView(id)
    }

    const res = await verifyPlatformSession(existing.platform, cookie, options)
    const inc = res.identity
    const prevMeta = parseLoginMeta(existing.login_meta_json)
    const nextMeta = { ...prevMeta, ...(inc?.loginMeta ?? {}) }
    const nextError = res.status === 'ready' ? null : res.message
    const cooldownUntil =
      res.status === 'cooldown' ? new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString() : null

    this.db
      .prepare(
        `UPDATE platform_accounts
         SET nickname = COALESCE(?, nickname),
             handle = COALESCE(?, handle),
             account_uid = COALESCE(?, account_uid),
             avatar_url = COALESCE(?, avatar_url),
             login_meta_json = ?,
             health_status = ?,
             cooldown_until = ?,
             last_checked_at = ?,
             last_error = ?,
             updated_at = ?
         WHERE id = ?`
      )
      .run(
        inc?.nickname ?? null,
        inc?.handle ?? null,
        inc?.accountUid ?? null,
        inc?.avatarUrl ?? null,
        JSON.stringify(nextMeta),
        res.status,
        cooldownUntil,
        now,
        nextError,
        now,
        id
      )

    return this.requireView(id)
  }

  async verifyAllAccounts(
    platform?: SocialAccountPlatform,
    options?: { fetchFn?: typeof fetch; isBusy?: (id: string) => boolean }
  ): Promise<PlatformAccountsOverview> {
    const items = this.list(platform)
    for (const item of items) {
      if (!item.hasCookie) continue
      await this.verifyAccount(item.id, options)
    }
    return this.getOverview(platform, options?.isBusy)
  }

  resetHealth(id: string): PlatformAccountView {
    const existing = this.requireRow(id)
    const nextHealth: PlatformAccountHealthStatus = existing.cookie_encrypted ? 'ready' : 'unknown'
    this.db
      .prepare(
        `UPDATE platform_accounts
         SET health_status = ?, cooldown_until = NULL, last_error = NULL, updated_at = ?
         WHERE id = ?`
      )
      .run(nextHealth, new Date().toISOString(), id)
    return this.requireView(id)
  }

  remove(id: string): boolean {
    const existing = this.rowById(id)
    if (!existing) return false

    this.db.transaction(() => {
      this.db.prepare('DELETE FROM platform_accounts WHERE id = ?').run(id)
      if (existing.is_default === 1) {
        const replacement = this.db
          .prepare('SELECT id FROM platform_accounts WHERE platform = ? ORDER BY created_at ASC LIMIT 1')
          .get(existing.platform) as { id: string } | undefined
        if (replacement) {
          this.db.prepare('UPDATE platform_accounts SET is_default = 1 WHERE id = ?').run(replacement.id)
        }
      }
    })()

    if (id !== `${existing.platform}-default`) {
      const profileDir = resolvePlatformProfileDir(this.dataDir, existing.platform, id)
      if (existsSync(profileDir)) {
        rmSync(profileDir, { recursive: true, force: true })
      }
    }
    this.syncDefaultToLegacy(existing.platform)
    return true
  }

  resolveActiveAccount(
    platform: SocialAccountPlatform,
    preferredAccountId?: string
  ): ActivePlatformAuth | null {
    const rows = this.db
      .prepare(
        `SELECT * FROM platform_accounts
         WHERE platform = ? AND enabled = 1
         ORDER BY is_default DESC, CASE WHEN role = 'main' THEN 0 ELSE 1 END, created_at ASC`
      )
      .all(platform) as PlatformAccountRow[]
    if (rows.length === 0) return null

    const nowIso = new Date().toISOString()
    const isSelectable = (row: PlatformAccountRow) => {
      if (row.health_status === 'expired') return false
      if (row.health_status === 'cooldown' && row.cooldown_until && row.cooldown_until > nowIso) return false
      return true
    }

    let picked: PlatformAccountRow | undefined
    if (preferredAccountId?.trim()) {
      picked = rows.find((r) => r.id === preferredAccountId.trim())
    }
    if (!picked) {
      picked =
        rows.find((r) => r.is_default === 1 && isSelectable(r)) ??
        rows.find((r) => Boolean(r.cookie_encrypted) && isSelectable(r)) ??
        rows.find((r) => r.is_default === 1) ??
        rows[0]
    }
    if (!picked) return null

    return {
      id: picked.id,
      label: picked.label,
      nickname: picked.nickname,
      cookie: this.decryptField(picked.cookie_encrypted),
      xsecToken: this.decryptField(picked.xsec_token_encrypted),
      profileDir: resolvePlatformProfileDir(this.dataDir, platform, picked.id)
    }
  }

  recordUsage(id: string): void {
    const existing = this.rowById(id)
    if (!existing) return
    const today = todayYmdLocal()
    const nextCount = existing.requests_day === today ? existing.requests_today + 1 : 1
    const now = new Date().toISOString()
    this.db
      .prepare(
        'UPDATE platform_accounts SET requests_today = ?, requests_day = ?, last_used_at = ?, updated_at = ? WHERE id = ?'
      )
      .run(nextCount, today, now, now, id)
  }

  private rowById(id: string): PlatformAccountRow | null {
    const row = this.db.prepare('SELECT * FROM platform_accounts WHERE id = ?').get(id) as
      | PlatformAccountRow
      | undefined
    return row ?? null
  }

  private defaultRow(platform: SocialAccountPlatform): PlatformAccountRow | null {
    const row = this.db
      .prepare('SELECT * FROM platform_accounts WHERE platform = ? ORDER BY is_default DESC, created_at ASC LIMIT 1')
      .get(platform) as PlatformAccountRow | undefined
    return row ?? null
  }

  private requireRow(id: string): PlatformAccountRow {
    const row = this.rowById(id)
    if (!row) {
      throw Object.assign(new Error('平台账号不存在'), { code: 'NOT_FOUND', statusCode: 404 })
    }
    return row
  }

  private requireView(id: string): PlatformAccountView {
    return this.toView(this.requireRow(id), false)
  }

  private decryptField(encrypted: string | null): string | null {
    if (!encrypted) return null
    try {
      return this.secretBox.decrypt(encrypted)
    } catch {
      return null
    }
  }

  private toView(row: PlatformAccountRow, busy: boolean): PlatformAccountView {
    const cookie = this.decryptField(row.cookie_encrypted)
    const today = todayYmdLocal()
    const nowIso = new Date().toISOString()
    let healthStatus = row.health_status
    if (healthStatus === 'cooldown' && row.cooldown_until && row.cooldown_until <= nowIso) {
      healthStatus = cookie ? 'ready' : 'unknown'
    }
    const profileDir = resolvePlatformProfileDir(this.dataDir, row.platform, row.id)

    return {
      id: row.id,
      platform: row.platform,
      label: row.label,
      role: row.role,
      enabled: row.enabled === 1,
      isDefault: row.is_default === 1,
      nickname: row.nickname,
      handle: row.handle,
      accountUid: row.account_uid,
      avatarUrl: row.avatar_url,
      loginMeta: parseLoginMeta(row.login_meta_json),
      hasCookie: Boolean(row.cookie_encrypted),
      cookieMasked: cookie ? maskSecret(cookie) : row.cookie_encrypted ? '****（无法解密）' : null,
      cookieKeys: cookie ? extractImportantCookieKeys(row.platform, cookie) : [],
      hasXsecToken: Boolean(row.xsec_token_encrypted),
      hasProfileDir: existsSync(profileDir),
      profileDirName: row.id === `${row.platform}-default` ? row.platform : `${row.platform}/${row.id}`,
      healthStatus,
      cooldownUntil: row.cooldown_until,
      requestsToday: row.requests_day === today ? row.requests_today : 0,
      lastLoginAt: row.last_login_at,
      lastUsedAt: row.last_used_at,
      lastCheckedAt: row.last_checked_at,
      lastError: row.last_error,
      busy,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }
  }
}
