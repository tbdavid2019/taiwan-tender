CREATE TABLE IF NOT EXISTS api_keys (
  key_hash TEXT PRIMARY KEY,
  key_prefix TEXT NOT NULL,
  device_hash TEXT NOT NULL UNIQUE,
  ip_hash TEXT NOT NULL,
  plan TEXT NOT NULL DEFAULT 'free_device',
  status TEXT NOT NULL DEFAULT 'active',
  credits_balance INTEGER NOT NULL DEFAULT 1000,
  credits_used INTEGER NOT NULL DEFAULT 0,
  daily_limit INTEGER NOT NULL DEFAULT 200,
  daily_used INTEGER NOT NULL DEFAULT 0,
  daily_date TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  last_used_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_api_keys_ip_created ON api_keys(ip_hash, created_at);

CREATE TABLE IF NOT EXISTS credit_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key_hash TEXT NOT NULL,
  delta INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  reason TEXT NOT NULL,
  reference_id TEXT,
  note TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_credit_ledger_key ON credit_ledger(key_hash, created_at);
CREATE INDEX IF NOT EXISTS idx_credit_ledger_key_id ON credit_ledger(key_hash, id DESC);

CREATE TABLE IF NOT EXISTS anon_usage (
  ip_date_key TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
