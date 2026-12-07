import type { Migration } from './migrations.js'

export const v19Migrations: Migration[] = [
  {
    version: 19,
    name: 'item_inspections',
    sql: `
CREATE TABLE IF NOT EXISTS item_inspections (
  id               TEXT PRIMARY KEY,
  url              TEXT NOT NULL,
  url_hash         TEXT NOT NULL UNIQUE,
  title            TEXT NOT NULL,
  source_name      TEXT NOT NULL DEFAULT '',
  verdict          TEXT NOT NULL,
  verdict_reason   TEXT NOT NULL DEFAULT '',
  summary          TEXT NOT NULL DEFAULT '',
  quota_and_price  TEXT NOT NULL DEFAULT '',
  steps_json       TEXT NOT NULL DEFAULT '[]',
  pitfalls_json    TEXT NOT NULL DEFAULT '[]',
  community_json   TEXT NOT NULL DEFAULT '[]',
  webpage_read     INTEGER NOT NULL DEFAULT 0,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_item_inspections_updated ON item_inspections(updated_at DESC);
`
  }
]
