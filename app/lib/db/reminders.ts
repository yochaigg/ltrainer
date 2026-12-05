/**
 * Automatic reminders, run every 15 minutes by the cron:
 *  - day before ("mañana a las 07:00") after the configured time
 *  - N hours before the class
 *  - renewal nudge when a pack is about to run out (daytime only)
 * Each booking/pack gets each reminder at most once (reminder_log UNIQUE(kind, ref_id)).
 * They become notifications: email goes out automatically, WhatsApp too when the
 * Business API is set up; otherwise WhatsApp waits as tap-to-send on Today.
 */
import { es } from "../i18n";
import { firstName } from "../messages";
import { dayBeforeDue, hoursBeforeDue, isDaytime, needsRenewalNudge, type RenewalCandidate } from "../reminders";
import { localDate } from "../time";
import { all, first, run, stmt, uid, type Db } from "./index";
import { createNotification, sessionVars, type Recipient, type SessionInfo } from "./messages";
import { getSettings, type Settings } from "./settings";

export interface ReminderCapabilities {
  emailReady: boolean; // binding + from address
  whatsappApi: boolean; // Cloud API secrets set
}

type Kind = "day_before" | "hours_before" | "renewal";

interface BookingRow extends SessionInfo {
  booking_id: string;
  booking_created: string;
  client_id: string;
  full_name: string;
  phone: string | null;
  email: string | null;
}

function channelFor(kind: Kind, s: Settings, caps: ReminderCapabilities) {
  const tpl = kind === "day_before" ? s.wa_template_day_before : kind === "hours_before" ? s.wa_template_hours_before : s.wa_template_renewal;
  const api = caps.whatsappApi && !!tpl;
  return {
    channel: api ? ("whatsapp_api" as const) : ("whatsapp_link" as const),
    waTemplate: api ? tpl : null,
    whatsapp: s.reminder_whatsapp,
    email: s.reminder_email && caps.emailReady,
  };
}

async function bookingCandidates(db: Db, now: Date, horizonH: number, kind: Kind) {
  return all<BookingRow>(
    db,
    `SELECT b.id AS booking_id, b.created_at AS booking_created, c.id AS client_id, c.full_name, c.phone, c.email,
       s.id AS session_id, s.starts_at, s.location, t.name AS type_name
     FROM bookings b
     JOIN sessions s ON s.id = b.session_id JOIN session_types t ON t.id = s.session_type_id
     JOIN clients c ON c.id = b.client_id
     WHERE b.status = 'booked' AND s.status = 'scheduled' AND s.starts_at > ? AND s.starts_at <= ?
       AND NOT EXISTS (SELECT 1 FROM reminder_log l WHERE l.kind = ? AND l.ref_id = b.id)
     ORDER BY s.starts_at, c.full_name`,
    now.toISOString(),
    new Date(now.getTime() + horizonH * 3600_000).toISOString(),
    kind,
  );
}

function bookingRecipient(r: BookingRow, s: Settings): Recipient {
  const v = sessionVars(r, s.timezone);
  const nombre = firstName(r.full_name);
  return {
    client_id: r.client_id,
    full_name: r.full_name,
    phone: r.phone,
    email: r.email,
    vars: {
      ...v,
      nombre,
      nombre_completo: r.full_name,
      negocio: s.business_name,
      en_lugar: r.location ? ` en ${r.location}` : "",
    },
    waParams: [nombre, v.clase ?? "", v.fecha ?? "", v.hora ?? "", v.lugar ?? ""],
  };
}

/** One notification per class, so the trainer sees "07:00 Funcional · 6 reminders". */
async function queueBookingReminders(db: Db, kind: "day_before" | "hours_before", rows: BookingRow[], s: Settings, caps: ReminderCapabilities) {
  const bySession = new Map<string, BookingRow[]>();
  for (const r of rows) bySession.set(r.session_id, [...(bySession.get(r.session_id) ?? []), r]);
  const ch = channelFor(kind, s, caps);
  let n = 0;
  for (const [sessionId, list] of bySession) {
    const v = sessionVars(list[0], s.timezone);
    await createNotification(db, {
      ...ch,
      kind,
      audience: { type: "session", ref: sessionId },
      label: `${kind === "day_before" ? "Reminder (day before)" : `Reminder (${s.reminder_hours_before}h before)`} · ${v.clase} ${v.fecha} ${v.hora}`,
      template: kind === "day_before" ? es.reminders.dayBefore : es.reminders.hoursBefore,
      subject: kind === "day_before" ? es.reminders.subjectDayBefore : es.reminders.subjectHoursBefore,
      recipients: list.map((r) => bookingRecipient(r, s)),
      skipTapIfEmailed: true,
      extra: (nid) =>
        list.map((r) => stmt(db, "INSERT OR IGNORE INTO reminder_log (id, kind, ref_id, notification_id) VALUES (?, ?, ?, ?)", uid(), kind, r.booking_id, nid)),
    });
    n += list.length;
  }
  return n;
}

async function queueRenewalNudges(db: Db, now: Date, s: Settings, caps: ReminderCapabilities) {
  const nowIso = now.toISOString();
  const rows = await all<
    RenewalCandidate & { id: string; client_id: string; full_name: string; phone: string | null; email: string | null }
  >(
    db,
    `SELECT cp.id, cp.client_id, cp.sessions_left, cp.expires_at, cp.status, cp.auto_renew, cp.renewed_to_id,
       c.full_name, c.phone, c.email,
       EXISTS (SELECT 1 FROM client_products o WHERE o.client_id = cp.client_id AND o.id != cp.id
               AND o.status = 'active' AND o.expires_at > ? AND (o.sessions_left IS NULL OR o.sessions_left > 2)) AS has_other_pack
     FROM client_products cp JOIN clients c ON c.id = cp.client_id
     WHERE cp.status = 'active' AND c.status = 'active' AND cp.expires_at > ?
       AND NOT EXISTS (SELECT 1 FROM reminder_log l WHERE l.kind = 'renewal' AND l.ref_id = cp.id)`,
    nowIso,
    nowIso,
  );
  const due = rows.filter((p) => needsRenewalNudge(p, now));
  if (!due.length) return 0;
  const recipients: Recipient[] = due.map((p) => {
    const nombre = firstName(p.full_name);
    const left = p.sessions_left;
    const txt =
      left === null
        ? `vence el ${localDate(p.expires_at, s.timezone).split("-").reverse().slice(0, 2).join("/")}`
        : left === 1
          ? "te queda 1 clase"
          : `te quedan ${left} clases`;
    return {
      client_id: p.client_id,
      full_name: p.full_name,
      phone: p.phone,
      email: p.email,
      vars: {
        nombre,
        nombre_completo: p.full_name,
        negocio: s.business_name,
        clases_restantes: left === null ? "" : String(left),
        clases_restantes_txt: txt,
      },
      waParams: [nombre, left === null ? "" : String(left)],
    };
  });
  await createNotification(db, {
    ...channelFor("renewal", s, caps),
    kind: "renewal",
    audience: { type: "low_credits", ref: null },
    label: "Renewal nudge · packs running out",
    template: es.reminders.renewal,
    subject: es.reminders.subjectRenewal,
    recipients,
    skipTapIfEmailed: true,
    extra: (nid) =>
      due.map((p) => stmt(db, "INSERT OR IGNORE INTO reminder_log (id, kind, ref_id, notification_id) VALUES (?, ?, ?, ?)", uid(), "renewal", p.id, nid)),
  });
  return due.length;
}

/** Tap-to-send class reminders whose class already started are no longer useful. */
async function expireStaleTaps(db: Db, now: Date) {
  await run(
    db,
    `UPDATE notification_recipients SET status = 'skipped', error = 'class started'
     WHERE status = 'pending' AND notification_id IN (
       SELECT n.id FROM notifications n JOIN sessions s ON s.id = n.audience_ref
       WHERE n.kind IN ('day_before','hours_before') AND s.starts_at <= ?)`,
    now.toISOString(),
  );
}

export async function prepareReminders(db: Db, now: Date, caps: ReminderCapabilities) {
  const s = await getSettings(db);
  const rs = { dayBefore: s.reminder_day_before, dayBeforeTime: s.reminder_day_before_time, hoursBefore: s.reminder_hours_before };
  await expireStaleTaps(db, now);
  let dayBefore = 0;
  let hoursBefore = 0;
  let renewal = 0;
  if (rs.dayBefore) {
    const rows = (await bookingCandidates(db, now, 48, "day_before")).filter((r) => dayBeforeDue(r.starts_at, now, rs, s.timezone));
    dayBefore = await queueBookingReminders(db, "day_before", rows, s, caps);
  }
  if (rs.hoursBefore > 0) {
    const rows = (await bookingCandidates(db, now, rs.hoursBefore, "hours_before")).filter((r) =>
      hoursBeforeDue(r.starts_at, r.booking_created, now, rs),
    );
    hoursBefore = await queueBookingReminders(db, "hours_before", rows, s, caps);
  }
  if (s.renewal_nudge && isDaytime(now, s.timezone)) renewal = await queueRenewalNudges(db, now, s, caps);
  return { dayBefore, hoursBefore, renewal };
}

/** Automatic messages still waiting for a tap (for Today). */
export async function pendingAutoMessages(db: Db) {
  return all<{ id: string; kind: string; audience_label: string; created_at: string; pending: number }>(
    db,
    `SELECT n.id, n.kind, n.audience_label, n.created_at,
       (SELECT COUNT(*) FROM notification_recipients r WHERE r.notification_id = n.id AND r.status = 'pending') AS pending
     FROM notifications n
     WHERE n.kind != 'manual' AND n.channel = 'whatsapp_link'
       AND EXISTS (SELECT 1 FROM notification_recipients r WHERE r.notification_id = n.id AND r.status = 'pending')
     ORDER BY n.created_at`,
  );
}

export async function lastReminderRun(db: Db) {
  return first<{ created_at: string }>(db, "SELECT created_at FROM reminder_log ORDER BY created_at DESC LIMIT 1");
}
