import { describe, expect, it } from 'vitest'
import { loadDotEnv, loadEnv } from '../src/config/env.js'

describe('loadEnv', () => {
  it('applies defaults when variables are missing', () => {
    const env = loadEnv({})
    expect(env.NODE_ENV).toBe('development')
    expect(env.PORT).toBe(18600)
    expect(env.LOG_LEVEL).toBe('info')
    expect(env.DATA_DIR).toBe('data')
  })

  it('coerces PORT to number', () => {
    expect(loadEnv({ PORT: '4000' }).PORT).toBe(4000)
  })

  it('rejects an out-of-range PORT', () => {
    expect(() => loadEnv({ PORT: '70000' })).toThrow(/环境变量校验失败/)
  })

  it('rejects an unknown NODE_ENV', () => {
    expect(() => loadEnv({ NODE_ENV: 'staging' })).toThrow(/环境变量校验失败/)
  })

  it('ignores a missing dotenv file', () => {
    expect(() => loadDotEnv('.env.does-not-exist')).not.toThrow()
  })
})
