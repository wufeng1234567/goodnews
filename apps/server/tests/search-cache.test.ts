import { describe, expect, it } from 'vitest'

import { openDatabase } from '../src/infra/db/connection.js'
import { runMigrations } from '../src/infra/db/migrate.js'
import { DiagnosisRepository } from '../src/infra/db/repositories/diagnosis-repository.js'

function createRepo() {
  const db = openDatabase(':memory:')
  runMigrations(db)
  return { db, repo: new DiagnosisRepository(db) }
}

describe('search cache lifecycle', () => {
  it('returns cached payload before expiry', () => {
    const { db, repo } = createRepo()

    try {
      repo.setCache('k1', [{ title: 'hit' }], '2026-11-17T02:00:00.000Z', '2026-11-17T01:00:00.000Z')

      expect(repo.getCache('k1', '2026-11-17T01:30:00.000Z')).toEqual([{ title: 'hit' }])
      expect(repo.getCache('k1', '2026-11-17T02:00:01.000Z')).toBeNull()
    } finally {
      db.close()
    }
  })

  it('physically purges expired rows', () => {
    const { db, repo } = createRepo()

    try {
      repo.setCache('old', [1], '2026-11-17T00:00:00.000Z', '2026-11-16T00:00:00.000Z')
      repo.setCache('fresh', [2], '2026-11-18T00:00:00.000Z', '2026-11-17T00:00:00.000Z')

      const removed = repo.purgeExpiredCache('2026-11-17T12:00:00.000Z')

      expect(removed).toBe(1)
      expect(repo.getCache('old', '2026-11-17T12:00:00.000Z')).toBeNull()
      expect(repo.getCache('fresh', '2026-11-17T12:00:00.000Z')).toEqual([2])
    } finally {
      db.close()
    }
  })

  it('is a no-op when nothing is expired', () => {
    const { db, repo } = createRepo()

    try {
      repo.setCache('fresh', [1], '2026-11-18T00:00:00.000Z', '2026-11-17T00:00:00.000Z')
      expect(repo.purgeExpiredCache('2026-11-17T12:00:00.000Z')).toBe(0)
    } finally {
      db.close()
    }
  })
})