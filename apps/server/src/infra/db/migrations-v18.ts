import type { Migration } from './migrations.js'

export const v18Migrations: Migration[] = [
  {
    version: 18,
    name: 'bookmarks_and_monitor_briefs',
    sql: `
CREATE TABLE IF NOT EXISTS bookmarks (
  id          TEXT PRIMARY KEY,
  url         TEXT NOT NULL,
  url_hash    TEXT NOT NULL UNIQUE,
  title       TEXT NOT NULL,
  summary     TEXT NOT NULL DEFAULT '',
  source_name TEXT NOT NULL DEFAULT '',
  source_type TEXT NOT NULL DEFAULT 'manual',
  tag         TEXT NOT NULL DEFAULT '其他',
  note        TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_bookmarks_tag_created ON bookmarks(tag, created_at DESC);

CREATE TABLE IF NOT EXISTS monitor_briefs (
  id              TEXT PRIMARY KEY,
  trigger_type    TEXT NOT NULL DEFAULT 'manual' CHECK (trigger_type IN ('manual', 'schedule')),
  summary         TEXT NOT NULL DEFAULT '',
  highlights_json TEXT NOT NULL DEFAULT '[]',
  new_count       INTEGER NOT NULL DEFAULT 0,
  seen_urls_json  TEXT NOT NULL DEFAULT '[]',
  created_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_monitor_briefs_created ON monitor_briefs(created_at DESC);
`
  }
]
