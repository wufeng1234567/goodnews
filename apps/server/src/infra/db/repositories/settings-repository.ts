import type { Db } from '../connection.js'

type SettingRow = {
  key: string
  value_json: string
  encrypted: number
  updated_at: string
}

export class SettingsRepository {
  constructor(private readonly db: Db) {}

  get(key: string): SettingRow | null {
    const row = this.db.prepare('SELECT * FROM settings WHERE key = ?').get(key) as
      SettingRow | undefined
    return row ?? null
  }

  set(key: string, value: unknown, encrypted = false): void {
    this.db
      .prepare(
        `INSERT INTO settings (key, value_json, encrypted, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value_json = excluded.value_json,
           encrypted = excluded.encrypted,
           updated_at = excluded.updated_at`
      )
      .run(key, JSON.stringify(value), encrypted ? 1 : 0, new Date().toISOString())
  }

  delete(key: string): void {
    this.db.prepare('DELETE FROM settings WHERE key = ?').run(key)
  }
}
