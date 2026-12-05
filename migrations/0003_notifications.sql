-- 0003: notifications (messages to one client, all clients, a class, a day, ...)
CREATE TABLE notifications (
  id TEXT PRIMARY KEY,
  channel TEXT NOT NULL DEFAULT 'whatsapp_link'
    CHECK (channel IN ('whatsapp_link','whatsapp_api','email','in_app')),
  audience_type TEXT NOT NULL
    CHECK (audience_type IN ('client','all','status','session','day','low_credits','inactive')),
  audience_ref TEXT,                 -- client id / session id / status / 'YYYY-MM-DD'
  audience_label TEXT NOT NULL,      -- human description, e.g. "Funcional · lun 8/12 07:00"
  template TEXT NOT NULL,            -- body as written, with {placeholders}
  group_body TEXT,                   -- same text addressed to everyone ("¡Hola a todos!"), for WhatsApp groups
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_notifications_created ON notifications(created_at);

CREATE TABLE notification_recipients (
  id TEXT PRIMARY KEY,
  notification_id TEXT NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  phone TEXT,
  body TEXT NOT NULL,                -- final personalised text
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','skipped','failed')),
  sent_at TEXT,
  error TEXT,
  UNIQUE (notification_id, client_id)
);
CREATE INDEX idx_nr_notification ON notification_recipients(notification_id, status);
CREATE INDEX idx_nr_client ON notification_recipients(client_id);

-- When a session is cancelled, remember when (to know who was booked at that moment)
ALTER TABLE sessions ADD COLUMN cancelled_at TEXT;
