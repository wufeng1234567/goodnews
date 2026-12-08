import type { Db } from './connection.js'
import { hashUrl, normalizeUrl } from '../../services/ingest/clean.js'
import { weiboSearchUrl } from '../../services/ingest/weibo.js'
import { xMigrations } from './migrations-v15.js'
import { v18Migrations } from './migrations-v18.js'
import { v19Migrations } from './migrations-v19.js'
import { v20Migrations } from './migrations-v20.js'
import { v21Migrations } from './migrations-v21.js'
import { v22Migrations } from './migrations-v22.js'
import { v23Migrations } from './migrations-v23.js'
import { v24Migrations } from './migrations-v24.js'
import { v25Migrations } from './migrations-v25.js'
import { v26Migrations } from './migrations-v26.js'

export type Migration = {
  version: number
  name: string
  sql: string
  run?: (db: Db) => void
}

const INIT_SQL = `
CREATE TABLE IF NOT EXISTS evaluations (
  id            TEXT PRIMARY KEY,
  platform      TEXT,
  content_id    TEXT,
  source_url    TEXT,
  title         TEXT,
  fact_status   TEXT NOT NULL,
  overall       INTEGER,
  confidence    REAL,
  summary       TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_eval_platform_created ON evaluations(platform, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_eval_created ON evaluations(created_at DESC);

CREATE TABLE IF NOT EXISTS evaluation_dimensions (
  evaluation_id TEXT NOT NULL REFERENCES evaluations(id) ON DELETE CASCADE,
  dimension_key TEXT NOT NULL,
  score         INTEGER,
  status        TEXT NOT NULL,
  label         TEXT,
  intensity     INTEGER,
  elements_json TEXT NOT NULL DEFAULT '[]',
  note          TEXT,
  PRIMARY KEY (evaluation_id, dimension_key)
);

CREATE TABLE IF NOT EXISTS claims (
  id            TEXT PRIMARY KEY,
  evaluation_id TEXT NOT NULL REFERENCES evaluations(id) ON DELETE CASCADE,
  text          TEXT NOT NULL,
  fact_status   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_claims_eval ON claims(evaluation_id);

CREATE TABLE IF NOT EXISTS evidence (
  id            TEXT PRIMARY KEY,
  evaluation_id TEXT NOT NULL REFERENCES evaluations(id) ON DELETE CASCADE,
  claim_id      TEXT,
  url           TEXT NOT NULL,
  title         TEXT,
  snippet       TEXT,
  source_domain TEXT,
  retrieved_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_evidence_eval ON evidence(evaluation_id);

CREATE TABLE IF NOT EXISTS contents (
  id           TEXT PRIMARY KEY,
  platform     TEXT NOT NULL,
  content_id   TEXT NOT NULL,
  url          TEXT NOT NULL,
  title        TEXT,
  author       TEXT,
  published_at TEXT,
  collected_at TEXT NOT NULL,
  raw_json     TEXT NOT NULL DEFAULT '{}',
  UNIQUE(platform, content_id)
);
CREATE INDEX IF NOT EXISTS idx_contents_collected ON contents(collected_at DESC);

CREATE TABLE IF NOT EXISTS comments (
  id                  TEXT PRIMARY KEY,
  content_id          TEXT NOT NULL REFERENCES contents(id) ON DELETE CASCADE,
  platform_comment_id TEXT NOT NULL,
  parent_platform_id  TEXT,
  text                TEXT NOT NULL,
  like_count          INTEGER NOT NULL DEFAULT 0,
  reply_count         INTEGER NOT NULL DEFAULT 0,
  published_at        TEXT,
  depth               INTEGER NOT NULL DEFAULT 1,
  collected_at        TEXT NOT NULL,
  UNIQUE(content_id, platform_comment_id)
);
CREATE INDEX IF NOT EXISTS idx_comments_content ON comments(content_id, depth, published_at);

CREATE TABLE IF NOT EXISTS hot_items (
  id           TEXT PRIMARY KEY,
  keyword      TEXT NOT NULL,
  title        TEXT NOT NULL,
  summary      TEXT,
  source       TEXT,
  url          TEXT NOT NULL,
  published_at TEXT,
  provider     TEXT NOT NULL,
  fetched_at   TEXT NOT NULL,
  UNIQUE(provider, url)
);
CREATE INDEX IF NOT EXISTS idx_hot_keyword ON hot_items(keyword, fetched_at DESC);

CREATE TABLE IF NOT EXISTS exports (
  id              TEXT PRIMARY KEY,
  target_type     TEXT NOT NULL,
  target_id       TEXT NOT NULL,
  format          TEXT NOT NULL CHECK (format IN ('xlsx', 'md', 'txt')),
  file_path       TEXT,
  status          TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled', 'interrupted')),
  progress        INTEGER NOT NULL DEFAULT 0,
  cursor_json     TEXT NOT NULL DEFAULT '{}',
  idempotency_key TEXT,
  error           TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_exports_created ON exports(created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_exports_idem ON exports(idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS jobs (
  id              TEXT PRIMARY KEY,
  type            TEXT NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled', 'interrupted')),
  progress        INTEGER NOT NULL DEFAULT 0,
  cursor_json     TEXT NOT NULL DEFAULT '{}',
  total           INTEGER NOT NULL DEFAULT 0,
  error           TEXT,
  idempotency_key TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  finished_at     TEXT
);
CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_jobs_idem ON jobs(idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  encrypted  INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS platform_credentials (
  platform             TEXT PRIMARY KEY,
  cookie_encrypted     TEXT,
  xsec_token_encrypted TEXT,
  expires_at           TEXT,
  updated_at           TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_sessions (
  id         TEXT PRIMARY KEY,
  title      TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_runs (
  id             TEXT PRIMARY KEY,
  session_id     TEXT REFERENCES agent_sessions(id) ON DELETE SET NULL,
  status         TEXT NOT NULL,
  steps_json     TEXT NOT NULL DEFAULT '[]',
  tool_calls_json TEXT NOT NULL DEFAULT '[]',
  error_json     TEXT,
  started_at     TEXT NOT NULL,
  finished_at    TEXT
);

CREATE TABLE IF NOT EXISTS entities (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL UNIQUE,
  name_key   TEXT NOT NULL UNIQUE,
  type       TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS entity_aliases (
  alias_key TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS relations (
  id               TEXT PRIMARY KEY,
  subject_id       TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
  predicate        TEXT NOT NULL,
  object_key       TEXT NOT NULL,
  object_kind      TEXT NOT NULL CHECK (object_kind IN ('entity', 'literal')),
  object_entity_id TEXT REFERENCES entities(id),
  confidence       REAL NOT NULL DEFAULT 1.0 CHECK (confidence BETWEEN 0 AND 1),
  verified         INTEGER NOT NULL DEFAULT 0 CHECK (verified IN (0, 1)),
  note             TEXT,
  source           TEXT,
  verified_at      TEXT,
  verified_by      TEXT,
  created_at       TEXT NOT NULL,
  UNIQUE(subject_id, predicate, object_key, object_kind),
  CHECK (
    (object_kind = 'entity' AND object_entity_id IS NOT NULL) OR
    (object_kind = 'literal' AND object_entity_id IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS idx_rel_sp ON relations(subject_id, predicate) WHERE verified = 1;

CREATE TABLE IF NOT EXISTS predicate_meta (
  predicate   TEXT PRIMARY KEY,
  cardinality TEXT NOT NULL CHECK (cardinality IN ('single', 'multi'))
);

CREATE VIRTUAL TABLE IF NOT EXISTS contents_fts USING fts5(
  title, text, tokenize='trigram'
);
CREATE VIRTUAL TABLE IF NOT EXISTS comments_fts USING fts5(
  text, tokenize='trigram'
);
`

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'init',
    sql: INIT_SQL
  },
  {
    version: 2,
    name: 'agent_run_input',
    sql: `
ALTER TABLE agent_runs ADD COLUMN input_text TEXT;
`
  },
  {
    version: 3,
    name: 'diagnosis',
    sql: `
CREATE TABLE IF NOT EXISTS diagnoses (
  id                 TEXT PRIMARY KEY,
  input_text         TEXT NOT NULL,
  image_urls_json    TEXT NOT NULL DEFAULT '[]',
  headline           TEXT NOT NULL,
  tags_json          TEXT NOT NULL DEFAULT '[]',
  next_steps_json    TEXT NOT NULL DEFAULT '[]',
  needs_human_review INTEGER NOT NULL DEFAULT 1,
  card_json          TEXT NOT NULL,
  created_at         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_diagnoses_created ON diagnoses(created_at DESC);

CREATE TABLE IF NOT EXISTS diagnosis_entities (
  id            TEXT PRIMARY KEY,
  diagnosis_id  TEXT NOT NULL REFERENCES diagnoses(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  entity_type   TEXT NOT NULL,
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_diag_entities ON diagnosis_entities(diagnosis_id);

CREATE TABLE IF NOT EXISTS diagnosis_claims (
  id            TEXT PRIMARY KEY,
  diagnosis_id  TEXT NOT NULL REFERENCES diagnoses(id) ON DELETE CASCADE,
  text          TEXT NOT NULL,
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_diag_claims ON diagnosis_claims(diagnosis_id);

CREATE TABLE IF NOT EXISTS diagnosis_evidence (
  id            TEXT PRIMARY KEY,
  diagnosis_id  TEXT NOT NULL REFERENCES diagnoses(id) ON DELETE CASCADE,
  claim_id      TEXT,
  source_name   TEXT NOT NULL,
  url           TEXT NOT NULL,
  title         TEXT,
  published_at  TEXT,
  excerpt       TEXT,
  relation      TEXT NOT NULL,
  source_tier   TEXT NOT NULL,
  retrieved_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_diag_evidence ON diagnosis_evidence(diagnosis_id);

CREATE TABLE IF NOT EXISTS diagnosis_detectors (
  id            TEXT PRIMARY KEY,
  diagnosis_id  TEXT NOT NULL REFERENCES diagnoses(id) ON DELETE CASCADE,
  detector_key  TEXT NOT NULL,
  status        TEXT NOT NULL,
  duration_ms   INTEGER NOT NULL DEFAULT 0,
  message       TEXT,
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_diag_detectors ON diagnosis_detectors(diagnosis_id);

CREATE TABLE IF NOT EXISTS diagnosis_feedback (
  id            TEXT PRIMARY KEY,
  diagnosis_id  TEXT NOT NULL REFERENCES diagnoses(id) ON DELETE CASCADE,
  tag           TEXT NOT NULL,
  verdict       TEXT NOT NULL CHECK (verdict IN ('confirmed', 'false_positive')),
  note          TEXT,
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_diag_feedback ON diagnosis_feedback(diagnosis_id);

CREATE TABLE IF NOT EXISTS search_cache (
  cache_key    TEXT PRIMARY KEY,
  payload_json TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_search_cache_expires ON search_cache(expires_at);
`
  },
  {
    version: 4,
    name: 'diagnosis_feedback_point',
    sql: `
ALTER TABLE diagnosis_feedback ADD COLUMN point_id TEXT;
`
  },
  {
    version: 5,
    name: 'agent_messages',
    sql: `
CREATE TABLE IF NOT EXISTS agent_messages (
  id         TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
  role       TEXT NOT NULL,
  content    TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_messages_session ON agent_messages(session_id, created_at);
`
  },
  {
    version: 6,
    name: 'session_files',
    sql: `
CREATE TABLE IF NOT EXISTS session_files (
  id          TEXT PRIMARY KEY,
  session_id  TEXT NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
  upload_id   TEXT NOT NULL,
  kind        TEXT NOT NULL,
  name        TEXT NOT NULL,
  mime        TEXT NOT NULL,
  size        INTEGER NOT NULL,
  url         TEXT NOT NULL,
  doc_kind    TEXT,
  description TEXT,
  source      TEXT NOT NULL DEFAULT 'upload',
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_session_files_session ON session_files(session_id, created_at);
`
  },
  {
    version: 7,
    name: 'diagnosis_snapshots',
    sql: `
CREATE TABLE IF NOT EXISTS diagnosis_snapshots (
  id          TEXT PRIMARY KEY,
  session_id  TEXT NOT NULL,
  input_text  TEXT NOT NULL,
  card_json   TEXT NOT NULL,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_diagnosis_snapshots_session
  ON diagnosis_snapshots(session_id, created_at);
`
  },
  {
    version: 8,
    name: 'ingest_sources',
    sql: `
CREATE TABLE IF NOT EXISTS sources (
  id               TEXT PRIMARY KEY,
  name             TEXT NOT NULL,
  platform         TEXT NOT NULL,
  kind             TEXT NOT NULL,
  url              TEXT NOT NULL,
  enabled          INTEGER NOT NULL DEFAULT 1,
  interval_minutes INTEGER NOT NULL DEFAULT 60,
  last_cursor      TEXT,
  last_run_at      TEXT,
  last_status      TEXT,
  last_error       TEXT,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sources_url ON sources(url);

CREATE TABLE IF NOT EXISTS raw_items (
  id         TEXT PRIMARY KEY,
  source_id  TEXT NOT NULL,
  url        TEXT NOT NULL,
  payload    TEXT NOT NULL,
  fetched_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_raw_items_source ON raw_items(source_id, fetched_at);

CREATE TABLE IF NOT EXISTS documents (
  id           TEXT PRIMARY KEY,
  source_id    TEXT NOT NULL,
  platform     TEXT NOT NULL,
  title        TEXT NOT NULL,
  content      TEXT NOT NULL,
  author       TEXT,
  published_at TEXT,
  url          TEXT NOT NULL,
  url_hash     TEXT NOT NULL,
  fetched_at   TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_documents_url_hash ON documents(url_hash);
CREATE INDEX IF NOT EXISTS idx_documents_source ON documents(source_id, published_at);
`
  },
  {
    version: 9,
    name: 'documents_dedupe_status',
    sql: `
ALTER TABLE documents ADD COLUMN last_status TEXT NOT NULL DEFAULT 'new';
ALTER TABLE documents ADD COLUMN last_seen_at TEXT;
CREATE INDEX IF NOT EXISTS idx_documents_status ON documents(last_status);
`
  },
  {
    version: 10,
    name: 'drop_broken_36kr_source',
    sql: `
DELETE FROM sources WHERE id = 'src-36kr' AND last_status = 'failed';
`
  },
  {
    version: 11,
    name: 'reset_weibo_login_links',
    sql: `
DELETE FROM documents WHERE platform = 'weibo' AND url LIKE 'https://s.weibo.com/%';
`
  },
  {
    version: 12,
    name: 'rebuild_weibo_hot_links',
    sql: '',
    run(db) {
      const rows = db
        .prepare(
          `SELECT id, title FROM documents
           WHERE platform = 'weibo' AND url LIKE 'https://www.baidu.com/s?wd=%'`
        )
        .all() as Array<{ id: string; title: string }>
      const find = db.prepare('SELECT id FROM documents WHERE url_hash = ?')
      const update = db.prepare('UPDATE documents SET url = ?, url_hash = ? WHERE id = ?')
      const remove = db.prepare('DELETE FROM documents WHERE id = ?')

      for (const row of rows) {
        const url = normalizeUrl(weiboSearchUrl(row.title))
        const hash = hashUrl(url)
        const clash = find.get(hash) as { id: string } | undefined
        if (clash && clash.id !== row.id) {
          remove.run(row.id)
          continue
        }
        update.run(url, hash, row.id)
      }
    }
  },
  {
    version: 13,
    name: 'x_auth_and_global_hot',
    sql: `
ALTER TABLE platform_credentials ADD COLUMN auto_auth_encrypted TEXT;

CREATE TABLE IF NOT EXISTS global_hot_sources (
  id               TEXT PRIMARY KEY,
  name             TEXT NOT NULL,
  platform         TEXT NOT NULL,
  kind             TEXT NOT NULL,
  category_hint    TEXT NOT NULL,
  url              TEXT NOT NULL,
  enabled          INTEGER NOT NULL DEFAULT 1,
  requires_x_auth  INTEGER NOT NULL DEFAULT 0,
  last_run_at      TEXT,
  last_status      TEXT,
  last_error       TEXT,
  updated_at       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS global_hot_items (
  id                     TEXT PRIMARY KEY,
  source_id              TEXT NOT NULL,
  platform               TEXT NOT NULL,
  source_name            TEXT NOT NULL,
  category               TEXT NOT NULL CHECK (category IN ('ai', 'tech', 'politics', 'other')),
  title                  TEXT NOT NULL,
  title_key              TEXT NOT NULL,
  summary                TEXT NOT NULL DEFAULT '',
  zh_brief               TEXT,
  url                    TEXT NOT NULL,
  url_hash               TEXT NOT NULL,
  content_hash           TEXT NOT NULL,
  author                 TEXT,
  published_at           TEXT,
  fetched_at             TEXT NOT NULL,
  metrics_json           TEXT NOT NULL DEFAULT '{}',
  score                  REAL NOT NULL DEFAULT 0,
  score_breakdown_json   TEXT NOT NULL DEFAULT '{}',
  matched_tags_json      TEXT NOT NULL DEFAULT '[]',
  triage_status          TEXT NOT NULL DEFAULT 'kept' CHECK (triage_status IN ('kept', 'dropped')),
  triage_method          TEXT NOT NULL DEFAULT 'rule_only' CHECK (triage_method IN ('rule_only', 'flash_llm')),
  drop_reason            TEXT,
  also_reported_by_json  TEXT NOT NULL DEFAULT '[]'
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_global_hot_url_hash ON global_hot_items(url_hash);
CREATE INDEX IF NOT EXISTS idx_global_hot_feed ON global_hot_items(triage_status, category, score DESC, fetched_at DESC);
`
  },
  {
    version: 14,
    name: 'keyword_searches',
    sql: `
CREATE TABLE IF NOT EXISTS keyword_searches (
  id           TEXT PRIMARY KEY,
  query        TEXT NOT NULL,
  scope        TEXT NOT NULL,
  intent       TEXT NOT NULL,
  summary      TEXT NOT NULL DEFAULT '',
  item_count   INTEGER NOT NULL DEFAULT 0,
  method_count INTEGER NOT NULL DEFAULT 0,
  report_json  TEXT NOT NULL,
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_keyword_searches_created ON keyword_searches(created_at DESC);
`
  },
  ...xMigrations,
  ...v18Migrations,
  ...v19Migrations,
  ...v20Migrations,
  ...v21Migrations,
  ...v22Migrations,
  ...v23Migrations,
  ...v24Migrations,
  ...v25Migrations,
  ...v26Migrations
]
