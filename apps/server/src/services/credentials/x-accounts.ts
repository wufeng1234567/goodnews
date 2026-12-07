import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import type {
  XAccountHealthStatus,
  XAccountRole,
  XAccountView,
  XAccountsOverview,
  XSchedulerConfig
} from '@goodnews/contracts'
import type { Db } from '../../infra/db/connection.js'
import type { SecretBox } from './crypto.js'
import type {
  PlatformAutoAuthSecret,
  PlatformCredentialService,
  SaveAutoAuthInput
} from './platform-credentials.js'
import {
  cleanEmailCandidate,
  mergeAutoAuthSecret,
  normalizeInputEmail,
  readLegacyXAutoAuthFromDb,
  readRowAutoAuth,
  readSchedulerConfig,
  resolveRowIdentityPatch,
  syncDefaultRowToLegacyDb,
  toAccountView,
  todayYmdLocal,
  validateXCookieHeader,
  writeSchedulerConfig,
  type XAccountRow
} from './x-account-utils.js'
import { probeFxEmbedHandleSuspended } from './x-suspension.js'
import { resolveXProfileDir } from './x-cdp.js'
import {
  extractXUserIdFromCookie,
  verifyXAccountSession,
  type XIdentitySnapshot
} from './x-identity.js'

export { todayYmdLocal, validateXCookieHeader }

export type CreateXAccountInput = {
  label?: string
  role?: XAccountRole
  email?: string | null
  cookie?: string
  autoAuth?: SaveAutoAuthInput
  isDefault?: boolean
}

export type UpdateXAccountInput = {
  label?: string
  role?: XAccountRole
  email?: string | null
  enabled?: boolean
  isDefault?: boolean
}

/**
 * X 多账号仓库与凭据服务：
 * - 明牌存储/返回账号 `@handle`、昵称、绑定邮箱、搜索可用状态与健康状态，同时对 Cookie 与密码密文加密；
 * - 维护与旧版 `platform_credentials(platform='x')` 的双向同步以保证无缝迁移与历史路由兼容。
 */
export class XAccountService {
  constructor(
    private readonly db: Db,
    private readonly secretBox: SecretBox,
    private readonly legacyCredentials: PlatformCredentialService,
    private readonly dataDir: string
  ) {
    this.ensureLegacySynced()
  }

  /** 启动时若 `x_accounts` 为空且旧版已保存 X 凭据，则自动迁移为 `default` 主号。 */
  ensureLegacySynced(): void {
    const countRow = this.db.prepare('SELECT COUNT(*) AS cnt FROM x_accounts').get() as {
      cnt: number
    }
    if (countRow.cnt > 0) return

    const legacyCookie = this.legacyCredentials.resolveCookie('x')
    const legacyAuto = readLegacyXAutoAuthFromDb(this.db, this.secretBox)
    if (!legacyCookie && !legacyAuto) return

    const now = new Date().toISOString()
    const xUserId = extractXUserIdFromCookie(legacyCookie)
    const legacyEmail = cleanEmailCandidate(legacyAuto?.email)
    this.db
      .prepare(
        `INSERT OR IGNORE INTO x_accounts (
           id, label, role, enabled, is_default, x_user_id, email,
           cookie_encrypted, auto_auth_encrypted, health_status, created_at, updated_at
         ) VALUES (?, ?, 'main', 1, 1, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        'default',
        '默认账号',
        xUserId,
        legacyEmail,
        legacyCookie ? this.secretBox.encrypt(legacyCookie) : null,
        legacyAuto ? this.secretBox.encrypt(JSON.stringify(legacyAuto)) : null,
        legacyCookie ? 'ready' : 'unknown',
        now,
        now
      )
  }

  /** 旧版 `/platforms/x/*` 接口写入或清空后同步至 `x_accounts` 默认账号。 */
  syncFromLegacyX(): void {
    const legacyCookie = this.legacyCredentials.resolveCookie('x')
    const legacyAuto = readLegacyXAutoAuthFromDb(this.db, this.secretBox)
    const legacyEmail = cleanEmailCandidate(legacyAuto?.email)
    const defRow = this.defaultRow()
    const now = new Date().toISOString()

    if (!defRow) {
      if (!legacyCookie && !legacyAuto) return
      const xUserId = extractXUserIdFromCookie(legacyCookie)
      this.db
        .prepare(
          `INSERT INTO x_accounts (
             id, label, role, enabled, is_default, x_user_id, email,
             cookie_encrypted, auto_auth_encrypted, health_status, created_at, updated_at
           ) VALUES ('default', '默认账号', 'main', 1, 1, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          xUserId,
          legacyEmail,
          legacyCookie ? this.secretBox.encrypt(legacyCookie) : null,
          legacyAuto ? this.secretBox.encrypt(JSON.stringify(legacyAuto)) : null,
          legacyCookie ? 'ready' : 'unknown',
          now,
          now
        )
      return
    }

    const nextUserId = extractXUserIdFromCookie(legacyCookie) ?? defRow.x_user_id
    const nextHealth: XAccountHealthStatus = legacyCookie
      ? defRow.health_status === 'cooldown'
        ? 'cooldown'
        : 'ready'
      : 'unknown'
    this.db
      .prepare(
        `UPDATE x_accounts
         SET cookie_encrypted = ?, auto_auth_encrypted = ?, x_user_id = ?,
             email = COALESCE(email, ?), health_status = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        legacyCookie ? this.secretBox.encrypt(legacyCookie) : null,
        legacyAuto ? this.secretBox.encrypt(JSON.stringify(legacyAuto)) : null,
        nextUserId,
        legacyEmail,
        nextHealth,
        now,
        defRow.id
      )
  }

  private syncDefaultToLegacy(accountId: string): void {
    syncDefaultRowToLegacyDb(this.db, this.rowById(accountId))
  }

  list(isBusy?: (accountId: string) => boolean): XAccountView[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM x_accounts
         ORDER BY is_default DESC, CASE WHEN role = 'main' THEN 0 ELSE 1 END, created_at ASC`
      )
      .all() as XAccountRow[]
    return rows.map((row) => toAccountView(this.secretBox, row, Boolean(isBusy?.(row.id))))
  }

  get(id: string, isBusy?: (accountId: string) => boolean): XAccountView | null {
    const row = this.rowById(id)
    return row ? toAccountView(this.secretBox, row, Boolean(isBusy?.(row.id))) : null
  }

  getOverview(isBusy?: (accountId: string) => boolean): XAccountsOverview {
    const items = this.list(isBusy)
    const scheduler = this.getSchedulerConfig()
    const nowIso = new Date().toISOString()

    let ready = 0
    let workersReady = 0
    let searchOk = 0
    let cooldown = 0
    let expired = 0
    let suspended = 0

    for (const item of items) {
      const coolingActive =
        item.healthStatus === 'cooldown' && Boolean(item.cooldownUntil && item.cooldownUntil > nowIso)
      if (coolingActive) {
        cooldown += 1
        continue
      }
      if (item.healthStatus === 'suspended') {
        suspended += 1
        continue
      }
      if (item.healthStatus === 'expired') {
        expired += 1
        continue
      }
      if (item.enabled && item.hasCookie) {
        ready += 1
        if (item.role === 'worker') workersReady += 1
        if (item.searchStatus !== 'restricted') searchOk += 1
      }
    }

    return {
      items,
      scheduler,
      summary: { total: items.length, ready, workersReady, searchOk, cooldown, expired, suspended }
    }
  }

  create(input: CreateXAccountInput): XAccountView {
    const countRow = this.db.prepare('SELECT COUNT(*) AS cnt FROM x_accounts').get() as {
      cnt: number
    }
    const isFirst = countRow.cnt === 0
    const id = isFirst ? 'default' : `acct-${randomUUID().slice(0, 8)}`
    const label = input.label?.trim() || (isFirst ? '默认账号' : `采集号 ${countRow.cnt + 1}`)
    const role: XAccountRole = input.role ?? (isFirst ? 'main' : 'worker')
    const makeDefault = Boolean(input.isDefault) || isFirst
    const normalizedEmail = normalizeInputEmail(input.email)

    let cookieEncrypted: string | null = null
    let xUserId: string | null = null
    let healthStatus: XAccountHealthStatus = 'unknown'

    if (input.cookie?.trim()) {
      const trimmedCookie = input.cookie.trim()
      validateXCookieHeader(trimmedCookie)
      cookieEncrypted = this.secretBox.encrypt(trimmedCookie)
      xUserId = extractXUserIdFromCookie(trimmedCookie)
      healthStatus = 'ready'
    }

    let autoAuthEncrypted: string | null = null
    let mergedAutoAuth: PlatformAutoAuthSecret | null = null
    if (input.autoAuth) {
      mergedAutoAuth = mergeAutoAuthSecret(null, input.autoAuth)
      if (mergedAutoAuth) {
        autoAuthEncrypted = this.secretBox.encrypt(JSON.stringify(mergedAutoAuth))
      }
    }
    const email =
      normalizedEmail !== undefined ? normalizedEmail : cleanEmailCandidate(mergedAutoAuth?.email)

    const now = new Date().toISOString()
    this.db.transaction(() => {
      if (makeDefault) {
        this.db.prepare('UPDATE x_accounts SET is_default = 0 WHERE is_default = 1').run()
      }
      this.db
        .prepare(
          `INSERT INTO x_accounts (
             id, label, role, enabled, is_default, x_user_id, email,
             cookie_encrypted, auto_auth_encrypted, health_status, created_at, updated_at
           ) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          label,
          role,
          makeDefault ? 1 : 0,
          xUserId,
          email,
          cookieEncrypted,
          autoAuthEncrypted,
          healthStatus,
          now,
          now
        )
    })()

    if (makeDefault) this.syncDefaultToLegacy(id)
    return this.requireView(id)
  }

  update(id: string, input: UpdateXAccountInput): XAccountView {
    const existing = this.requireRow(id)
    const label = input.label !== undefined ? input.label.trim() || existing.label : existing.label
    const role = input.role ?? existing.role
    const email =
      input.email !== undefined ? (normalizeInputEmail(input.email) ?? null) : existing.email
    const enabled = input.enabled !== undefined ? (input.enabled ? 1 : 0) : existing.enabled
    const now = new Date().toISOString()

    this.db.transaction(() => {
      if (input.isDefault) {
        this.db.prepare('UPDATE x_accounts SET is_default = 0 WHERE is_default = 1').run()
      }
      this.db
        .prepare(
          `UPDATE x_accounts
           SET label = ?, role = ?, email = ?, enabled = ?, is_default = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(label, role, email, enabled, input.isDefault ? 1 : existing.is_default, now, id)
    })()

    if (input.isDefault) this.syncDefaultToLegacy(id)
    return this.requireView(id)
  }

  saveCookie(id: string, cookie: string, identity?: XIdentitySnapshot): XAccountView {
    const existing = this.requireRow(id)
    const trimmed = cookie.trim()
    validateXCookieHeader(trimmed)

    const encrypted = this.secretBox.encrypt(trimmed)
    const next = resolveRowIdentityPatch(existing, identity, extractXUserIdFromCookie(trimmed))
    const now = new Date().toISOString()

    this.db
      .prepare(
        `UPDATE x_accounts
         SET cookie_encrypted = ?, handle = ?, display_name = ?, x_user_id = ?, avatar_url = ?,
             email = ?, search_status = ?, health_status = 'ready', cooldown_until = NULL,
             consecutive_429 = 0, last_error = NULL, last_checked_at = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        encrypted,
        next.handle,
        next.displayName,
        next.xUserId,
        next.avatarUrl,
        next.email,
        next.searchStatus,
        now,
        now,
        id
      )

    this.syncDefaultToLegacy(id)
    return this.requireView(id)
  }

  updateIdentity(id: string, identity: XIdentitySnapshot): XAccountView | null {
    const existing = this.rowById(id)
    if (!existing) return null

    const next = resolveRowIdentityPatch(existing, identity)
    const now = new Date().toISOString()

    this.db
      .prepare(
        `UPDATE x_accounts
         SET handle = ?, display_name = ?, x_user_id = ?, avatar_url = ?,
             email = ?, search_status = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        next.handle,
        next.displayName,
        next.xUserId,
        next.avatarUrl,
        next.email,
        next.searchStatus,
        now,
        id
      )

    return this.requireView(id)
  }

  updateSearchStatus(id: string, status: 'ok' | 'restricted'): void {
    const now = new Date().toISOString()
    this.db
      .prepare('UPDATE x_accounts SET search_status = ?, updated_at = ? WHERE id = ?')
      .run(status, now, id)
  }

  saveAutoAuth(id: string, input: SaveAutoAuthInput): XAccountView {
    const existing = this.requireRow(id)
    const prevSecret = readRowAutoAuth(this.secretBox, existing.auto_auth_encrypted)
    const merged = mergeAutoAuthSecret(prevSecret, input)
    if (!merged) {
      throw Object.assign(new Error('请至少填写一项自动登录凭据'), {
        code: 'INVALID_ARGUMENT',
        statusCode: 400
      })
    }

    const encrypted = this.secretBox.encrypt(JSON.stringify(merged))
    const backfillEmail = cleanEmailCandidate(merged.email)
    const now = new Date().toISOString()
    this.db
      .prepare(
        'UPDATE x_accounts SET auto_auth_encrypted = ?, email = COALESCE(email, ?), updated_at = ? WHERE id = ?'
      )
      .run(encrypted, backfillEmail, now, id)

    this.syncDefaultToLegacy(id)
    return this.requireView(id)
  }

  clearAutoAuth(id: string): XAccountView {
    this.requireRow(id)
    const now = new Date().toISOString()
    this.db
      .prepare('UPDATE x_accounts SET auto_auth_encrypted = NULL, updated_at = ? WHERE id = ?')
      .run(now, id)
    this.syncDefaultToLegacy(id)
    return this.requireView(id)
  }

  remove(id: string): boolean {
    const existing = this.rowById(id)
    if (!existing) return false

    this.db.transaction(() => {
      this.db.prepare('DELETE FROM x_accounts WHERE id = ?').run(id)
      if (existing.is_default === 1) {
        const nextRow = this.db
          .prepare('SELECT id FROM x_accounts ORDER BY created_at ASC LIMIT 1')
          .get() as { id: string } | undefined
        if (nextRow) {
          this.db.prepare('UPDATE x_accounts SET is_default = 1 WHERE id = ?').run(nextRow.id)
          this.syncDefaultToLegacy(nextRow.id)
        } else {
          this.db.prepare('DELETE FROM platform_credentials WHERE platform = ?').run('x')
        }
      }
    })()

    if (id !== 'default') {
      try {
        rmSync(resolveXProfileDir(this.dataDir, id), { recursive: true, force: true })
      } catch {
        // 忽略仍被占用的临时 Profile 文件
      }
    }
    return true
  }

  resolveCookie(id: string): string | null {
    const row = this.rowById(id)
    if (!row?.cookie_encrypted) return null
    try {
      return this.secretBox.decrypt(row.cookie_encrypted)
    } catch {
      return null
    }
  }

  resolveAutoAuth(id: string): PlatformAutoAuthSecret | null {
    const row = this.rowById(id)
    const fromDb = row ? readRowAutoAuth(this.secretBox, row.auto_auth_encrypted) : null
    if (fromDb) return fromDb

    if (row?.is_default === 1 || id === 'default') {
      return this.legacyCredentials.resolveAutoAuth('x')
    }
    return null
  }

  resolveDefaultAccountId(): string | null {
    const row = this.defaultRow()
    if (row) return row.id
    const first = this.db
      .prepare('SELECT id FROM x_accounts ORDER BY created_at ASC LIMIT 1')
      .get() as { id: string } | undefined
    return first?.id ?? null
  }

  async verifyAccount(id: string, signal?: AbortSignal): Promise<XAccountView> {
    const existing = this.requireRow(id)
    const cookie = this.resolveCookie(id)
    if (!cookie) {
      throw Object.assign(new Error(`账号「${existing.label}」尚未登录或保存 Cookie`), {
        code: 'INVALID_ARGUMENT',
        statusCode: 400
      })
    }

    if (existing.handle) {
      const pubSuspended = await probeFxEmbedHandleSuspended(
        existing.handle,
        signal ? { signal } : undefined
      )
      if (pubSuspended) {
        this.recordSuspended(id, pubSuspended)
        return this.requireView(id)
      }
    }

    const res = await verifyXAccountSession({
      dataDir: this.dataDir,
      accountId: id,
      cookieHeader: cookie,
      ...(signal ? { signal } : {})
    })

    if (res.ok) {
      this.recordSuccess(id, {
        ...(res.refreshedCookie ? { refreshedCookie: res.refreshedCookie } : {}),
        identity: {
          ...res.identity,
          ...(res.searchStatus !== 'unknown' ? { searchStatus: res.searchStatus } : {})
        },
        weight: 0
      })
    } else if (res.rateLimited) {
      if (Object.keys(res.identity).length > 0) this.updateIdentity(id, res.identity)
      this.recordRateLimit(id, res.error ?? '校验时触发 429 限流')
    } else if (res.suspended) {
      if (Object.keys(res.identity).length > 0) this.updateIdentity(id, res.identity)
      this.recordSuspended(id, res.error ?? '账号已被 X 冻结（Suspended）')
    } else if (res.expired) {
      if (Object.keys(res.identity).length > 0) this.updateIdentity(id, res.identity)
      this.recordExpired(id, res.error ?? '登录态已失效')
    } else {
      const now = new Date().toISOString()
      this.db
        .prepare('UPDATE x_accounts SET last_checked_at = ?, last_error = ?, updated_at = ? WHERE id = ?')
        .run(now, res.error ?? '校验失败', now, id)
    }

    return this.requireView(id)
  }

  async verifyAllAccounts(
    signal?: AbortSignal,
    isBusy?: (accountId: string) => boolean
  ): Promise<XAccountsOverview> {
    const targets = this.list(isBusy).filter((acc) => acc.enabled && acc.hasCookie)
    if (targets.length === 0) return this.getOverview(isBusy)

    const cfg = this.getSchedulerConfig()
    const concurrency = Math.max(1, Math.min(cfg.maxConcurrent, targets.length))
    let cursor = 0

    const worker = async () => {
      while (cursor < targets.length && !signal?.aborted) {
        const target = targets[cursor]
        cursor += 1
        if (!target) break
        await this.verifyAccount(target.id, signal).catch(() => undefined)
      }
    }

    await Promise.all(Array.from({ length: concurrency }, () => worker()))
    return this.getOverview(isBusy)
  }

  recordSuccess(
    id: string,
    opts?: { refreshedCookie?: string; identity?: XIdentitySnapshot; weight?: number }
  ): void {
    const row = this.rowById(id)
    if (!row) return

    const now = new Date().toISOString()
    const today = todayYmdLocal()
    const baseCount = row.requests_day === today ? row.requests_today : 0
    const nextCount = baseCount + (opts?.weight ?? 1)
    const nextCookieEnc = opts?.refreshedCookie
      ? this.secretBox.encrypt(opts.refreshedCookie)
      : row.cookie_encrypted
    const next = resolveRowIdentityPatch(
      row,
      opts?.identity,
      opts?.refreshedCookie ? extractXUserIdFromCookie(opts.refreshedCookie) : null
    )

    this.db
      .prepare(
        `UPDATE x_accounts
         SET cookie_encrypted = ?, handle = ?, display_name = ?, x_user_id = ?, avatar_url = ?,
             email = ?, search_status = ?, health_status = 'ready', cooldown_until = NULL,
             consecutive_429 = 0, requests_today = ?, requests_day = ?, last_used_at = ?,
             last_checked_at = ?, last_error = NULL, updated_at = ?
         WHERE id = ?`
      )
      .run(
        nextCookieEnc,
        next.handle,
        next.displayName,
        next.xUserId,
        next.avatarUrl,
        next.email,
        next.searchStatus,
        nextCount,
        today,
        (opts?.weight ?? 1) > 0 ? now : row.last_used_at,
        now,
        now,
        id
      )

    if (opts?.refreshedCookie) this.syncDefaultToLegacy(id)
  }

  recordRateLimit(id: string, reason = 'HTTP 429 限流'): void {
    const row = this.rowById(id)
    if (!row) return

    const cfg = this.getSchedulerConfig()
    const next429 = row.consecutive_429 + 1
    const backoffMinutes = cfg.cooldownBaseMinutes * Math.pow(2, Math.min(next429 - 1, 2))
    const nowMs = Date.now()
    const now = new Date(nowMs).toISOString()
    const cooldownUntil = new Date(nowMs + backoffMinutes * 60_000).toISOString()

    this.db
      .prepare(
        `UPDATE x_accounts
         SET health_status = 'cooldown', cooldown_until = ?, consecutive_429 = ?,
             last_used_at = ?, last_checked_at = ?, last_error = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(cooldownUntil, next429, now, now, reason, now, id)
  }

  recordExpired(id: string, reason = '登录态已失效'): void {
    const row = this.rowById(id)
    if (!row) return
    const now = new Date().toISOString()
    this.db
      .prepare(
        "UPDATE x_accounts SET health_status = 'expired', last_checked_at = ?, last_error = ?, updated_at = ? WHERE id = ?"
      )
      .run(now, reason, now, id)
  }

  recordSuspended(id: string, reason = '账号已被 X 冻结（Suspended），不可用于采集'): void {
    const row = this.rowById(id)
    if (!row) return
    const now = new Date().toISOString()
    this.db
      .prepare(
        "UPDATE x_accounts SET health_status = 'suspended', search_status = 'restricted', cooldown_until = NULL, last_checked_at = ?, last_error = ?, updated_at = ? WHERE id = ?"
      )
      .run(now, reason, now, id)
  }

  resetHealth(id: string): XAccountView {
    const row = this.requireRow(id)
    const now = new Date().toISOString()
    const nextStatus: XAccountHealthStatus = row.cookie_encrypted ? 'ready' : 'unknown'
    this.db
      .prepare(
        `UPDATE x_accounts
         SET health_status = ?, cooldown_until = NULL, consecutive_429 = 0, last_error = NULL, updated_at = ?
         WHERE id = ?`
      )
      .run(nextStatus, now, id)
    return this.requireView(id)
  }

  getSchedulerConfig(): XSchedulerConfig {
    return readSchedulerConfig(this.db)
  }

  updateSchedulerConfig(patch: Partial<XSchedulerConfig>): XSchedulerConfig {
    return writeSchedulerConfig(this.db, patch)
  }

  private rowById(id: string): XAccountRow | null {
    const row = this.db.prepare('SELECT * FROM x_accounts WHERE id = ?').get(id) as
      | XAccountRow
      | undefined
    return row ?? null
  }

  private defaultRow(): XAccountRow | null {
    const row = this.db
      .prepare('SELECT * FROM x_accounts WHERE is_default = 1 LIMIT 1')
      .get() as XAccountRow | undefined
    return row ?? null
  }

  private requireRow(id: string): XAccountRow {
    const row = this.rowById(id)
    if (!row) {
      throw Object.assign(new Error('X 账号不存在'), { code: 'NOT_FOUND', statusCode: 404 })
    }
    return row
  }

  private requireView(id: string): XAccountView {
    return toAccountView(this.secretBox, this.requireRow(id), false)
  }
}
