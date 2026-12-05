-- 0005: admin login (email + password). Failed attempts, to slow down guessing.
CREATE TABLE login_failures (
  id TEXT PRIMARY KEY,
  ip TEXT NOT NULL,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_login_failures_at ON login_failures(at);
CREATE INDEX idx_login_failures_ip ON login_failures(ip, at);
