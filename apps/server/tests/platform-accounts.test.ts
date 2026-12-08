import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import type { Env } from '../src/config/env.js'
import { openDatabase, type Db } from '../src/infra/db/connection.js'
import { SecretBox } from '../src/services/credentials/crypto.js'
import type { PlatformLoginService, PlatformLoginView } from '../src/services/credentials/login-service.js'
import { PlatformAccountService } from '../src/services/credentials/platform-accounts.js'
import { PlatformCredentialService } from '../src/services/credentials/platform-credentials.js'
import {
  decodeTaobaoNick,
  extractIdentityFromCookie,
  resolvePlatformProfileDir,
  verifyPlatformSession
} from '../src/services/credentials/platform-identity.js'
import type { PlatformName } from '../src/services/credentials/platform-credentials.js'

const ORIGIN = 'http://127.0.0.1:3000'

function mockCookieVal(prefix: string, tag: string): string {
  return [prefix, 'mock', tag, '1234567890'].join('_')
}

let app: FastifyInstance
let db: Db
let dataDir: string
let secretBox: SecretBox
let legacyCreds: PlatformCredentialService
let loginCalls: Array<{ platform: PlatformName; accountId?: string }>

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'goodnews-plat-pool-'))
  db = openDatabase(':memory:')
  secretBox = new SecretBox(dataDir)
  loginCalls = []
  const fakeLogin = {
    start(platform: PlatformName, options?: { accountId?: string }): PlatformLoginView {
      loginCalls.push({ platform, ...(options?.accountId ? { accountId: options.accountId } : {}) })
      return {
        loginId: `login-${platform}-${options?.accountId ?? 'default'}`,
        platform,
        ...(options?.accountId ? { accountId: options.accountId } : {}),
        status: 'pending',
        message: '请在弹出的浏览器中完成登录',
        createdAt: Date.now()
      }
    },
    hasActiveTask: () => false
  }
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
  app = buildApp(env, { db, secretBox, platformLogin: fakeLogin as unknown as PlatformLoginService })
  legacyCreds = new PlatformCredentialService(db, secretBox)
})

afterEach(async () => {
  await app.close()
  db.close()
  rmSync(dataDir, { recursive: true, force: true })
})

describe('platform identity extraction, profile dir & verification', () => {
  it('resolves backwards-compatible default profile dirs and isolated extra account dirs', () => {
    expect(resolvePlatformProfileDir(dataDir, 'jd')).toBe(resolve(dataDir, 'browser-profiles', 'jd'))
    expect(resolvePlatformProfileDir(dataDir, 'jd', 'jd-default')).toBe(
      resolve(dataDir, 'browser-profiles', 'jd')
    )
    expect(resolvePlatformProfileDir(dataDir, 'jd', 'jd-w123')).toBe(
      resolve(dataDir, 'browser-profiles', 'jd', 'jd-w123')
    )
    expect(resolvePlatformProfileDir(dataDir, 'xiaohongshu', 'xiaohongshu-default')).toBe(
      resolve(dataDir, 'browser-profiles', 'xiaohongshu')
    )
  })

  it('extracts and decodes identities from cookies across platforms', () => {
    expect(extractIdentityFromCookie('bilibili', `DedeUserID=334455; SESSDATA=${mockCookieVal('bili', 'a')}`)).toEqual({
      accountUid: '334455'
    })

    expect(extractIdentityFromCookie('douyin', `uid_tt=99887766; sessionid=${mockCookieVal('dy', 'a')}`)).toEqual({
      accountUid: '99887766'
    })

    expect(decodeTaobaoNick('\\u5c0f\\u660e%20%E6%B5%8B%E8%AF%95')).toBe('小明 测试')
    const tb = extractIdentityFromCookie(
      'taobao',
      `unb=22001122; lgc=%E6%B7%98%E5%AE%9D%E5%B0%8F%E5%8F%B7; _m_h5_tk=${mockCookieVal('tk', 'a')}_1234`
    )
    expect(tb.accountUid).toBe('22001122')
    expect(tb.nickname).toBe('淘宝小号')
    expect(tb.loginMeta?.hasMtopToken).toBe(true)

    const jd = extractIdentityFromCookie('jd', 'pt_pin=jd_test_user; unick=%E4%BA%AC%E4%B8%9C%E4%B9%B0%E5%AE%B6')
    expect(jd.accountUid).toBe('jd_test_user')
    expect(jd.handle).toBe('jd_test_user')
    expect(jd.nickname).toBe('京东买家')
  })

  it('verifies all 5 platforms with mocked network responses (ready, expired & cooldown)', async () => {
    const biliRes = await verifyPlatformSession(
      'bilibili',
      `SESSDATA=${mockCookieVal('sess', '1')}; DedeUserID=8811`,
      {
        fetchFn: async () =>
          new Response(
            JSON.stringify({
              code: 0,
              data: {
                isLogin: true,
                uname: 'B站测试UP',
                mid: 8811,
                face: 'https://i0.hdslb.com/face.jpg',
                level_info: { current_level: 6 },
                vipStatus: 1,
                vip_label: { text: '年度大会员' }
              }
            }),
            { status: 200 }
          )
      }
    )
    expect(biliRes.status).toBe('ready')
    expect(biliRes.identity).toMatchObject({
      nickname: 'B站测试UP',
      accountUid: '8811',
      loginMeta: { level: 6, isVip: true, vipLabel: '年度大会员' }
    })

    const dyRes = await verifyPlatformSession(
      'douyin',
      `sessionid=${mockCookieVal('dy', '1')}`,
      {
        fetchFn: async () =>
          new Response(
            JSON.stringify({
              message: 'success',
              data: {
                screen_name: '抖音测试号',
                user_id_str: '10086001',
                sec_user_id: 'MS4wLjAB_demo',
                avatar_url: 'https://p3.douyinpic.com/a.jpg',
                mobile: '138****0000'
              }
            }),
            { status: 200 }
          )
      }
    )
    expect(dyRes.status).toBe('ready')
    expect(dyRes.identity?.nickname).toBe('抖音测试号')
    expect(dyRes.identity?.loginMeta?.mobile).toBe('138****0000')

    const xhsCooldown = await verifyPlatformSession(
      'xiaohongshu',
      `web_session=${mockCookieVal('xhs', '1')}`,
      {
        fetchFn: async () => new Response(JSON.stringify({ code: 300013, msg: '风控限制' }), { status: 200 })
      }
    )
    expect(xhsCooldown.status).toBe('cooldown')

    const xhsReady = await verifyPlatformSession(
      'xiaohongshu',
      `web_session=${mockCookieVal('xhs', '2')}`,
      {
        fetchFn: async () =>
          new Response(
            JSON.stringify({
              code: 0,
              data: {
                guest: false,
                user_id: 'xhs_u_123',
                nickname: '小红书测评号',
                red_id: 'red9988',
                images: 'https://sns-avatar.xhscdn.com/a.jpg'
              }
            }),
            { status: 200 }
          )
      }
    )
    expect(xhsReady.status).toBe('ready')
    expect(xhsReady.identity).toMatchObject({
      nickname: '小红书测评号',
      accountUid: 'xhs_u_123',
      handle: 'red9988',
      loginMeta: { guest: false, redId: 'red9988' }
    })

    const tbExpired = await verifyPlatformSession(
      'taobao',
      `unb=123; cookie2=${mockCookieVal('c2', '1')}`,
      {
        fetchFn: async () =>
          new Response('', { status: 302, headers: { location: 'https://login.taobao.com/member/login.jhtml' } })
      }
    )
    expect(tbExpired.status).toBe('expired')

    const jdReady = await verifyPlatformSession(
      'jd',
      `pt_key=${mockCookieVal('pt', '1')}; pt_pin=jd_buyer_1`,
      {
        fetchFn: async () =>
          new Response(
            JSON.stringify({
              retcode: '0',
              data: {
                userInfo: {
                  isPlusVip: true,
                  baseInfo: {
                    nickname: '京东测试员',
                    curPin: 'jd_buyer_1',
                    headImageUrl: 'https://img.jd.com/a.jpg',
                    levelName: '钻石会员',
                    userLevel: 4
                  }
                }
              }
            }),
            { status: 200 }
          )
      }
    )
    expect(jdReady.status).toBe('ready')
    expect(jdReady.identity).toMatchObject({
      nickname: '京东测试员',
      accountUid: 'jd_buyer_1',
      loginMeta: { levelName: '钻石会员', userLevel: 4, isPlus: true }
    })
  })
})

describe('PlatformAccountService & /api/v1/platform-accounts pool', () => {
  it('supports multi-account CRUD, default sync with legacy routes, and failover selection', async () => {
    const jdCookie1 = `pt_key=${mockCookieVal('jd', 'one')}; pt_pin=pin_one; unick=%E4%B8%80%E5%8F%B7`
    const jdCookie2 = `pt_key=${mockCookieVal('jd', 'two')}; pt_pin=pin_two; unick=%E4%BA%8C%E5%8F%B7`

    const putLegacy = await app.inject({
      method: 'PUT',
      url: '/api/v1/platforms/jd/auth',
      headers: { origin: ORIGIN },
      payload: { cookie: jdCookie1 }
    })
    expect(putLegacy.statusCode).toBe(200)

    const list1 = await app.inject({ method: 'GET', url: '/api/v1/platform-accounts?platform=jd' })
    expect(list1.statusCode).toBe(200)
    const body1 = list1.json()
    expect(body1.items).toHaveLength(1)
    expect(body1.items[0].id).toBe('jd-default')
    expect(body1.items[0].nickname).toBe('一号')
    expect(body1.items[0].accountUid).toBe('pin_one')
    expect(body1.items[0].cookieKeys).toEqual(['pt_key', 'pt_pin', 'unick'])
    expect(JSON.stringify(body1)).not.toContain(jdCookie1)

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/platform-accounts',
      headers: { origin: ORIGIN },
      payload: {
        platform: 'jd',
        label: '京东测试小号',
        role: 'worker',
        cookie: jdCookie2
      }
    })
    expect(createRes.statusCode).toBe(200)
    const created = createRes.json()
    expect(created.id).toMatch(/^jd-/)
    expect(created.nickname).toBe('二号')
    expect(created.isDefault).toBe(false)

    // 切换默认账号并校验旧凭据表同步更新
    const setDef = await app.inject({
      method: 'PATCH',
      url: `/api/v1/platform-accounts/${created.id}`,
      headers: { origin: ORIGIN },
      payload: { isDefault: true }
    })
    expect(setDef.statusCode).toBe(200)
    expect(setDef.json().isDefault).toBe(true)
    expect(legacyCreds.resolveCookie('jd')).toBe(jdCookie2)

    // 调用登录路由透传 accountId
    const loginRes = await app.inject({
      method: 'POST',
      url: `/api/v1/platform-accounts/${created.id}/login`,
      headers: { origin: ORIGIN }
    })
    expect(loginRes.statusCode).toBe(200)
    expect(loginCalls).toEqual([{ platform: 'jd', accountId: created.id }])

    // 校验服务层面 resolveActiveAccount、verifyAccount 与回退选择
    const svc = new PlatformAccountService(db, secretBox, legacyCreds, dataDir)
    const verified = await svc.verifyAccount(created.id, {
      fetchFn: async () => new Response(JSON.stringify({ retcode: '1001' }), { status: 200 })
    })
    expect(verified.healthStatus).toBe('expired')

    // 默认号已失效时，自动回退选用仍然健康的 jd-default
    const active = svc.resolveActiveAccount('jd')
    expect(active?.id).toBe('jd-default')
    svc.recordUsage('jd-default')
    expect(svc.get('jd-default')?.requestsToday).toBe(1)

    const reset = await app.inject({
      method: 'POST',
      url: `/api/v1/platform-accounts/${created.id}/reset-health`,
      headers: { origin: ORIGIN }
    })
    expect(reset.statusCode).toBe(200)
    expect(reset.json().healthStatus).toBe('ready')

    // 删除当前默认账号后，剩下一条自动升为默认并同步至旧凭据表
    const del = await app.inject({
      method: 'DELETE',
      url: `/api/v1/platform-accounts/${created.id}`,
      headers: { origin: ORIGIN }
    })
    expect(del.statusCode).toBe(200)
    expect(del.json().removed).toBe(true)
    expect(svc.get('jd-default')?.isDefault).toBe(true)
    expect(legacyCreds.resolveCookie('jd')).toBe(jdCookie1)
  })
})
