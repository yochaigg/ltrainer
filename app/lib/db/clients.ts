import { all, first, run, stmt, tx, uid, nowIso, type Db } from "./index";
import type { Client, ClientStatus } from "./types";

export interface ClientInput {
  full_name: string;
  phone: string | null;
  email: string | null;
  instagram_handle: string | null;
  goals: string | null;
  injuries: string | null;
  notes: string | null;
  status: ClientStatus;
  alert_days: number;
}

export interface ClientListRow extends Client {
  sessions_left: number | null; // sum over active packs; null if any unlimited
  has_unlimited: number;
  active_packs: number;
}

export async function listClients(
  db: Db,
  opts: { q?: string; status?: ClientStatus | "all" } = {},
): Promise<ClientListRow[]> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (opts.status && opts.status !== "all") {
    where.push("c.status = ?");
    params.push(opts.status);
  } else if (!opts.status) {
    where.push("c.status != 'archived'");
  }
  if (opts.q) {
    where.push("(c.full_name LIKE ? OR c.phone LIKE ? OR c.email LIKE ? OR c.instagram_handle LIKE ?)");
    const like = `%${opts.q.replace(/[%_]/g, "")}%`;
    params.push(like, like, like, like);
  }
  const now = nowIso();
  return all<ClientListRow>(
    db,
    `SELECT c.*,
       (SELECT SUM(cp.sessions_left) FROM client_products cp
          WHERE cp.client_id = c.id AND cp.status = 'active' AND cp.expires_at > ?) AS sessions_left,
       (SELECT COUNT(*) FROM client_products cp
          WHERE cp.client_id = c.id AND cp.status = 'active' AND cp.expires_at > ? AND cp.sessions_left IS NULL) AS has_unlimited,
       (SELECT COUNT(*) FROM client_products cp
          WHERE cp.client_id = c.id AND cp.status = 'active' AND cp.expires_at > ?) AS active_packs
     FROM clients c
     ${where.length ? "WHERE " + where.join(" AND ") : ""}
     ORDER BY c.full_name COLLATE NOCASE`,
    now,
    now,
    now,
    ...params,
  );
}

export async function getClient(db: Db, id: string) {
  return first<Client>(db, "SELECT * FROM clients WHERE id = ?", id);
}

export async function findClientByPhone(db: Db, phone: string) {
  return first<Client>(db, "SELECT * FROM clients WHERE phone = ?", phone);
}

export async function createClient(db: Db, input: ClientInput): Promise<string> {
  const id = uid();
  await run(
    db,
    `INSERT INTO clients (id, full_name, phone, email, instagram_handle, goals, injuries, notes, status, alert_days)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    input.full_name,
    input.phone,
    input.email,
    input.instagram_handle,
    input.goals,
    input.injuries,
    input.notes,
    input.status,
    input.alert_days,
  );
  return id;
}

export async function updateClient(db: Db, id: string, input: ClientInput) {
  await run(
    db,
    `UPDATE clients SET full_name = ?, phone = ?, email = ?, instagram_handle = ?, goals = ?, injuries = ?,
       notes = ?, status = ?, alert_days = ?, updated_at = ? WHERE id = ?`,
    input.full_name,
    input.phone,
    input.email,
    input.instagram_handle,
    input.goals,
    input.injuries,
    input.notes,
    input.status,
    input.alert_days,
    nowIso(),
    id,
  );
}

export async function pauseAlerts(db: Db, id: string, untilIso: string | null) {
  await run(db, "UPDATE clients SET alerts_paused_until = ?, updated_at = ? WHERE id = ?", untilIso, nowIso(), id);
}

export interface ClientStats {
  this_month: number;
  last_attended: string | null;
  total_attended: number;
  no_shows: number;
}

export async function clientStats(db: Db, clientId: string, monthStartUtc: string): Promise<ClientStats> {
  const r = await first<ClientStats>(
    db,
    `SELECT
       SUM(CASE WHEN b.status = 'attended' AND s.starts_at >= ? THEN 1 ELSE 0 END) AS this_month,
       MAX(CASE WHEN b.status = 'attended' THEN s.starts_at END) AS last_attended,
       SUM(CASE WHEN b.status = 'attended' THEN 1 ELSE 0 END) AS total_attended,
       SUM(CASE WHEN b.status = 'no_show' THEN 1 ELSE 0 END) AS no_shows
     FROM bookings b JOIN sessions s ON s.id = b.session_id
     WHERE b.client_id = ?`,
    monthStartUtc,
    clientId,
  );
  return {
    this_month: r?.this_month ?? 0,
    last_attended: r?.last_attended ?? null,
    total_attended: r?.total_attended ?? 0,
    no_shows: r?.no_shows ?? 0,
  };
}

// ---------------------------------------------------------------- CSV import

export interface ImportRow {
  full_name: string;
  phone: string | null;
  email: string | null;
  sessions_left: number | null;
}

/**
 * Import clients. For rows with sessions_left > 0 a pack is created with the
 * chosen product, and the starting balance is written to credit_events.
 * Rows whose phone already exists are skipped.
 */
export async function importClients(
  db: Db,
  rows: ImportRow[],
  pack: { product_id: string; starts_at: string; expires_at: string } | null,
  defaultAlertDays: number,
): Promise<{ created: number; skipped: number }> {
  let created = 0;
  let skipped = 0;
  const statements: D1PreparedStatement[] = [];
  const seenPhones = new Set<string>();
  for (const r of rows) {
    if (r.phone) {
      if (seenPhones.has(r.phone) || (await findClientByPhone(db, r.phone))) {
        skipped++;
        continue;
      }
      seenPhones.add(r.phone);
    }
    const id = uid();
    statements.push(
      stmt(
        db,
        "INSERT INTO clients (id, full_name, phone, email, status, alert_days) VALUES (?, ?, ?, ?, 'active', ?)",
        id,
        r.full_name,
        r.phone,
        r.email,
        defaultAlertDays,
      ),
    );
    if (pack && r.sessions_left && r.sessions_left > 0) {
      const cpId = uid();
      statements.push(
        stmt(
          db,
          `INSERT INTO client_products (id, client_id, product_id, sessions_total, sessions_left, starts_at, expires_at, status, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'active', 'Imported from CSV')`,
          cpId,
          id,
          pack.product_id,
          r.sessions_left,
          r.sessions_left,
          pack.starts_at,
          pack.expires_at,
        ),
        stmt(
          db,
          "INSERT INTO credit_events (id, client_product_id, delta, reason) VALUES (?, ?, ?, ?)",
          uid(),
          cpId,
          r.sessions_left,
          "manual: imported balance",
        ),
      );
    }
    created++;
  }
  await tx(db, statements);
  return { created, skipped };
}
