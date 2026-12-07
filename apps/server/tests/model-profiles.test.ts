import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/infra/db/connection.js'
import { runMigrations } from '../src/infra/db/migrate.js'
import { SettingsRepository } from '../src/infra/db/repositories/settings-repository.js'
import { SecretBox } from '../src/services/credentials/crypto.js'
import { ModelConfigService } from '../src/services/model-config/service.js'

function createService(apiKey: string) {
  const dir = mkdtempSync(join(tmpdir(), 'goodnews-profile-'))
  const db = openDatabase(':memory:')
  runMigrations(db)

  const service = new ModelConfigService(new SettingsRepository(db), new SecretBox(dir), {
    provider: 'deepseek',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-flash',
    apiKey
  })

  return {
    service,
    cleanup: () => {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  }
}

describe('model profiles', () => {
  it('exposes the two selectable profiles', () => {
    const { service, cleanup } = createService('sk-test-key')
    try {
      const result = service.getProfiles()

      expect(result.active).toBe('custom')
      expect(result.profiles.map((profile) => profile.id)).toEqual(['local', 'deepseek'])
      expect(result.profiles.find((profile) => profile.id === 'deepseek')?.available).toBe(true)
    } finally {
      cleanup()
    }
  })

  it('switches resolution to the local gateway', () => {
    const { service, cleanup } = createService('sk-test-key')
    try {
      service.activateProfile('local')
      const config = service.resolve()

      expect(config.baseUrl).toBe('http://127.0.0.1:3425/v1')
      expect(config.model).toBe('workbuddy/deepseek-v4.1-flash')
      expect(config.apiKey).toBeTruthy()
    } finally {
      cleanup()
    }
  })

  it('switches resolution to the official DeepSeek endpoint', () => {
    const { service, cleanup } = createService('sk-test-key')
    try {
      service.activateProfile('deepseek')
      const config = service.resolve()

      expect(config.baseUrl).toBe('https://api.deepseek.com')
      expect(config.model).toBe('deepseek-flash')
      expect(config.apiKey).toBe('sk-test-key')
      expect(service.getPublic().hasApiKey).toBe(true)
    } finally {
      cleanup()
    }
  })

  it('falls back to custom config after a manual save', () => {
    const { service, cleanup } = createService('sk-test-key')
    try {
      service.activateProfile('local')
      service.update({
        provider: 'openai-compatible',
        baseUrl: 'http://127.0.0.1:3425/v1',
        model: 'custom-model'
      })

      const config = service.resolve()
      expect(config.model).toBe('custom-model')
      expect(service.getProfiles().active).toBe('custom')
    } finally {
      cleanup()
    }
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('rejects unknown profile ids', () => {
    const { service, cleanup } = createService('sk-test-key')
    try {
      expect(() => service.activateProfile('remote')).toThrow(/未知模型档案/)
    } finally {
      cleanup()
    }
  })

  it('lists gateway models sorted with flash recommended first and probes real capabilities', async () => {
    const { service, cleanup } = createService('sk-test-key')
    service.activateProfile('local')

    const fetchMock = vi.fn<(input: string | URL, init?: RequestInit) => Promise<Response>>()
    fetchMock.mockImplementation(async (url, init) => {
      const target = String(url)
      if (target.endsWith('/models')) {
        return new Response(
          JSON.stringify({
            data: [
              { id: 'glm-5.4-pro', modalities: { input: ['text'] } },
              {
                id: 'workbuddy/deepseek-v4.1-flash',
                modalities: { input: ['text', 'image'] }
              }
            ]
          }),
          { status: 200 }
        )
      }
      if (target.endsWith('/chat/completions')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { tools?: Array<{ type: string }> }
        if (body.tools?.some((t) => t.type === 'web_search')) {
          return new Response(JSON.stringify({ id: 'ok' }), { status: 200 })
        }
        return new Response(JSON.stringify({ id: 'ok' }), { status: 200 })
      }
      return new Response('', { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)

    try {
      const available = await service.listAvailableModels()
      expect(available.models.map((m) => m.id)).toEqual([
        'workbuddy/deepseek-v4.1-flash',
        'glm-5.4-pro'
      ])
      expect(available.models[0]).toMatchObject({
        recommended: true,
        vision: true,
        webSearch: true,
        costTier: 'flash'
      })
      expect(available.models[1]?.costTier).toBe('high')

      const probe = await service.test()
      expect(probe).toMatchObject({
        ok: true,
        text: true,
        tools: true,
        vision: true,
        webSearch: true
      })
    } finally {
      cleanup()
    }
  })
})