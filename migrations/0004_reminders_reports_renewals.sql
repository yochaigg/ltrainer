-- 0004: automatic reminders, renewals (auto-renew + payment due), report dates.

-- Packs: auto-renew, link to the pack that replaced it, payment status, money dates.
ALTER TABLE client_products ADD COLUMN auto_renew INTEGER NOT NULL DEFAULT 0;
ALTER TABLE client_products ADD COLUMN renewed_to_id TEXT;
ALTER TABLE client_products ADD COLUMN payment_status TEXT NOT NULL DEFAULT 'paid'
  CHECK (payment_status IN ('paid','due'));
ALTER TABLE client_products ADD COLUMN paid_at TEXT;
ALTER TABLE client_products ADD COLUMN refunded_at TEXT;
UPDATE client_products SET paid_at = created_at WHERE paid_at IS NULL;
CREATE INDEX idx_cp_payment ON client_products(payment_status);

-- Messages: subject (email), kind, which channels, WhatsApp API template.
ALTER TABLE notifications ADD COLUMN subject TEXT;
ALTER TABLE notifications ADD COLUMN kind TEXT NOT NULL DEFAULT 'manual'
  CHECK (kind IN ('manual','day_before','hours_before','renewal'));
ALTER TABLE notifications ADD COLUMN send_whatsapp INTEGER NOT NULL DEFAULT 1;
ALTER TABLE notifications ADD COLUMN send_email INTEGER NOT NULL DEFAULT 0;
ALTER TABLE notifications ADD COLUMN wa_template TEXT;        -- set when WhatsApp goes through the API
CREATE INDEX idx_notifications_kind ON notifications(kind, created_at);

-- Per recipient: email delivery next to the WhatsApp one (status column).
ALTER TABLE notification_recipients ADD COLUMN email TEXT;
ALTER TABLE notification_recipients ADD COLUMN email_status TEXT NOT NULL DEFAULT 'none'
  CHECK (email_status IN ('none','pending','sent','failed'));
ALTER TABLE notification_recipients ADD COLUMN email_error TEXT;
ALTER TABLE notification_recipients ADD COLUMN wa_params TEXT;   -- JSON array for the API template
CREATE INDEX idx_nr_email_pending ON notification_recipients(email_status);

-- One row per reminder/nudge ever prepared, so nothing is sent twice.
CREATE TABLE reminder_log (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('day_before','hours_before','renewal')),
  ref_id TEXT NOT NULL,              -- booking id (reminders) or client_product id (renewal)
  notification_id TEXT REFERENCES notifications(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (kind, ref_id)
);

INSERT INTO settings (key, value) VALUES
  ('reminder_day_before', '1'),
  ('reminder_day_before_time', '19:00'),
  ('reminder_hours_before', '2'),          -- 0 = off
  ('renewal_nudge', '1'),
  ('reminder_email', '1'),                 -- email reminders to clients who have an email
  ('reminder_whatsapp', '1'),              -- WhatsApp reminders (automatic with API, else tap list)
  ('email_from', ''),                      -- e.g. hola@tudominio.uy (domain on Cloudflare Email Service)
  ('email_reply_to', ''),
  ('wa_template_day_before', ''),         -- approved WhatsApp template names (phase 4 API)
  ('wa_template_hours_before', ''),
  ('wa_template_renewal', ''),
  ('wa_template_language', 'es');
