import type { Migration } from './migrations.js'

export const v22Migrations: Migration[] = [
  {
    version: 22,
    name: 'intel_memory_fts5',
    sql: `
CREATE TABLE IF NOT EXISTS intel_memory_docs (
  id            TEXT PRIMARY KEY,
  url           TEXT NOT NULL UNIQUE,
  url_hash      TEXT NOT NULL,
  platform      TEXT NOT NULL,
  source        TEXT NOT NULL,
  author        TEXT,
  title         TEXT NOT NULL,
  summary       TEXT NOT NULL DEFAULT '',
  content       TEXT NOT NULL DEFAULT '',
  published_at  TEXT,
  first_seen_at TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  hit_count     INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_intel_memory_docs_updated
  ON intel_memory_docs(updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_intel_memory_docs_platform
  ON intel_memory_docs(platform, updated_at DESC);

CREATE VIRTUAL TABLE IF NOT EXISTS intel_memory_fts USING fts5(
  doc_id UNINDEXED,
  title,
  summary,
  content,
  source,
  author,
  tokenize='unicode61'
);
`
  }
]
