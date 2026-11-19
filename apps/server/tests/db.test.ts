import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase, type Db } from '../src/infra/db/connection.js'
import { runMigrations } from '../src/infra/db/migrate.js'
import { probeFts } from '../src/infra/db/probe.js'
import { EvaluationRepository } from '../src/infra/db/repositories/evaluation-repository.js'
import { SettingsRepository } from '../src/infra/db/repositories/settings-repository.js'
import { SecretBox, maskSecret } from '../src/services/credentials/crypto.js'
import { evaluate } from '../src/services/evaluation/engine.js'

let db: Db

beforeEach(() => {
  db = openDatabase(':memory:')
})

afterEach(() => {
  db.close()
})

describe('database layer', () => {
  it('runs migrations once and is idempotent', () => {
    const first = runMigrations(db)
    const second = runMigrations(db)
    expect(first.length).toBeGreaterThan(0)
    expect(first).toEqual([...first].sort((a, b) => a - b))
    expect(second).toEqual([])
  })

  it('reports sqlite version and trigram support', () => {
    runMigrations(db)
    const probe = probeFts(db)
    expect(probe.sqliteVersion).toMatch(/^3\./)
    expect(probe.trigram).toBe(true)
  })

  it('saves, reads and lists evaluations', () => {
    runMigrations(db)
    const repo = new EvaluationRepository(db)
    const result = evaluate(
      {
        content: {
          type: 'text',
          text: '示例',
          author: '作者',
          publishedAt: '2026-10-01T00:00:00.000Z',
          sourceUrls: ['https://example.com/a'],
          citations: [],
          hasOriginalMaterial: true,
          thirdPartySources: [],
          background: false,
          multipleSides: false,
          explicitlySingleSide: false,
          opponentResponse: false,
          boundary: false,
          isSocial: false,
          comments: [],
          forgedPublisher: false,
          unresolvedSourceLink: false,
          noContradiction: true
        },
        claims: [{ text: '说法', status: 'partially_supported', evidenceIds: ['e1'] }]
      },
      { now: new Date('2026-11-16T00:00:00.000Z'), id: 'eval-1' }
    )

    repo.save(result)
    const loaded = repo.getById('eval-1')
    expect(loaded?.factStatus).toBe('partially_supported')

    const list = repo.list({ limit: 10 })
    expect(list.total).toBe(1)
    expect(list.items[0]?.id).toBe('eval-1')
  })

  it('stores and updates settings', () => {
    runMigrations(db)
    const repo = new SettingsRepository(db)
    repo.set('k', { a: 1 })
    expect(repo.get('k')?.value_json).toBe('{"a":1}')
    repo.set('k', { a: 2 })
    expect(repo.get('k')?.value_json).toBe('{"a":2}')
  })

  it('encrypts and decrypts secrets with a local key file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'goodnews-secret-'))
    try {
      const box = new SecretBox(dir)
      const payload = box.encrypt('sk-test-12345678')
      expect(payload.startsWith('v1:')).toBe(true)
      expect(box.decrypt(payload)).toBe('sk-test-12345678')
      expect(maskSecret('sk-test-12345678')).toBe('sk-****5678')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
