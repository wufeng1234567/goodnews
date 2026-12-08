import { mkdirSync } from 'node:fs'
import { collectorError } from './base.js'

export type BrowserStageEvent = {
  message: string
  needsHuman?: boolean
  humanReason?: string
}

export type BrowserGateState =
  | { kind: 'ok' }
  | { kind: 'auth'; reason: string }
  | { kind: 'risk'; reason: string }

export type HumanGatePage = {
  url(): string
  isClosed?: () => boolean
  bringToFront?: () => Promise<void>
}

export type WaitForHumanGateClearOptions = {
  page: HumanGatePage
  initialState: Exclude<BrowserGateState, { kind: 'ok' }>
  inspect: () => Promise<BrowserGateState>
  signal: AbortSignal
  onStatus?: (event: BrowserStageEvent) => void
  timeoutMs?: number
  pollIntervalMs?: number
}

const DEFAULT_HUMAN_GATE_TIMEOUT_MS = 180_000
const DEFAULT_HUMAN_GATE_POLL_MS = 1_200

const profileLocks = new Map<string, Promise<void>>()

async function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    throw collectorError('CANCELLED', '采集已取消')
  }
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(collectorError('CANCELLED', '采集已取消'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/** 串行化同平台持久化浏览器目录的访问，避免 Chromium Profile 文件锁冲突 */
export async function acquireBrowserProfileLock(
  key: string,
  signal?: AbortSignal
): Promise<() => void> {
  if (signal?.aborted) {
    throw collectorError('CANCELLED', '采集已取消')
  }

  const previous = profileLocks.get(key) ?? Promise.resolve()
  let releaseCurrent!: () => void
  const current = new Promise<void>((resolve) => {
    releaseCurrent = resolve
  })
  const queued = previous.then(
    () => current,
    () => current
  )
  profileLocks.set(key, queued)
  void queued.finally(() => {
    if (profileLocks.get(key) === queued) {
      profileLocks.delete(key)
    }
  })

  if (!signal) {
    await previous
  } else {
    await new Promise<void>((resolve, reject) => {
      let settled = false
      const cleanup = () => {
        signal.removeEventListener('abort', onAbort)
      }
      const onAbort = () => {
        if (settled) return
        settled = true
        cleanup()
        releaseCurrent()
        reject(collectorError('CANCELLED', '采集已取消'))
      }
      signal.addEventListener('abort', onAbort, { once: true })
      previous.then(
        () => {
          if (settled) return
          settled = true
          cleanup()
          if (signal.aborted) {
            releaseCurrent()
            reject(collectorError('CANCELLED', '采集已取消'))
            return
          }
          resolve()
        },
        () => {
          if (settled) return
          settled = true
          cleanup()
          if (signal.aborted) {
            releaseCurrent()
            reject(collectorError('CANCELLED', '采集已取消'))
            return
          }
          resolve()
        }
      )
    })
  }

  let released = false
  return () => {
    if (released) return
    released = true
    releaseCurrent()
  }
}

/** 确保交互式采集的浏览器持久化目录已创建（首次运行也可直接保存登录态） */
export function prepareInteractiveProfileDir(profileDir?: string): string | undefined {
  const trimmed = profileDir?.trim()
  if (!trimmed) return undefined
  mkdirSync(trimmed, { recursive: true })
  return trimmed
}

/** 在可见浏览器窗口前置后轮询等待用户手动完成登录或安全验证，绝不自动破解验证码 */
export async function waitForHumanGateClear(
  options: WaitForHumanGateClearOptions
): Promise<BrowserGateState> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_HUMAN_GATE_TIMEOUT_MS
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_HUMAN_GATE_POLL_MS
  const startedAt = Date.now()

  await options.page.bringToFront?.().catch(() => undefined)

  let lastState: Exclude<BrowserGateState, { kind: 'ok' }> = options.initialState
  options.onStatus?.({
    message: lastState.reason,
    needsHuman: true,
    humanReason: lastState.reason
  })

  while (true) {
    if (options.signal.aborted) {
      throw collectorError('CANCELLED', '采集已取消')
    }
    if (options.page.isClosed?.()) {
      throw collectorError('CANCELLED', '已关闭浏览器验证窗口，采集已取消')
    }
    if (Date.now() - startedAt >= timeoutMs) {
      throw collectorError(
        lastState.kind === 'risk' ? 'PLATFORM_BLOCKED' : 'AUTH_REQUIRED',
        `等待人工验证超时（${Math.max(1, Math.round(timeoutMs / 1000))} 秒）：${lastState.reason}`
      )
    }

    await sleepWithAbort(pollIntervalMs, options.signal)

    if (options.page.isClosed?.()) {
      throw collectorError('CANCELLED', '已关闭浏览器验证窗口，采集已取消')
    }

    const current = await options.inspect()
    if (current.kind === 'ok') {
      options.onStatus?.({
        message: '验证已完成，正在回到目标页继续采集',
        needsHuman: false
      })
      return current
    }

    if (current.reason !== lastState.reason || current.kind !== lastState.kind) {
      lastState = current
      options.onStatus?.({
        message: current.reason,
        needsHuman: true,
        humanReason: current.reason
      })
    } else {
      lastState = current
    }
  }
}
