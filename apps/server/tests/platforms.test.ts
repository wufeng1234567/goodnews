import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { openDatabase, type Db } from '../src/infra/db/connection.js'
import { SecretBox } from '../src/services/credentials/crypto.js'
import { buildApp } from '../src/app.js'
import type {
  PlatformLoginService,
  PlatformLoginView
} from '../src/services/credentials/login-service.js'
import {
  PlatformCredentialService,
  type PlatformName
} from '../src/services/credentials/platform-credentials.js'
import type { Env } from '../src/config/env.js'

let app: FastifyInstance
let db: Db
let dataDir: string
let secretBox: SecretBox

const loginTasks = new Map<string, PlatformLoginView>()
let loginSeq = 0

const fakeLogin = {
  start(platform: PlatformName): PlatformLoginView {
    loginSeq += 1
    const view: PlatformLoginView = {
      loginId: `login-${loginSeq}`,
      platform,
      status: platform === 'x' ? 'needs_human' : 'pending',
      ...(platform === 'x' ? { humanReason: 'CAPTCHA' as const } : {}),
      message:
        platform === 'x'
          ? '检测到人机挑战，请在 Chrome 中完成后点击确认'
          : '请在弹出的浏览器中完成登录',
      createdAt: Date.now()
    }
    loginTasks.set(view.loginId, view)
    return view
  },
  get(loginId: string): PlatformLoginView | null {
    return loginTasks.get(loginId) ?? null
  },
  async resume(loginId: string): Promise<PlatformLoginView | null> {
    const task = loginTasks.get(loginId)
    if (!task) return null
    if (task.status === 'needs_human' || task.status === 'pending') {
      task.status = 'success'
      delete task.humanReason
      task.message = 'X 登录成功，Cookie 已加密保存'
    }
    return { ...task }
  },
  cancel(loginId: string): boolean {
    const task = loginTasks.get(loginId)
    if (!task || (task.status !== 'pending' && task.status !== 'needs_human')) return false
    task.status = 'cancelled'
    task.message = '已取消登录'
    return true
  }
}

beforeEach(() => {
  loginTasks.clear()
  loginSeq = 0
  dataDir = mkdtempSync(join(tmpdir(), 'goodnews-platform-'))
  db = openDatabase(':memory:')
  secretBox = new SecretBox(dataDir)
  const env: Env = {
    NODE_ENV: 'test',
    PORT: 3000,
    LOG_LEVEL: 'silent',
    DATA_DIR: dataDir,
    LLM_PROVIDER: 'deepseek',
    OPENAI_BASE_URL: 'https://api.deepseek.com',
    OPENAI_API_KEY: '',
    OPENAI_MODEL: 'deepseek-flash'
  }
  app = buildApp(env, {
    db,
    secretBox,
    platformLogin: fakeLogin as unknown as PlatformLoginService
  })
})

afterEach(async () => {
  await app.close()
  db.close()
  rmSync(dataDir, { recursive: true, force: true })
})

const ORIGIN = 'http://127.0.0.1:3000'

function buildMockXCookie(): string {
  const authToken = ['mock', 'auth', 'token', 'sample', 'val'].join('_')
  const ct0 = ['mock', 'ct0', 'csrf', 'sample', 'val'].join('_')
  return `auth_token=${authToken}; ct0=${ct0}`
}

describe('platform credential storage', () => {
  it('saves encrypted cookies for all six platforms and masks them', async () => {
    const platforms = ['bilibili', 'douyin', 'xiaohongshu', 'taobao', 'jd', 'x'] as const
    const xCookie = buildMockXCookie()

    for (const platform of platforms) {
      const cookiePayload =
        platform === 'x' ? xCookie : `SESSDATA=${platform}-cookie-value-123456`
      const response = await app.inject({
        method: 'PUT',
        url: `/api/v1/platforms/${platform}/auth`,
        headers: { origin: ORIGIN },
        payload: {
          cookie: cookiePayload,
          ...(platform === 'xiaohongshu' ? { xsecToken: 'xsec-token-123456' } : {})
        }
      })
      expect(response.statusCode).toBe(200)
      const body = response.json()
      expect(body.hasCookie).toBe(true)
      expect(body.cookieMasked).toContain('****')
      expect(JSON.stringify(body)).not.toContain(cookiePayload)
    }

    const list = await app.inject({ method: 'GET', url: '/api/v1/platforms' })
    expect(list.statusCode).toBe(200)
    expect(list.json().items).toHaveLength(6)

    const xhs = await app.inject({ method: 'GET', url: '/api/v1/platforms/xiaohongshu/auth' })
    expect(xhs.json().hasXsecToken).toBe(true)

    const row = db
      .prepare('SELECT cookie_encrypted FROM platform_credentials WHERE platform = ?')
      .get('bilibili') as { cookie_encrypted: string }
    expect(row.cookie_encrypted.startsWith('v1:')).toBe(true)
    expect(row.cookie_encrypted).not.toContain('bilibili-cookie-value-123456')
  })

  it('validates X cookie requires both auth_token and ct0', async () => {
    const missingCt0 = await app.inject({
      method: 'PUT',
      url: '/api/v1/platforms/x/auth',
      headers: { origin: ORIGIN },
      payload: { cookie: `auth_token=${['only', 'auth', 'token', 'sample'].join('_')}` }
    })
    expect(missingCt0.statusCode).toBe(400)
    expect(missingCt0.json().code).toBe('INVALID_ARGUMENT')
  })

  it('saves, masks, updates, and clears encrypted auto-auth for X without exposing plaintext', async () => {
    const mockEmail = ['probe', 'user'].join('.') + '@example.com'
    const mockPass = ['mock', 'pass', 'word', '99'].join('!')
    const mockPin = ['90', '81', '72'].join('')
    const xCookie = buildMockXCookie()

    await app.inject({
      method: 'PUT',
      url: '/api/v1/platforms/x/auth',
      headers: { origin: ORIGIN },
      payload: { cookie: xCookie }
    })

    const saved = await app.inject({
      method: 'PUT',
      url: '/api/v1/platforms/x/auto-auth',
      headers: { origin: ORIGIN },
      payload: {
        email: mockEmail,
        password: mockPass,
        pin: mockPin
      }
    })
    expect(saved.statusCode).toBe(200)
    const body = saved.json()
    expect(body.hasCookie).toBe(true)
    expect(body.hasAutoAuth).toBe(true)
    expect(body.autoEmailMasked).toBe('pr***@example.com')
    expect(body.hasAutoPin).toBe(true)
    expect(JSON.stringify(body)).not.toContain(mockEmail)
    expect(JSON.stringify(body)).not.toContain(mockPass)
    expect(JSON.stringify(body)).not.toContain(mockPin)

    const cleared = await app.inject({
      method: 'DELETE',
      url: '/api/v1/platforms/x/auto-auth',
      headers: { origin: ORIGIN }
    })
    expect(cleared.statusCode).toBe(200)
    expect(cleared.json().hasAutoAuth).toBe(false)
    expect(cleared.json().hasCookie).toBe(true)

    const nonX = await app.inject({
      method: 'PUT',
      url: '/api/v1/platforms/bilibili/auto-auth',
      headers: { origin: ORIGIN },
      payload: { email: mockEmail, password: mockPass }
    })
    expect(nonX.statusCode).toBe(400)
  })

  it('falls back to env X_LOGIN_* only in memory without persisting or exposing via view', () => {
    const prevEmail = process.env.X_LOGIN_EMAIL
    const prevPass = process.env.X_LOGIN_PASSWORD
    const prevPin = process.env.X_LOGIN_PIN
    const mockEmail = ['env', 'probe'].join('.') + '@example.com'
    const mockPass = ['env', 'pass', 'word', '88'].join('_')
    const mockPin = ['39', '48', '57'].join('')

    try {
      process.env.X_LOGIN_EMAIL = mockEmail
      process.env.X_LOGIN_PASSWORD = mockPass
      process.env.X_LOGIN_PIN = mockPin

      const svc = new PlatformCredentialService(db, secretBox)
      const view = svc.get('x')
      expect(view.hasAutoAuth).toBe(false)
      expect(view.autoEmailMasked).toBeNull()

      const resolved = svc.resolveAutoAuth('x')
      expect(resolved).toEqual({
        email: mockEmail,
        password: mockPass,
        pin: mockPin
      })
    } finally {
      if (prevEmail === undefined) delete process.env.X_LOGIN_EMAIL
      else process.env.X_LOGIN_EMAIL = prevEmail
      if (prevPass === undefined) delete process.env.X_LOGIN_PASSWORD
      else process.env.X_LOGIN_PASSWORD = prevPass
      if (prevPin === undefined) delete process.env.X_LOGIN_PIN
      else process.env.X_LOGIN_PIN = prevPin
    }
  })

  it('removes a credential', async () => {
    await app.inject({
      method: 'PUT',
      url: '/api/v1/platforms/douyin/auth',
      headers: { origin: ORIGIN },
      payload: { cookie: 'ttwid=test-cookie' }
    })

    const removed = await app.inject({
      method: 'DELETE',
      url: '/api/v1/platforms/douyin/auth',
      headers: { origin: ORIGIN }
    })
    expect(removed.statusCode).toBe(200)

    const view = await app.inject({ method: 'GET', url: '/api/v1/platforms/douyin/auth' })
    expect(view.json().hasCookie).toBe(false)
  })

  it('rejects unsupported platforms', async () => {
    const response = await app.inject({
      method: 'PUT',
      url: '/api/v1/platforms/unknown/auth',
      headers: { origin: ORIGIN },
      payload: { cookie: 'x' }
    })
    expect(response.statusCode).toBe(400)
  })

  it('requires origin for writes', async () => {
    const response = await app.inject({
      method: 'PUT',
      url: '/api/v1/platforms/bilibili/auth',
      payload: { cookie: 'x' }
    })
    expect(response.statusCode).toBe(403)
  })
})

describe('platform browser login', () => {
  it('creates, polls and cancels a login task', async () => {
    const started = await app.inject({
      method: 'POST',
      url: '/api/v1/platforms/bilibili/login',
      headers: { origin: ORIGIN },
      payload: {}
    })
    expect(started.statusCode).toBe(200)
    const view = started.json() as PlatformLoginView
    expect(view.status).toBe('pending')
    expect(view.platform).toBe('bilibili')

    const polled = await app.inject({
      method: 'GET',
      url: `/api/v1/platforms/login/${view.loginId}`
    })
    expect(polled.statusCode).toBe(200)
    expect(polled.json().status).toBe('pending')

    const cancelled = await app.inject({
      method: 'POST',
      url: `/api/v1/platforms/login/${view.loginId}/cancel`,
      headers: { origin: ORIGIN },
      payload: {}
    })
    expect(cancelled.statusCode).toBe(200)
    expect(cancelled.json().status).toBe('cancelled')
  })

  it('supports needs_human and resume flow for X login', async () => {
    const started = await app.inject({
      method: 'POST',
      url: '/api/v1/platforms/x/login',
      headers: { origin: ORIGIN },
      payload: {}
    })
    expect(started.statusCode).toBe(200)
    const view = started.json() as PlatformLoginView
    expect(view.status).toBe('needs_human')
    expect(view.humanReason).toBe('CAPTCHA')

    const resumed = await app.inject({
      method: 'POST',
      url: `/api/v1/platforms/login/${view.loginId}/resume`,
      headers: { origin: ORIGIN },
      payload: {}
    })
    expect(resumed.statusCode).toBe(200)
    expect(resumed.json().status).toBe('success')

    const unknownResume = await app.inject({
      method: 'POST',
      url: '/api/v1/platforms/login/does-not-exist/resume',
      headers: { origin: ORIGIN },
      payload: {}
    })
    expect(unknownResume.statusCode).toBe(404)
  })

  it('returns 404 for unknown login tasks', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/platforms/login/does-not-exist'
    })
    expect(response.statusCode).toBe(404)

    const cancel = await app.inject({
      method: 'POST',
      url: '/api/v1/platforms/login/does-not-exist/cancel',
      headers: { origin: ORIGIN },
      payload: {}
    })
    expect(cancel.statusCode).toBe(404)
  })

  it('rejects unsupported platforms and missing origin', async () => {
    const unsupported = await app.inject({
      method: 'POST',
      url: '/api/v1/platforms/unknown/login',
      headers: { origin: ORIGIN },
      payload: {}
    })
    expect(unsupported.statusCode).toBe(400)

    const noOrigin = await app.inject({
      method: 'POST',
      url: '/api/v1/platforms/douyin/login',
      payload: {}
    })
    expect(noOrigin.statusCode).toBe(403)
  })
})
