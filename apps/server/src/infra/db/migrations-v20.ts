import type { Migration } from './migrations.js'

export const v20Migrations: Migration[] = [
  {
    version: 20,
    name: 'x_account_suspended_status',
    sql: `
CREATE TABLE x_accounts_v20 (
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
  health_status       TEXT NOT NULL DEFAULT 'unknown' CHECK (health_status IN ('ready', 'cooldown', 'expired', 'suspended', 'unknown')),
  cooldown_until      TEXT,
  consecutive_429     INTEGER NOT NULL DEFAULT 0,
  requests_today      INTEGER NOT NULL DEFAULT 0,
  requests_day        TEXT,
  last_used_at        TEXT,
  last_checked_at     TEXT,
  last_error          TEXT,
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL,
  email               TEXT,
  search_status       TEXT NOT NULL DEFAULT 'unknown' CHECK (search_status IN ('ok', 'restricted', 'unknown'))
);

INSERT INTO x_accounts_v20 (
  id, label, role, enabled, is_default, handle, display_name, x_user_id, avatar_url,
  cookie_encrypted, auto_auth_encrypted, health_status, cooldown_until, consecutive_429,
  requests_today, requests_day, last_used_at, last_checked_at, last_error, created_at,
  updated_at, email, search_status
)
SELECT
  id, label, role, enabled, is_default, handle, display_name, x_user_id, avatar_url,
  cookie_encrypted, auto_auth_encrypted, health_status, cooldown_until, consecutive_429,
  requests_today, requests_day, last_used_at, last_checked_at, last_error, created_at,
  updated_at, email, search_status
FROM x_accounts;

DROP TABLE x_accounts;
ALTER TABLE x_accounts_v20 RENAME TO x_accounts;
CREATE INDEX IF NOT EXISTS idx_x_accounts_role ON x_accounts(enabled, role, health_status);
`
  }
]
