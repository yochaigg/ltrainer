import { firstName, renderTemplate, type AudienceType, type Channel, type MessageVars } from "../messages";
import { es } from "../i18n";
import { addDays, localDate, localDayRangeUtc, localTime, TZ, weekdayMon0 } from "../time";
import { all, first, run, stmt, tx, uid, type Db } from "./index";

export interface Audience {
  type: AudienceType;
  ref: string | null; // client id / session id / status / local date
  includeWaitlist?: boolean;
}

export interface Recipient {
  client_id: string;
  full_name: string;
  phone: string | null;
  email?: string | null;
  vars: MessageVars;
  waParams?: string[]; // WhatsApp API template variables
}

export interface SessionInfo {
  session_id: string;
  starts_at: string;
  type_name: string;
  location: string | null;
}

export function sessionVars(s: SessionInfo | undefined, tz: string): MessageVars {
  if (!s) return {};
  const d = localDate(s.starts_at, tz);
  const [, m, day] = d.split("-").map(Number);
  return {
    clase: s.type_name,
    fecha: `${es.days[weekdayMon0(d)]} ${day}/${m}`,
    hora: localTime(s.starts_at, tz),
    lugar: s.location ?? "",
  };
}

/** Everyone who should receive a message for this audience, with personal placeholder values. */
export async function resolveAudience(
  db: Db,
  a: Audience,
  opts: { now?: Date; tz?: string; businessName: string },
): Promise<{ label: string; recipients: Recipient[] }> {
  const tz = opts.tz ?? TZ;
  const now = (opts.now ?? new Date()).toISOString();
  type Row = { client_id: string; full_name: string; phone: string | null; email: string | null; sessions_left: number | null };
  // sessions_left = sum of active limited packs (null if none)
  const LEFT = `(SELECT SUM(cp.sessions_left) FROM client_products cp
     WHERE cp.client_id = c.id AND cp.status = 'active' AND cp.expires_at > ?) AS sessions_left`;
  let rows: Row[] = [];
  let label = "";
  const sessionsByClient = new Map<string, SessionInfo>();

  switch (a.type) {
    case "client": {
      rows = await all<Row>(db, `SELECT c.id AS client_id, c.full_name, c.phone, c.email, ${LEFT} FROM clients c WHERE c.id = ?`, now, a.ref);
      label = rows[0]?.full_name ?? "—";
      break;
    }
    case "all": {
      rows = await all<Row>(
        db,
        `SELECT c.id AS client_id, c.full_name, c.phone, c.email, ${LEFT} FROM clients c WHERE c.status = 'active' ORDER BY c.full_name`,
        now,
      );
      label = "All active clients";
      break;
    }
    case "status": {
      const st = ["active", "paused", "lead", "archived"].includes(a.ref ?? "") ? a.ref! : "active";
      rows = await all<Row>(
        db,
        `SELECT c.id AS client_id, c.full_name, c.phone, c.email, ${LEFT} FROM clients c WHERE c.status = ? ORDER BY c.full_name`,
        now,
        st,
      );
      label = `Status: ${st}`;
      break;
    }
    case "session": {
      const s = await first<SessionInfo & { status: string; cancelled_at: string | null }>(
        db,
        `SELECT s.id AS session_id, s.starts_at, s.location, s.status, s.cancelled_at, t.name AS type_name
         FROM sessions s JOIN session_types t ON t.id = s.session_type_id WHERE s.id = ?`,
        a.ref,
      );
      if (!s) return { label: "—", recipients: [] };
      // Booked clients; for a cancelled session, also those whose booking was cancelled WITH the session.
      rows = await all<Row>(
        db,
        `SELECT c.id AS client_id, c.full_name, c.phone, c.email, ${LEFT}
         FROM bookings b JOIN clients c ON c.id = b.client_id
         WHERE b.session_id = ?
           AND (b.status IN ('booked','attended','no_show')
                OR (? IS NOT NULL AND b.status = 'cancelled' AND b.updated_at >= ?))
         ORDER BY c.full_name`,
        now,
        s.session_id,
        s.cancelled_at,
        s.cancelled_at,
      );
      if (a.includeWaitlist) {
        const wl = await all<Row>(
          db,
          `SELECT c.id AS client_id, c.full_name, c.phone, c.email, ${LEFT}
           FROM waitlist w JOIN clients c ON c.id = w.client_id
           WHERE w.session_id = ? AND w.promoted = 0 ORDER BY w.created_at`,
          now,
          s.session_id,
        );
        const have = new Set(rows.map((r) => r.client_id));
        rows.push(...wl.filter((r) => !have.has(r.client_id)));
      }
      for (const r of rows) sessionsByClient.set(r.client_id, s);
      const v = sessionVars(s, tz);
      label = `${s.type_name} · ${v.fecha} ${v.hora}`;
      break;
    }
    case "day": {
      const day = a.ref && /^\d{4}-\d{2}-\d{2}$/.test(a.ref) ? a.ref : localDate(now, tz);
      const { start, end } = localDayRangeUtc(day, addDays(day, 1), tz);
      const list = await all<Row & SessionInfo>(
        db,
        `SELECT c.id AS client_id, c.full_name, c.phone, c.email, ${LEFT},
           s.id AS session_id, s.starts_at, s.location, t.name AS type_name
         FROM bookings b JOIN clients c ON c.id = b.client_id
         JOIN sessions s ON s.id = b.session_id JOIN session_types t ON t.id = s.session_type_id
         WHERE s.starts_at >= ? AND s.starts_at < ? AND b.status IN ('booked','attended','no_show')
         ORDER BY s.starts_at, c.full_name`,
        now,
        start,
        end,
      );
      const seen = new Set<string>();
      for (const r of list) {
        if (seen.has(r.client_id)) continue; // first class of the day per client
        seen.add(r.client_id);
        rows.push(r);
        sessionsByClient.set(r.client_id, r);
      }
      const [, m, d] = day.split("-").map(Number);
      label = `Everyone training ${es.days[weekdayMon0(day)]} ${d}/${m}`;
      break;
    }
    case "low_credits": {
      rows = await all<Row>(
        db,
        `SELECT c.id AS client_id, c.full_name, c.phone, c.email, ${LEFT} FROM clients c
         WHERE c.status = 'active' AND EXISTS (
           SELECT 1 FROM client_products cp WHERE cp.client_id = c.id AND cp.status = 'active'
             AND cp.expires_at > ? AND cp.sessions_left IS NOT NULL AND cp.sessions_left <= 2)
         ORDER BY c.full_name`,
        now,
        now,
      );
      label = "Clients with 2 or fewer classes left";
      break;
    }
    case "inactive": {
      const list = await all<Row & { last: string | null; alert_days: number }>(
        db,
        `SELECT c.id AS client_id, c.full_name, c.phone, c.email, c.alert_days, ${LEFT},
           (SELECT MAX(s.starts_at) FROM bookings b JOIN sessions s ON s.id = b.session_id
             WHERE b.client_id = c.id AND b.status = 'attended') AS last
         FROM clients c WHERE c.status = 'active' ORDER BY c.full_name`,
        now,
      );
      rows = list.filter((r) => r.last && Date.parse(now) - Date.parse(r.last) >= r.alert_days * 86400000);
      label = "Clients who haven't trained lately";
      break;
    }
  }

  return {
    label,
    recipients: rows.map((r) => ({
      client_id: r.client_id,
      full_name: r.full_name,
      phone: r.phone,
      email: r.email,
      vars: {
        nombre: firstName(r.full_name),
        nombre_completo: r.full_name,
        clases_restantes: r.sessions_left === null ? "" : String(r.sessions_left),
        negocio: opts.businessName,
        ...sessionVars(sessionsByClient.get(r.client_id), tz),
      },
    })),
  };
}

export interface NewNotification {
  channel: Channel;
  audience: Audience;
  label: string;
  template: string;
  recipients: Recipient[];
  kind?: "manual" | "day_before" | "hours_before" | "renewal";
  subject?: string | null;
  whatsapp?: boolean; // default true
  email?: boolean; // also email everyone who has an address
  waTemplate?: string | null; // WhatsApp API template (channel whatsapp_api)
  /** Tap-to-send WhatsApp is skipped for people who get the email (automatic reminders). */
  skipTapIfEmailed?: boolean;
  /** Extra statements to run in the same transaction (e.g. reminder_log rows). */
  extra?: (notificationId: string) => D1PreparedStatement[];
}

/**
 * Save a message and its personalised copies.
 * WhatsApp status: pending / skipped (no phone, WhatsApp off, or covered by email).
 * Email status: pending when email is on and the client has an address, else none.
 */
export async function createNotification(db: Db, n: NewNotification): Promise<string> {
  const id = uid();
  const wa = n.whatsapp ?? true;
  await tx(db, [
    stmt(
      db,
      `INSERT INTO notifications (id, channel, audience_type, audience_ref, audience_label, template, group_body,
         kind, subject, send_whatsapp, send_email, wa_template)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      n.channel,
      n.audience.type,
      n.audience.ref,
      n.label,
      n.template,
      groupBody(n.template, n.recipients[0]?.vars ?? {}),
      n.kind ?? "manual",
      n.subject ?? null,
      wa ? 1 : 0,
      n.email ? 1 : 0,
      n.waTemplate ?? null,
    ),
    ...n.recipients.map((r) => {
      const emailing = !!n.email && !!r.email;
      const auto = n.channel === "whatsapp_api";
      const [status, error] = !wa
        ? (["skipped", emailing ? "email only" : "WhatsApp off"] as const)
        : !r.phone
          ? (["skipped", "no phone"] as const)
          : emailing && n.skipTapIfEmailed && !auto
            ? (["skipped", "sent by email"] as const)
            : (["pending", null] as const);
      return stmt(
        db,
        `INSERT OR IGNORE INTO notification_recipients
           (id, notification_id, client_id, phone, body, status, error, email, email_status, wa_params)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        uid(),
        id,
        r.client_id,
        r.phone,
        renderTemplate(n.template, r.vars),
        status,
        error,
        r.email ?? null,
        emailing ? "pending" : "none",
        r.waParams ? JSON.stringify(r.waParams) : null,
      );
    }),
    ...(n.extra?.(id) ?? []),
  ]);
  return id;
}

/** The message addressed to everyone, for pasting into a WhatsApp group. */
export function groupBody(template: string, vars: MessageVars): string {
  return renderTemplate(template, { ...vars, nombre: "a todos", nombre_completo: "a todos", clases_restantes: "" });
}

export interface NotificationRow {
  id: string;
  channel: Channel;
  audience_type: AudienceType;
  audience_ref: string | null;
  audience_label: string;
  template: string;
  group_body: string | null;
  created_at: string;
  kind: "manual" | "day_before" | "hours_before" | "renewal";
  subject: string | null;
  send_whatsapp: number;
  send_email: number;
  wa_template: string | null;
  total: number;
  emailed: number;
  email_failed: number;
  sent: number;
  pending: number;
  skipped: number;
}

const COUNTS = `(SELECT COUNT(*) FROM notification_recipients r WHERE r.notification_id = n.id) AS total,
  (SELECT COUNT(*) FROM notification_recipients r WHERE r.notification_id = n.id AND r.status = 'sent') AS sent,
  (SELECT COUNT(*) FROM notification_recipients r WHERE r.notification_id = n.id AND r.status = 'pending') AS pending,
  (SELECT COUNT(*) FROM notification_recipients r WHERE r.notification_id = n.id AND r.status IN ('skipped','failed')) AS skipped,
  (SELECT COUNT(*) FROM notification_recipients r WHERE r.notification_id = n.id AND r.email_status = 'sent') AS emailed,
  (SELECT COUNT(*) FROM notification_recipients r WHERE r.notification_id = n.id AND r.email_status = 'failed') AS email_failed`;

export async function listNotifications(db: Db, limit = 50) {
  return all<NotificationRow>(db, `SELECT n.*, ${COUNTS} FROM notifications n ORDER BY n.created_at DESC LIMIT ?`, limit);
}

export async function getNotification(db: Db, id: string) {
  const n = await first<NotificationRow>(db, `SELECT n.*, ${COUNTS} FROM notifications n WHERE n.id = ?`, id);
  if (!n) return null;
  const recipients = await all<{
    id: string;
    client_id: string;
    full_name: string;
    phone: string | null;
    body: string;
    status: "pending" | "sent" | "skipped" | "failed";
    sent_at: string | null;
    error: string | null;
    email: string | null;
    email_status: "none" | "pending" | "sent" | "failed";
    email_error: string | null;
  }>(
    db,
    `SELECT r.id, r.client_id, c.full_name, r.phone, r.body, r.status, r.sent_at, r.error,
       r.email, r.email_status, r.email_error
     FROM notification_recipients r JOIN clients c ON c.id = r.client_id
     WHERE r.notification_id = ?
     ORDER BY CASE r.status WHEN 'pending' THEN 0 WHEN 'failed' THEN 1 WHEN 'sent' THEN 2 ELSE 3 END, c.full_name`,
    id,
  );
  return { ...n, recipients };
}

export async function setRecipientStatus(db: Db, recipientId: string, status: "pending" | "sent" | "skipped" | "failed") {
  await run(
    db,
    "UPDATE notification_recipients SET status = ?, sent_at = ? WHERE id = ?",
    status,
    status === "sent" ? new Date().toISOString() : null,
    recipientId,
  );
}

/** Messages a client received (for the client page). */
export async function clientMessages(db: Db, clientId: string, limit = 20) {
  return all<{
    id: string;
    notification_id: string;
    body: string;
    status: string;
    sent_at: string | null;
    created_at: string;
    email_status: string;
    kind: string;
  }>(
    db,
    `SELECT r.id, r.notification_id, r.body, r.status, r.sent_at, n.created_at, r.email_status, n.kind
     FROM notification_recipients r JOIN notifications n ON n.id = r.notification_id
     WHERE r.client_id = ? ORDER BY n.created_at DESC LIMIT ?`,
    clientId,
    limit,
  );
}
