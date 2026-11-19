/** 统一超时包装：超时抛中文文案，与原 service 内部实现保持一致。 */
export async function withTimeout<T>(
  run: (signal: AbortSignal) => Promise<T>,
  ms: number,
  label: string
): Promise<T> {
  const signal = AbortSignal.timeout(ms)
  try {
    return await run(signal)
  } catch (error) {
    if (signal.aborted) throw new Error(`${label}超时（${ms}ms）`)
    throw error
  }
}