-- 0002: trial classes, health declarations, trial follow-ups,
--       promotions, price history and pack refunds.

-- Promotions (discounts applied when a pack/membership is assigned or sold)
CREATE TABLE promotions (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT,                                -- optional code, e.g. VERANO26
  kind TEXT NOT NULL CHECK (kind IN ('percent','fixed')),
  value INTEGER NOT NULL CHECK (value >= 0), -- percent (0-100) or cents
  product_id TEXT REFERENCES products(id) ON DELETE CASCADE, -- NULL = any product
  valid_from TEXT,                          -- 'YYYY-MM-DD' Montevideo, inclusive
  valid_until TEXT,                         -- 'YYYY-MM-DD' Montevideo, inclusive
  max_uses INTEGER,                         -- NULL = unlimited
  uses INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX idx_promotions_code ON promotions(code) WHERE code IS NOT NULL;

-- Every price change on a product is kept
CREATE TABLE price_history (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  old_cents INTEGER NOT NULL,
  new_cents INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_price_history_product ON price_history(product_id, created_at);

-- What was charged for a pack, which promotion, and any money refunded.
-- (Phase 3 payments will reference client_products.)
ALTER TABLE client_products ADD COLUMN price_cents INTEGER;
ALTER TABLE client_products ADD COLUMN paid_cents INTEGER;
ALTER TABLE client_products ADD COLUMN promotion_id TEXT REFERENCES promotions(id) ON DELETE SET NULL;
ALTER TABLE client_products ADD COLUMN refunded_cents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE client_products ADD COLUMN refund_reason TEXT;

-- Free first (trial) class + reminder to call after it
ALTER TABLE bookings ADD COLUMN is_trial INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bookings ADD COLUMN followup_done_at TEXT;
ALTER TABLE bookings ADD COLUMN followup_notes TEXT;
CREATE INDEX idx_bookings_trial ON bookings(is_trial, followup_done_at);

-- Health declaration (signed online through a private link before the trial)
CREATE TABLE health_declarations (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','signed')),
  answers_json TEXT,
  signer_name TEXT,
  signer_document TEXT,                     -- cédula
  signature_png TEXT,                       -- data:image/png;base64,...
  signed_at TEXT,
  sent_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_health_client ON health_declarations(client_id, status);

INSERT INTO settings (key, value) VALUES
  ('trial_enabled', '1'),
  ('public_base_url', '');
UPDATE settings SET value = '24' WHERE key = 'late_cancel_hours';
