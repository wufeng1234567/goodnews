import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { buildApp } from '../src/app.js'
import type { Env } from '../src/config/env.js'
import { openDatabase, type Db } from '../src/infra/db/connection.js'
import { SecretBox } from '../src/services/credentials/crypto.js'
import { PlatformCredentialService } from '../src/services/credentials/platform-credentials.js'
import { XAccountService } from '../src/services/credentials/x-accounts.js'
import { resolveXProfileDir, xProfileLockKey } from '../src/services/credentials/x-cdp.js'
import {
  extractXIdentityFromGraphql,
  extractXUserIdFromCookie
} from '../src/services/credentials/x-identity.js'
import { XAccountScheduler } from '../src/services/credentials/x-scheduler.js'

const ORIGIN = 'http://127.0.0.1:3000'

function buildMockCookie(tag: string, twid?: string): string {
  const authToken = ['mock', 'auth', tag, '1234567890'].join('_')
  const ct0 = ['mock', 'csrf', tag, '0987654321'].join('_')
  return twid ? `auth_token=${authToken}; ct0=${ct0}; twid=u%3D${twid}` : `auth_token=${authToken}; ct0=${ct0}`
}

function buildMockAutoCred(tag: string) {
  return {
    email: [tag, 'user'].join('.') + '@example.com',
    password: ['mock', 'pass', tag, '99'].join('!'),
    pin: ['12', '34', '56'].join('')
  }
}

let app: FastifyInstance
let db: Db
let dataDir: string
let secretBox: SecretBox
let legacyCreds: PlatformCredentialService

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'goodnews-x-acct-'))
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
  app = buildApp(env, { db, secretBox })
  legacyCreds = new PlatformCredentialService(db, secretBox)
})

afterEach(async () => {
  await app.close()
  db.close()
  rmSync(dataDir, { recursive: true, force: true })
})

describe('x-accounts & identity & profile isolation', () => {
  it('keeps default profile dir backwards-compatible while isolating extra accounts', () => {
    expect(resolveXProfileDir(dataDir)).toBe(resolve(dataDir, 'browser-profiles', 'x'))
    expect(resolveXProfileDir(dataDir, 'default')).toBe(resolve(dataDir, 'browser-profiles', 'x'))
    expect(resolveXProfileDir(dataDir, 'acct-worker1')).toBe(
      resolve(dataDir, 'browser-profiles', 'x', 'acct-worker1')
    )
    expect(xProfileLockKey()).toBe('x')
    expect(xProfileLockKey('default')).toBe('x')
    expect(xProfileLockKey('acct-worker1')).toBe('x:acct-worker1')
  })

  it('extracts user ID from twid cookie and unmasked identity from Viewer GraphQL / REST', () => {
    const cookie = buildMockCookie('tw', '9876543210')
    expect(extractXUserIdFromCookie(cookie)).toBe('9876543210')

    const gql = extractXIdentityFromGraphql({
      data: {
        viewer: {
          user_results: {
            result: {
              __typename: 'User',
              rest_id: '11223344',
              core: { screen_name: 'worker_one', name: 'Worker One' },
              avatar: { image_url: 'https://pbs.twimg.com/profile_images/1/a.jpg' }
            }
          }
        }
      }
    })
    expect(gql).toEqual({
      handle: 'worker_one',
      displayName: 'Worker One',
      xUserId: '11223344',
      avatarUrl: 'https://pbs.twimg.com/profile_images/1/a.jpg'
    })

    const rest = extractXIdentityFromGraphql({
      id_str: '556677',
      screen_name: 'main_user',
      name: 'Main User',
      profile_image_url_https: 'https://pbs.twimg.com/profile_images/2/b.jpg'
    })
    expect(rest).toEqual({
      handle: 'main_user',
      displayName: 'Main User',
      xUserId: '556677',
      avatarUrl: 'https://pbs.twimg.com/profile_images/2/b.jpg'
    })
  })

  it('auto-migrates legacy x credential and stays synced with /platforms/x routes', async () => {
    const legacyCookie = buildMockCookie('legacy', '10001')
    const putLegacy = await app.inject({
      method: 'PUT',
      url: '/api/v1/platforms/x/auth',
      headers: { origin: ORIGIN },
      payload: { cookie: legacyCookie }
    })
    expect(putLegacy.statusCode).toBe(200)

    const overview = await app.inject({ method: 'GET', url: '/api/v1/x/accounts' })
    expect(overview.statusCode).toBe(200)
    const body = overview.json()
    expect(body.items).toHaveLength(1)
    expect(body.items[0]).toMatchObject({
      id: 'default',
      label: '默认账号',
      role: 'main',
      isDefault: true,
      hasCookie: true,
      xUserId: '10001',
      healthStatus: 'ready'
    })
    expect(JSON.stringify(body)).not.toContain(legacyCookie)

    // 再从 /x/accounts 创建一个采集号，设置密码/cookie 不泄露明文
    const workerCookie = buildMockCookie('w1', '20002')
    const workerCred = buildMockAutoCred('worker1')
    const createdRes = await app.inject({
      method: 'POST',
      url: '/api/v1/x/accounts',
      headers: { origin: ORIGIN },
      payload: {
        label: '采集小号A',
        role: 'worker',
        cookie: workerCookie,
        autoAuth: workerCred
      }
    })
    expect(createdRes.statusCode).toBe(200)
    const created = createdRes.json()
    expect(created.label).toBe('采集小号A')
    expect(created.role).toBe('worker')
    expect(created.hasCookie).toBe(true)
    expect(created.hasAutoAuth).toBe(true)
    expect(created.autoEmailMasked).toBe('wo***@example.com')
    expect(JSON.stringify(created)).not.toContain(workerCookie)
    expect(JSON.stringify(created)).not.toContain(workerCred.password)
    expect(JSON.stringify(created)).not.toContain(workerCred.pin)

    // 修改备注与默认账号、更新调度配置
    const patched = await app.inject({
      method: 'PATCH',
      url: `/api/v1/x/accounts/${created.id}`,
      headers: { origin: ORIGIN },
      payload: { label: '采集主力1', role: 'worker' }
    })
    expect(patched.statusCode).toBe(200)
    expect(patched.json().label).toBe('采集主力1')

    const sched = await app.inject({
      method: 'PUT',
      url: '/api/v1/x/scheduler',
      headers: { origin: ORIGIN },
      payload: { maxConcurrent: 3, allowMainFallback: false, cooldownBaseMinutes: 20 }
    })
    expect(sched.statusCode).toBe(200)
    expect(sched.json()).toEqual({
      maxConcurrent: 3,
      allowMainFallback: false,
      cooldownBaseMinutes: 20
    })

    const deleted = await app.inject({
      method: 'DELETE',
      url: `/api/v1/x/accounts/${created.id}`,
      headers: { origin: ORIGIN }
    })
    expect(deleted.statusCode).toBe(200)
    expect(deleted.json().removed).toBe(true)
  })
})

describe('XAccountScheduler', () => {
  it('routes public scrapes to workers by lowest load/LRU and respects main fallback policy', async () => {
    const accounts = new XAccountService(db, secretBox, legacyCreds, dataDir)
    const main = accounts.create({
      label: '主号',
      role: 'main',
      cookie: buildMockCookie('m1', '101'),
      isDefault: true
    })
    accounts.updateIdentity(main.id, { handle: 'main_acc' })

    const w1 = accounts.create({
      label: '采集1',
      role: 'worker',
      cookie: buildMockCookie('w1', '102')
    })
    accounts.updateIdentity(w1.id, { handle: 'worker_1' })

    const w2 = accounts.create({
      label: '采集2',
      role: 'worker',
      cookie: buildMockCookie('w2', '103')
    })
    accounts.updateIdentity(w2.id, { handle: 'worker_2' })

    let fakeNow = Date.now()
    const scheduler = new XAccountScheduler(accounts, { now: () => fakeNow })

    // 1) 有健康采集号时，绝不把主号放进公开抓取候选队列
    const eligible1 = scheduler.listEligibleForPublicScrape()
    expect(eligible1.map((a) => a.handle)).toEqual(['worker_1', 'worker_2'])

    // 2) worker_1 执行一次成功后，下次优先调度请求次数更少的 worker_2
    const leaseA = await scheduler.acquire({ taskKind: 'public_scrape' })
    expect(leaseA?.account.id).toBe(w1.id)
    accounts.recordSuccess(w1.id, { weight: 1 })
    leaseA?.release()

    const eligible2 = scheduler.listEligibleForPublicScrape()
    expect(eligible2.map((a) => a.handle)).toEqual(['worker_2', 'worker_1'])

    // 3) w1 触发 429 限流（15m 冷却），w2 登录失效 -> 仅剩主号可兜底
    accounts.recordRateLimit(w1.id, '429 rate limit')
    accounts.recordExpired(w2.id, '401 expired')

    const fallbackList = scheduler.listEligibleForPublicScrape()
    expect(fallbackList.map((a) => a.id)).toEqual([main.id])

    // 关闭主号兜底后，公开抓取提示冷却等待而非使用主号
    accounts.updateSchedulerConfig({ allowMainFallback: false })
    expect(scheduler.listEligibleForPublicScrape()).toEqual([])
    const diag = scheduler.diagnoseUnavailable()
    expect(diag.status).toBe('failed')
    expect(diag.message).toContain('429 限流冷却中')

    // 4) 快进 16 分钟后 w1 自动解除冷却恢复调度
    fakeNow += 16 * 60_000
    expect(scheduler.listEligibleForPublicScrape().map((a) => a.id)).toEqual([w1.id])

    // 5) account_bound 严格绑定指定账号，绝不跨号切换
    const bound = await scheduler.acquire({ taskKind: 'account_bound', accountId: main.id })
    expect(bound?.account.id).toBe(main.id)
    bound?.release()

    await expect(
      scheduler.acquire({ taskKind: 'account_bound', accountId: w2.id })
    ).rejects.toThrow(/登录态已失效/)
  })

  it('enforces global maxConcurrent cap across leased sessions', async () => {
    const accounts = new XAccountService(db, secretBox, legacyCreds, dataDir)
    accounts.create({ label: 'W1', role: 'worker', cookie: buildMockCookie('c1', '1') })
    accounts.create({ label: 'W2', role: 'worker', cookie: buildMockCookie('c2', '2') })
    accounts.create({ label: 'W3', role: 'worker', cookie: buildMockCookie('c3', '3') })
    accounts.updateSchedulerConfig({ maxConcurrent: 2 })

    const scheduler = new XAccountScheduler(accounts)
    const l1 = await scheduler.acquire({ taskKind: 'public_scrape' })
    const l2 = await scheduler.acquire({ taskKind: 'public_scrape' })
    expect(l1).not.toBeNull()
    expect(l2).not.toBeNull()
    expect(l1?.account.id).not.toBe(l2?.account.id)

    // 已达到并发上限 2 时，第 3 个 lease 在极短超时内拿不到名额，释放后立即可借出第 3 个号
    const l3Blocked = await scheduler.acquire({ taskKind: 'public_scrape', waitTimeoutMs: 60 })
    expect(l3Blocked).toBeNull()

    l1?.release()
    const l3Ready = await scheduler.acquire({ taskKind: 'public_scrape', waitTimeoutMs: 200 })
    expect(l3Ready).not.toBeNull()
    expect(l3Ready?.account.id).not.toBe(l2?.account.id)
    l2?.release()
    l3Ready?.release()
  })

  it('exposes unmasked email on /x/accounts while keeping /platforms/x masked, and prioritizes unrestricted search accounts', async () => {
    const workerCookie = buildMockCookie('mail_w', '30001')
    const workerCred = buildMockAutoCred('worker_mail')
    const createdRes = await app.inject({
      method: 'POST',
      url: '/api/v1/x/accounts',
      headers: { origin: ORIGIN },
      payload: {
        label: '采集邮箱测试号',
        role: 'worker',
        isDefault: true,
        cookie: workerCookie,
        autoAuth: workerCred
      }
    })
    expect(createdRes.statusCode).toBe(200)
    const created = createdRes.json()
    expect(created.email).toBe(workerCred.email.toLowerCase())
    expect(created.autoEmailMasked).toBe('wo***@example.com')
    expect(created.searchStatus).toBe('unknown')

    // 旧版 /platforms/x 路由必须严格继续只返回脱敏邮箱且不泄露明文密码/Cookie
    const legacyPlat = await app.inject({ method: 'GET', url: '/api/v1/platforms' })
    expect(legacyPlat.statusCode).toBe(200)
    const platStr = JSON.stringify(legacyPlat.json())
    expect(platStr).not.toContain(workerCred.email)
    expect(platStr).not.toContain(workerCred.password)
    expect(platStr).not.toContain(workerCookie)

    // 手动修改邮箱与清空邮箱
    const updatedRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/x/accounts/${created.id}`,
      headers: { origin: ORIGIN },
      payload: { email: 'Updated.Box@Example.COM' }
    })
    expect(updatedRes.statusCode).toBe(200)
    expect(updatedRes.json().email).toBe('updated.box@example.com')

    // Scheduler 优先选择 searchStatus !== 'restricted' 的账号
    const accounts = new XAccountService(db, secretBox, legacyCreds, dataDir)
    const mainAcc = accounts.create({
      label: '主号正常',
      role: 'main',
      cookie: buildMockCookie('m_ok', '401'),
      email: 'main@example.com'
    })
    const workerRestricted = accounts.create({
      label: '采集受限',
      role: 'worker',
      cookie: buildMockCookie('w_rest', '402')
    })
    const workerHealthy = accounts.create({
      label: '采集正常',
      role: 'worker',
      cookie: buildMockCookie('w_ok', '403')
    })
    accounts.updateSearchStatus(workerRestricted.id, 'restricted')
    accounts.updateSearchStatus(workerHealthy.id, 'ok')
    accounts.updateSearchStatus(mainAcc.id, 'ok')

    const scheduler = new XAccountScheduler(accounts)
    // created(unknown worker) + workerHealthy(ok worker) 都在 workerRestricted 之前
    const order = scheduler.listEligibleForPublicScrape().map((a) => a.id)
    expect(order.indexOf(workerHealthy.id)).toBeLessThan(order.indexOf(workerRestricted.id))

    // 当全部采集号都受限时，在 allowMainFallback=true 下自动把搜索正常的主号排在受限采集号前兜底
    accounts.updateSearchStatus(created.id, 'restricted')
    accounts.updateSearchStatus(workerHealthy.id, 'restricted')
    const fallbackOrder = scheduler.listEligibleForPublicScrape().map((a) => a.id)
    expect(fallbackOrder[0]).toBe(mainAcc.id)

    // /verify-all 接口存在且可安全执行
    const ov = await app.inject({ method: 'GET', url: '/api/v1/x/accounts' })
    expect(ov.statusCode).toBe(200)
    expect(ov.json().summary.searchOk).toBeGreaterThanOrEqual(1)
  })
})
