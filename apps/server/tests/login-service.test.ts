import { tmpdir } from 'node:os'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PlatformLoginService } from '../src/services/credentials/login-service.js'
import type { PlatformCredentialService } from '../src/services/credentials/platform-credentials.js'

type CheckFn = (task: unknown) => Promise<{ confirmed: boolean; cookie?: string }>

function makeService() {
  const save = vi.fn()
  const service = new PlatformLoginService(
    { save } as unknown as PlatformCredentialService,
    tmpdir()
  )
  const check = (service as unknown as { checkLoggedIn: CheckFn }).checkLoggedIn.bind(service)
  return { service, save, check }
}

function setUserInfo(userInfo: unknown) {
  ;(globalThis as unknown as Record<string, unknown>).__INITIAL_STATE__ = {
    user: { userInfo }
  }
}

function clearUserInfo() {
  delete (globalThis as unknown as Record<string, unknown>).__INITIAL_STATE__
}

function makePage() {
  return {
    url: () => 'https://www.xiaohongshu.com/explore',
    evaluate: async (fn: () => unknown) => fn(),
    goto: async () => undefined
  }
}

function makeTask(cookieValue: () => string) {
  return {
    loginId: 'login-test',
    platform: 'xiaohongshu' as const,
    status: 'pending' as const,
    message: '',
    createdAt: Date.now(),
    context: {
      cookies: async () => [{ name: 'web_session', value: cookieValue() }]
    },
    page: makePage()
  }
}

afterEach(clearUserInfo)

describe('xiaohongshu login confirmation', () => {
  it('never confirms a guest session even when the sidebar renders a user name', async () => {
    const { save, check } = makeService()
    setUserInfo({ guest: true, nickname: '小红书用户' })
    const task = makeTask(() => 'guest-session-abcdef-1234')

    expect((await check(task)).confirmed).toBe(false)
    expect((await check(task)).confirmed).toBe(false)
    expect(save).not.toHaveBeenCalled()
  })

  it('never confirms when userInfo is missing (the regression that reported a false success)', async () => {
    const { save, check } = makeService()
    clearUserInfo()
    const task = makeTask(() => 'guest-session-abcdef-1234')

    expect((await check(task)).confirmed).toBe(false)
    expect((await check(task)).confirmed).toBe(false)
    expect(save).not.toHaveBeenCalled()
  })

  it('confirms only when guest is explicitly false and an account id is present', async () => {
    const { check } = makeService()
    setUserInfo({ guest: false, userId: 'abc123', nickname: '测试账号' })
    const task = makeTask(() => 'user-session-abcdef-5678')

    const result = await check(task)
    expect(result.confirmed).toBe(true)
    expect(result.cookie).toContain('web_session=user-session-abcdef-5678')
  })

  it('unwraps the Vue ref userInfo and accepts the snake_case user_id field', async () => {
    const { check } = makeService()
    setUserInfo({
      dep: {},
      __v_isRef: true,
      __v_isShallow: false,
      _rawValue: { guest: false, user_id: '66939a66000000000f03661b' }
    })
    const task = makeTask(() => 'user-session-abcdef-5678')

    expect((await check(task)).confirmed).toBe(true)
  })

  it('re-probes after the session cookie changes and then confirms the real account', async () => {
    const { check } = makeService()
    let cookie = 'guest-session-abcdef-1234'
    const task = makeTask(() => cookie)

    setUserInfo({ guest: true })
    expect((await check(task)).confirmed).toBe(false)

    cookie = 'user-session-abcdef-5678'
    setUserInfo({ guest: false, userId: 'abc123', nickname: '测试账号' })
    expect((await check(task)).confirmed).toBe(true)
  })
})

describe('graceful browser-closed cancellation', () => {
  it('marks login as cancelled with a friendly hint when page is closed or cookies throw target-closed error', async () => {
    const svc = new PlatformLoginService({ save: vi.fn() } as unknown as PlatformCredentialService, tmpdir())
    const runTask = (svc as unknown as { run: (t: unknown) => Promise<void> }).run.bind(svc)

    const closedPage = {
      url: () => 'https://passport.jd.com/new/login.aspx',
      isClosed: () => true,
      goto: async () => undefined
    }
    ;(svc as unknown as { launch: () => Promise<unknown> }).launch = async () => ({
      pages: () => [closedPage],
      cookies: async () => [],
      close: async () => undefined
    })

    const t1: Record<string, unknown> = {
      loginId: 'close-1',
      platform: 'jd',
      status: 'pending',
      message: 'pending',
      createdAt: Date.now()
    }
    await runTask(t1)
    expect(t1.status).toBe('cancelled')
    expect(t1.message).toBe('已关闭登录窗口，登录已取消')

    const openPage = {
      url: () => 'https://login.taobao.com',
      isClosed: () => false,
      goto: async () => undefined
    }
    ;(svc as unknown as { launch: () => Promise<unknown> }).launch = async () => ({
      pages: () => [openPage],
      cookies: async () => {
        throw new Error('browserContext.cookies: Target page, context or browser has been closed')
      },
      close: async () => undefined
    })

    const t2: Record<string, unknown> = {
      loginId: 'close-2',
      platform: 'taobao',
      status: 'pending',
      message: 'pending',
      createdAt: Date.now()
    }
    await runTask(t2)
    expect(t2.status).toBe('cancelled')
    expect(t2.message).toBe('已关闭登录窗口，登录已取消')
  })

  it('marks login as cancelled and closes CDP session when cdpSessions reports window closed', async () => {
    const svc = new PlatformLoginService({ save: vi.fn() } as unknown as PlatformCredentialService, tmpdir())
    const internal = svc as unknown as {
      cdpSessions: WeakMap<object, unknown>
      launch: () => Promise<unknown>
      run: (t: unknown) => Promise<void>
    }

    const openPage = {
      url: () => 'https://passport.jd.com/new/login.aspx',
      isClosed: () => false,
      goto: async () => undefined
    }
    const fakeContext = {
      pages: () => [openPage],
      cookies: async () => [{ name: '__jda', value: '123456' }],
      close: vi.fn(async () => undefined)
    }
    const cdpClose = vi.fn(async () => undefined)
    internal.cdpSessions.set(fakeContext, {
      close: cdpClose,
      isClosed: () => true
    })
    internal.launch = async () => fakeContext

    const task: Record<string, unknown> = {
      loginId: 'cdp-close-1',
      platform: 'jd',
      status: 'pending',
      message: 'pending',
      createdAt: Date.now()
    }
    await internal.run(task)

    expect(task.status).toBe('cancelled')
    expect(task.message).toBe('已关闭登录窗口，登录已取消')
    expect(cdpClose).toHaveBeenCalledTimes(1)
    expect(fakeContext.close).not.toHaveBeenCalled()
  })
})