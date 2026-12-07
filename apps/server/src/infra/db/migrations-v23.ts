import type { Migration } from './migrations.js'

export const v23Migrations: Migration[] = [
  {
    version: 23,
    name: 'intel_trace_edges',
    sql: `
CREATE TABLE IF NOT EXISTS intel_trace_edges (
  id           TEXT PRIMARY KEY,
  session_id   TEXT NOT NULL,
  root_url     TEXT NOT NULL,
  parent_url   TEXT NOT NULL,
  child_url    TEXT NOT NULL,
  relation     TEXT NOT NULL,
  stance       TEXT NOT NULL DEFAULT 'context',
  author       TEXT,
  child_title  TEXT,
  note         TEXT,
  published_at TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  UNIQUE(parent_url, child_url, relation)
);

CREATE INDEX IF NOT EXISTS idx_intel_trace_edges_root
  ON intel_trace_edges(root_url, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_intel_trace_edges_parent
  ON intel_trace_edges(parent_url, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_intel_trace_edges_author
  ON intel_trace_edges(author, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_intel_trace_edges_session
  ON intel_trace_edges(session_id, created_at ASC);
`
  }
]
