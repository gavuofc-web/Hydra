export const INITIAL_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS guild_settings (
  guild_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (guild_id, key)
);

CREATE TABLE IF NOT EXISTS clients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  discord_user_id TEXT NOT NULL,
  username TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (guild_id, discord_user_id)
);

CREATE TABLE IF NOT EXISTS services (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  min_price_cents INTEGER NOT NULL CHECK (min_price_cents >= 0),
  max_price_cents INTEGER NOT NULL CHECK (max_price_cents >= min_price_cents),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (guild_id, slug)
);

CREATE TABLE IF NOT EXISTS tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL UNIQUE,
  owner_user_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto', 'fechado')),
  created_at TEXT NOT NULL,
  closed_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tickets_one_open_per_owner
  ON tickets (guild_id, owner_user_id) WHERE status = 'aberto';
CREATE INDEX IF NOT EXISTS idx_tickets_owner ON tickets (guild_id, owner_user_id);

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  client_id INTEGER NOT NULL REFERENCES clients(id),
  service_id INTEGER REFERENCES services(id),
  status TEXT NOT NULL CHECK (status IN (
    'aguardando_detalhes', 'aguardando_orcamento', 'em_atendimento',
    'aguardando_pagamento', 'pago', 'entregue', 'concluido', 'cancelado'
  )),
  briefing TEXT,
  references_note TEXT,
  deadline_note TEXT,
  ai_summary TEXT,
  ai_summary_provider TEXT,
  final_price_cents INTEGER CHECK (final_price_cents IS NULL OR final_price_cents >= 0),
  assigned_to TEXT,
  delivery_note TEXT,
  completion_note TEXT,
  summary_message_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  delivered_at TEXT,
  completed_at TEXT,
  cancelled_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_orders_guild_status ON orders (guild_id, status);
CREATE INDEX IF NOT EXISTS idx_orders_ticket ON orders (ticket_id);

CREATE TABLE IF NOT EXISTS order_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  guild_id TEXT NOT NULL,
  actor_user_id TEXT,
  action TEXT NOT NULL,
  old_value TEXT,
  new_value TEXT,
  details TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_order_history_order ON order_history (order_id, created_at);

CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  guild_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  method TEXT NOT NULL,
  reference TEXT,
  note TEXT,
  recorded_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payments_order ON payments (order_id, created_at);

CREATE TABLE IF NOT EXISTS automod_configs (
  guild_id TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  anti_spam INTEGER NOT NULL DEFAULT 1 CHECK (anti_spam IN (0, 1)),
  anti_flood INTEGER NOT NULL DEFAULT 1 CHECK (anti_flood IN (0, 1)),
  anti_raid INTEGER NOT NULL DEFAULT 1 CHECK (anti_raid IN (0, 1)),
  anti_link INTEGER NOT NULL DEFAULT 1 CHECK (anti_link IN (0, 1)),
  anti_invite INTEGER NOT NULL DEFAULT 1 CHECK (anti_invite IN (0, 1)),
  anti_mention INTEGER NOT NULL DEFAULT 1 CHECK (anti_mention IN (0, 1)),
  ai_analysis INTEGER NOT NULL DEFAULT 1 CHECK (ai_analysis IN (0, 1)),
  spam_count INTEGER NOT NULL DEFAULT 5 CHECK (spam_count BETWEEN 2 AND 30),
  spam_window_seconds INTEGER NOT NULL DEFAULT 8 CHECK (spam_window_seconds BETWEEN 2 AND 120),
  flood_count INTEGER NOT NULL DEFAULT 10 CHECK (flood_count BETWEEN 3 AND 60),
  flood_window_seconds INTEGER NOT NULL DEFAULT 10 CHECK (flood_window_seconds BETWEEN 2 AND 120),
  mention_limit INTEGER NOT NULL DEFAULT 5 CHECK (mention_limit BETWEEN 1 AND 30),
  raid_joins INTEGER NOT NULL DEFAULT 8 CHECK (raid_joins BETWEEN 3 AND 100),
  raid_window_seconds INTEGER NOT NULL DEFAULT 30 CHECK (raid_window_seconds BETWEEN 5 AND 600),
  raid_min_account_age_days INTEGER NOT NULL DEFAULT 7 CHECK (raid_min_account_age_days BETWEEN 0 AND 365),
  log_channel_id TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS automod_violations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  channel_id TEXT,
  rule TEXT NOT NULL,
  action TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('low', 'medium', 'high')),
  message_excerpt TEXT,
  metadata_json TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_automod_violations_guild ON automod_violations (guild_id, created_at);
CREATE INDEX IF NOT EXISTS idx_automod_violations_user ON automod_violations (guild_id, user_id, created_at);

CREATE TABLE IF NOT EXISTS system_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT,
  category TEXT NOT NULL,
  level TEXT NOT NULL CHECK (level IN ('debug', 'info', 'warn', 'error')),
  actor_id TEXT,
  target_id TEXT,
  message TEXT NOT NULL,
  metadata_json TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_system_logs_guild ON system_logs (guild_id, created_at);

CREATE TABLE IF NOT EXISTS ai_providers (
  name TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  base_url TEXT NOT NULL,
  default_model TEXT,
  priority INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'unknown',
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  total_requests INTEGER NOT NULL DEFAULT 0,
  successes INTEGER NOT NULL DEFAULT 0,
  failures INTEGER NOT NULL DEFAULT 0,
  last_latency_ms INTEGER,
  last_error TEXT,
  last_error_category TEXT,
  last_checked_at TEXT,
  cooldown_until TEXT,
  circuit_state TEXT NOT NULL DEFAULT 'closed',
  circuit_opened_until TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_profiles (
  name TEXT PRIMARY KEY,
  description TEXT NOT NULL,
  candidates_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL
);
`;
