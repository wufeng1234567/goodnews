import type { Migration } from './migrations.js'

export const v24Migrations: Migration[] = [
  {
    version: 24,
    name: 'collect_records_user_meta_and_exports',
    sql: `
ALTER TABLE comments ADD COLUMN author_name TEXT;
ALTER TABLE comments ADD COLUMN author_uid TEXT;
ALTER TABLE comments ADD COLUMN author_avatar TEXT;
ALTER TABLE comments ADD COLUMN author_url TEXT;
ALTER TABLE comments ADD COLUMN ip_location TEXT;
ALTER TABLE comments ADD COLUMN author_meta_json TEXT NOT NULL DEFAULT '{}';

ALTER TABLE contents ADD COLUMN author_uid TEXT;
ALTER TABLE contents ADD COLUMN fetch_stats_json TEXT;
ALTER TABLE contents ADD COLUMN warnings_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE contents ADD COLUMN insights_json TEXT;
ALTER TABLE contents ADD COLUMN insights_updated_at TEXT;

CREATE INDEX IF NOT EXISTS idx_comments_content_likes ON comments(content_id, like_count DESC);

-- 重建 exports 表以支持 csv / json / xlsx / md / txt 五种导出格式
CREATE TABLE exports_new (
  id              TEXT PRIMARY KEY,
  target_type     TEXT NOT NULL,
  target_id       TEXT NOT NULL,
  format          TEXT NOT NULL CHECK (format IN ('xlsx', 'csv', 'json', 'md', 'txt')),
  file_path       TEXT,
  status          TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled', 'interrupted')),
  progress        INTEGER NOT NULL DEFAULT 0,
  cursor_json     TEXT NOT NULL DEFAULT '{}',
  idempotency_key TEXT,
  error           TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);

INSERT INTO exports_new (
  id, target_type, target_id, format, file_path, status, progress, cursor_json, idempotency_key, error, created_at, updated_at
)
SELECT
  id, target_type, target_id, format, file_path, status, progress, cursor_json, idempotency_key, error, created_at, updated_at
FROM exports;

DROP TABLE exports;
ALTER TABLE exports_new RENAME TO exports;
CREATE INDEX IF NOT EXISTS idx_exports_created ON exports(created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_exports_idem ON exports(idempotency_key) WHERE idempotency_key IS NOT NULL;
`
  }
]
