import type { Migration } from './migrations.js'

export const xMigrations: Migration[] = [
  {
    version: 15,
    name: 'x_multi_accounts',
    sql: `
CREATE TABLE IF NOT EXISTS x_accounts (
  id                  TEXT PRIMARY KEY,
  label               TEXT NOT NULL DEFAULT '',
  role                TEXT NOT NULL DEFAULT 'worker' CHECK (role IN ('main', 'worker')),
  enabled             INTEGER NOT NULL DEFAULT 1,
  is_default          INTEGER NOT NULL DEFAULT 0,
  handle              TEXT,
  display_name        TEXT,
  x_user_id           TEXT,
  avatar_url          TEXT,
  cookie_encrypted    TEXT,
  auto_auth_encrypted TEXT,
  health_status       TEXT NOT NULL DEFAULT 'unknown' CHECK (health_status IN ('ready', 'cooldown', 'expired', 'unknown')),
  cooldown_until      TEXT,
  consecutive_429     INTEGER NOT NULL DEFAULT 0,
  requests_today      INTEGER NOT NULL DEFAULT 0,
  requests_day        TEXT,
  last_used_at        TEXT,
  last_checked_at     TEXT,
  last_error          TEXT,
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_x_accounts_role ON x_accounts(enabled, role, health_status);
`,
    run(db) {
      const legacy = db
        .prepare(
          `SELECT cookie_encrypted, auto_auth_encrypted, updated_at
           FROM platform_credentials
           WHERE platform = 'x' AND (cookie_encrypted IS NOT NULL OR auto_auth_encrypted IS NOT NULL)`
        )
        .get() as
        | {
            cookie_encrypted: string | null
            auto_auth_encrypted: string | null
            updated_at: string
          }
        | undefined
      if (!legacy) return

      const now = legacy.updated_at || new Date().toISOString()
      const healthStatus = legacy.cookie_encrypted ? 'ready' : 'unknown'
      db.prepare(
        `INSERT OR IGNORE INTO x_accounts (
           id, label, role, enabled, is_default,
           cookie_encrypted, auto_auth_encrypted, health_status,
           created_at, updated_at
         ) VALUES (?, ?, ?, 1, 1, ?, ?, ?, ?, ?)`
      ).run(
        'default',
        '默认账号',
        'main',
        legacy.cookie_encrypted,
        legacy.auto_auth_encrypted,
        healthStatus,
        now,
        now
      )
    }
  },
  {
    version: 16,
    name: 'x_followed_bloggers',
    sql: `
CREATE TABLE IF NOT EXISTS x_bloggers (
  id                TEXT PRIMARY KEY,
  handle            TEXT NOT NULL UNIQUE,
  display_name      TEXT,
  x_user_id         TEXT,
  bio               TEXT,
  followers_count   INTEGER,
  avatar_url        TEXT,
  group_name        TEXT NOT NULL DEFAULT 'AI 干货',
  source_account_id TEXT,
  enabled           INTEGER NOT NULL DEFAULT 1,
  pinned            INTEGER NOT NULL DEFAULT 0,
  last_fetched_at   TEXT,
  last_status       TEXT,
  last_error        TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_x_bloggers_enabled ON x_bloggers(enabled, pinned DESC, updated_at DESC);

CREATE TABLE IF NOT EXISTS x_blogger_posts (
  id                TEXT PRIMARY KEY,
  tweet_id          TEXT NOT NULL,
  mode              TEXT NOT NULL CHECK (mode IN ('tracked', 'following')),
  source_account_id TEXT,
  blogger_handle    TEXT NOT NULL,
  blogger_name      TEXT,
  post_type         TEXT NOT NULL DEFAULT 'original' CHECK (post_type IN ('original', 'quote', 'retweet', 'reply')),
  title             TEXT NOT NULL,
  summary           TEXT NOT NULL,
  zh_brief          TEXT,
  url               TEXT NOT NULL,
  url_hash          TEXT NOT NULL,
  published_at      TEXT,
  fetched_at        TEXT NOT NULL,
  metrics_json      TEXT NOT NULL DEFAULT '{}',
  quoted_text       TEXT,
  lang              TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_x_blogger_posts_mode_url ON x_blogger_posts(mode, url_hash);
CREATE INDEX IF NOT EXISTS idx_x_blogger_posts_feed ON x_blogger_posts(mode, published_at DESC, fetched_at DESC);
CREATE INDEX IF NOT EXISTS idx_x_blogger_posts_handle ON x_blogger_posts(blogger_handle, published_at DESC);

CREATE TABLE IF NOT EXISTS x_blogger_digests (
  id              TEXT PRIMARY KEY,
  mode            TEXT NOT NULL,
  time_range      TEXT NOT NULL,
  account_id      TEXT,
  group_name      TEXT,
  summary         TEXT NOT NULL DEFAULT '',
  highlights_json TEXT NOT NULL DEFAULT '[]',
  post_count      INTEGER NOT NULL DEFAULT 0,
  blogger_count   INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_x_blogger_digests_created ON x_blogger_digests(created_at DESC);
`
  },
  {
    version: 17,
    name: 'x_account_email_and_search_health',
    sql: `
ALTER TABLE x_accounts ADD COLUMN email TEXT;
ALTER TABLE x_accounts ADD COLUMN search_status TEXT NOT NULL DEFAULT 'unknown' CHECK (search_status IN ('ok', 'restricted', 'unknown'));
`
  }
]
