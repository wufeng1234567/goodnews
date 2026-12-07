import type { Migration } from './migrations.js'

export const v21Migrations: Migration[] = [
  {
    version: 21,
    name: 'intel_feedback_self_iteration',
    sql: `
CREATE TABLE IF NOT EXISTS intel_feedback (
  id                   TEXT PRIMARY KEY,
  query                TEXT NOT NULL,
  host_agent           TEXT NOT NULL DEFAULT 'external',
  intent               TEXT,
  used_tools_json      TEXT NOT NULL DEFAULT '[]',
  recall_count         INTEGER,
  quality_score        INTEGER NOT NULL CHECK (quality_score BETWEEN 1 AND 5),
  gaps_json            TEXT NOT NULL DEFAULT '[]',
  suggestions_json     TEXT NOT NULL DEFAULT '[]',
  applied_actions_json TEXT NOT NULL DEFAULT '[]',
  status               TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'applied', 'dismissed')),
  created_at           TEXT NOT NULL,
  updated_at           TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_intel_feedback_status_created
  ON intel_feedback(status, created_at DESC);
`
  }
]
