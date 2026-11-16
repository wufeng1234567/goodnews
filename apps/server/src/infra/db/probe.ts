import type { Db } from './connection.js'

export type FtsProbe = {
  sqliteVersion: string
  trigram: boolean
}

export function probeFts(db: Db): FtsProbe {
  const row = db.prepare('SELECT sqlite_version() AS version').get() as { version: string }
  let trigram = false

  try {
    db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS _fts_probe USING fts5(x, tokenize='trigram')")
    db.exec('DROP TABLE IF EXISTS _fts_probe')
    trigram = true
  } catch {
    trigram = false
  }

  return { sqliteVersion: row.version, trigram }
}

export function assertFtsReady(db: Db): FtsProbe {
  const probe = probeFts(db)
  if (!probe.trigram) {
    throw new Error(
      `FTS_UNAVAILABLE: SQLite ${probe.sqliteVersion} 不支持 trigram，请升级 SQLite 或改用外部分词`
    )
  }
  return probe
}
