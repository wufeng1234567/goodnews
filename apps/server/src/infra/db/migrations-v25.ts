import type { Migration } from './migrations.js'

export const v25Migrations: Migration[] = [
  {
    version: 25,
    name: 'platform_accounts_pool',
    sql: `
CREATE TABLE IF NOT EXISTS platform_accounts (
  id                   TEXT PRIMARY KEY,
  platform             TEXT NOT NULL CHECK (platform IN ('bilibili', 'douyin', 'xiaohongshu', 'taobao', 'jd')),
  label                TEXT NOT NULL DEFAULT '',
  role                 TEXT NOT NULL DEFAULT 'worker' CHECK (role IN ('main', 'worker')),
  enabled              INTEGER NOT NULL DEFAULT 1,
  is_default           INTEGER NOT NULL DEFAULT 0,
  nickname             TEXT,
  handle               TEXT,
  account_uid          TEXT,
  avatar_url           TEXT,
  login_meta_json      TEXT NOT NULL DEFAULT '{}',
  cookie_encrypted     TEXT,
  xsec_token_encrypted TEXT,
  health_status        TEXT NOT NULL DEFAULT 'unknown' CHECK (health_status IN ('ready', 'cooldown', 'expired', 'unknown')),
  cooldown_until       TEXT,
  requests_today       INTEGER NOT NULL DEFAULT 0,
  requests_day         TEXT,
  last_login_at        TEXT,
  last_used_at         TEXT,
  last_checked_at      TEXT,
  last_error           TEXT,
  created_at           TEXT NOT NULL,
  updated_at           TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_platform_accounts_plat
  ON platform_accounts(platform, is_default DESC, enabled, health_status);
`
  }
]
