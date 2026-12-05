-- migrations/0001_init.sql  (Cloudflare D1 / SQLite)
PRAGMA foreign_keys = ON;

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE clients (
  id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  instagram_handle TEXT,
  goals TEXT,
  injuries TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','lead','archived')),
  alert_days INTEGER NOT NULL DEFAULT 7,
  alerts_paused_until TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX idx_clients_phone ON clients(phone) WHERE phone IS NOT NULL;
CREATE INDEX idx_clients_status ON clients(status);

CREATE TABLE products (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('pack','monthly','drop_in')),
  name TEXT NOT NULL,
  sessions_included INTEGER,              -- NULL = unlimited
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'UYU',
  valid_days INTEGER NOT NULL CHECK (valid_days > 0),
  applies_to TEXT NOT NULL DEFAULT 'any' CHECK (applies_to IN ('any','one_on_one','group')),
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE client_products (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id),
  sessions_total INTEGER,                 -- NULL = unlimited
  sessions_left INTEGER,                  -- NULL = unlimited
  starts_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','expired','paused','cancelled')),
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_cp_client_status ON client_products(client_id, status, expires_at);

CREATE TABLE session_types (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('one_on_one','group')),
  duration_min INTEGER NOT NULL CHECK (duration_min > 0),
  default_capacity INTEGER NOT NULL DEFAULT 1 CHECK (default_capacity > 0),
  color TEXT,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE recurring_rules (
  id TEXT PRIMARY KEY,
  session_type_id TEXT NOT NULL REFERENCES session_types(id),
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),   -- 0 = Monday
  start_time TEXT NOT NULL,                                   -- 'HH:MM' Montevideo local
  location TEXT,
  capacity INTEGER NOT NULL CHECK (capacity > 0),
  client_id TEXT REFERENCES clients(id) ON DELETE SET NULL,   -- fixed 1:1 slot
  valid_from TEXT NOT NULL,
  valid_until TEXT,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  session_type_id TEXT NOT NULL REFERENCES session_types(id),
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  capacity INTEGER NOT NULL CHECK (capacity > 0),
  location TEXT,
  recurring_rule_id TEXT REFERENCES recurring_rules(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','cancelled','completed')),
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (recurring_rule_id, starts_at)
);
CREATE INDEX idx_sessions_starts ON sessions(starts_at);

CREATE TABLE bookings (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked','attended','no_show','cancelled','late_cancel')),
  client_product_id TEXT REFERENCES client_products(id) ON DELETE SET NULL,
  unpaid INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (session_id, client_id)
);
CREATE INDEX idx_bookings_client ON bookings(client_id, status);

CREATE TABLE waitlist (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  promoted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (session_id, client_id)
);

CREATE TABLE credit_events (
  id TEXT PRIMARY KEY,
  client_product_id TEXT NOT NULL REFERENCES client_products(id) ON DELETE CASCADE,
  booking_id TEXT REFERENCES bookings(id) ON DELETE SET NULL,
  delta INTEGER NOT NULL,                 -- -1 consume, +1 refund, +/-N manual
  reason TEXT NOT NULL,                   -- 'attended','no_show','late_cancel','refund','manual: ...'
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_credit_events_cp ON credit_events(client_product_id);

INSERT INTO settings (key, value) VALUES
  ('timezone', 'America/Montevideo'),
  ('business_name', 'Ltrainer'),
  ('late_cancel_hours', '12'),
  ('no_show_uses_credit', '1'),
  ('default_alert_days', '7'),
  ('bank_details', '');
