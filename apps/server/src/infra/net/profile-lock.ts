const lockQueues = new Map<string, Promise<void>>()
const activeCounts = new Map<string, number>()

/** 按浏览器 Profile 目录标识串行互斥执行，防止 Windows 下 Chrome SingletonLock 冲突。 */
export async function withProfileLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const count = activeCounts.get(key) ?? 0
  activeCounts.set(key, count + 1)

  const prev = lockQueues.get(key) ?? Promise.resolve()
  let releaseCurrent: () => void = () => undefined
  const currentDone = new Promise<void>((resolve) => {
    releaseCurrent = resolve
  })
  const tail = prev.catch(() => undefined).then(() => currentDone)
  lockQueues.set(key, tail)

  try {
    await prev.catch(() => undefined)
    return await fn()
  } finally {
    releaseCurrent()
    const remaining = (activeCounts.get(key) ?? 1) - 1
    if (remaining <= 0) {
      activeCounts.delete(key)
      if (lockQueues.get(key) === tail) {
        lockQueues.delete(key)
      }
    } else {
      activeCounts.set(key, remaining)
    }
  }
}

/** 查询指定浏览器 Profile 是否正被占用（如登录流程打开中）。 */
export function isProfileBusy(key: string): boolean {
  return (activeCounts.get(key) ?? 0) > 0
}
