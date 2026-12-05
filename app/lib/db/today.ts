import { addDays, localDayRangeUtc, todayLocal } from "../time";
import { all, type Db } from "./index";
import type { BookingRow } from "./bookings";
import type { SessionRow } from "./sessions";

export interface UnpaidAlert {
  booking_id: string;
  client_id: string;
  full_name: string;
  starts_at: string;
  type_name: string;
  status: string;
}
export interface PackAlert {
  id: string;
  client_id: string;
  full_name: string;
  product_name: string;
  sessions_left: number | null;
  expires_at: string;
  phone: string | null;
}
export interface PaymentDueAlert {
  id: string;
  client_id: string;
  full_name: string;
  product_name: string;
  amount: number;
  created_at: string;
}
export interface InactiveAlert {
  client_id: string;
  full_name: string;
  phone: string | null;
  last_attended: string | null;
  alert_days: number;
}
export interface TrialItem {
  booking_id: string;
  client_id: string;
  full_name: string;
  phone: string | null;
  starts_at: string;
  status: string;
  health_status: "pending" | "signed" | null;
  health_token: string | null;
}
export interface FixedSlotAlert {
  session_id: string;
  client_id: string;
  full_name: string;
  starts_at: string;
}

export async function todayData(db: Db, now = new Date(), tz = "America/Montevideo") {
  const today = todayLocal(now, tz);
  const { start, end } = localDayRangeUtc(today, addDays(today, 1), tz);
  const nowIso = now.toISOString();

  const sessions = await all<SessionRow>(
    db,
    `SELECT s.*, t.name AS type_name, t.kind, t.color,
       (SELECT COUNT(*) FROM bookings b WHERE b.session_id = s.id AND b.status IN ('booked','attended','no_show')) AS booked,
       (SELECT COUNT(*) FROM waitlist w WHERE w.session_id = s.id AND w.promoted = 0) AS waitlisted
     FROM sessions s JOIN session_types t ON t.id = s.session_type_id
     WHERE s.starts_at >= ? AND s.starts_at < ? ORDER BY s.starts_at`,
    start,
    end,
  );
  const bookings = sessions.length
    ? await all<BookingRow>(
        db,
        `SELECT b.*, c.full_name, c.phone, p.name AS product_name, cp.sessions_left,
           (SELECT CASE WHEN SUM(h.status = 'signed') > 0 THEN 'signed' WHEN COUNT(*) > 0 THEN 'pending' END
              FROM health_declarations h WHERE h.client_id = b.client_id) AS health_status
         FROM bookings b JOIN clients c ON c.id = b.client_id
         LEFT JOIN client_products cp ON cp.id = b.client_product_id
         LEFT JOIN products p ON p.id = cp.product_id
         WHERE b.session_id IN (SELECT id FROM sessions WHERE starts_at >= ? AND starts_at < ?)
           AND b.status != 'cancelled'
         ORDER BY c.full_name COLLATE NOCASE`,
        start,
        end,
      )
    : [];

  const unpaid = await all<UnpaidAlert>(
    db,
    `SELECT b.id AS booking_id, c.id AS client_id, c.full_name, s.starts_at, t.name AS type_name, b.status
     FROM bookings b JOIN clients c ON c.id = b.client_id JOIN sessions s ON s.id = b.session_id
     JOIN session_types t ON t.id = s.session_type_id
     WHERE b.unpaid = 1 AND b.status != 'cancelled' ORDER BY s.starts_at DESC LIMIT 50`,
  );

  const lowPacks = await all<PackAlert>(
    db,
    `SELECT cp.id, c.id AS client_id, c.full_name, c.phone, p.name AS product_name, cp.sessions_left, cp.expires_at
     FROM client_products cp JOIN clients c ON c.id = cp.client_id JOIN products p ON p.id = cp.product_id
     WHERE cp.status = 'active' AND cp.sessions_left IS NOT NULL AND cp.sessions_left <= 2 AND cp.expires_at > ?
       AND c.status != 'archived' AND cp.renewed_to_id IS NULL AND cp.auto_renew = 0
     ORDER BY cp.sessions_left, cp.expires_at`,
    nowIso,
  );

  const expiring = await all<PackAlert>(
    db,
    `SELECT cp.id, c.id AS client_id, c.full_name, c.phone, p.name AS product_name, cp.sessions_left, cp.expires_at
     FROM client_products cp JOIN clients c ON c.id = cp.client_id JOIN products p ON p.id = cp.product_id
     WHERE cp.status = 'active' AND cp.expires_at > ? AND cp.expires_at <= ? AND c.status != 'archived'
       AND cp.renewed_to_id IS NULL AND cp.auto_renew = 0
       AND (cp.sessions_left IS NULL OR cp.sessions_left > 2)
     ORDER BY cp.expires_at`,
    nowIso,
    localDayRangeUtc(addDays(today, 6), addDays(today, 7), tz).start, // expires within 5 full days
  );

  const paymentDue = await all<PaymentDueAlert>(
    db,
    `SELECT cp.id, c.id AS client_id, c.full_name, p.name AS product_name,
       COALESCE(cp.paid_cents, cp.price_cents, 0) AS amount, cp.created_at
     FROM client_products cp JOIN clients c ON c.id = cp.client_id JOIN products p ON p.id = cp.product_id
     WHERE cp.payment_status = 'due' AND cp.status != 'cancelled'
     ORDER BY cp.created_at`,
  );

  const inactive = await all<InactiveAlert>(
    db,
    `SELECT c.id AS client_id, c.full_name, c.phone, c.alert_days,
       (SELECT MAX(s.starts_at) FROM bookings b JOIN sessions s ON s.id = b.session_id
          WHERE b.client_id = c.id AND b.status = 'attended') AS last_attended
     FROM clients c
     WHERE c.status = 'active'
       AND (c.alerts_paused_until IS NULL OR c.alerts_paused_until < ?)
       AND EXISTS (SELECT 1 FROM bookings b WHERE b.client_id = c.id AND b.status = 'attended')
       AND NOT EXISTS (SELECT 1 FROM bookings b JOIN sessions s ON s.id = b.session_id
          WHERE b.client_id = c.id AND b.status = 'booked' AND s.starts_at >= ? AND s.status = 'scheduled')`,
    nowIso,
    nowIso,
  );
  const inactiveFiltered = inactive.filter(
    (r) => r.last_attended && Date.parse(nowIso) - Date.parse(r.last_attended) >= r.alert_days * 86400000,
  );

  const trialsUpcoming = await all<TrialItem>(
    db,
    `SELECT b.id AS booking_id, c.id AS client_id, c.full_name, c.phone, s.starts_at, b.status,
       (SELECT CASE WHEN SUM(h.status = 'signed') > 0 THEN 'signed' WHEN COUNT(*) > 0 THEN 'pending' END
          FROM health_declarations h WHERE h.client_id = c.id) AS health_status,
       (SELECT h.token FROM health_declarations h WHERE h.client_id = c.id AND h.status = 'pending'
          ORDER BY h.created_at DESC LIMIT 1) AS health_token
     FROM bookings b JOIN clients c ON c.id = b.client_id JOIN sessions s ON s.id = b.session_id
     WHERE b.is_trial = 1 AND b.status = 'booked' AND s.starts_at >= ? AND s.status = 'scheduled'
     ORDER BY s.starts_at`,
    start,
  );

  // Call-after-trial reminders: trial session has ended and not yet followed up.
  const followups = await all<TrialItem>(
    db,
    `SELECT b.id AS booking_id, c.id AS client_id, c.full_name, c.phone, s.starts_at, b.status,
       NULL AS health_status, NULL AS health_token
     FROM bookings b JOIN clients c ON c.id = b.client_id JOIN sessions s ON s.id = b.session_id
     WHERE b.is_trial = 1 AND b.followup_done_at IS NULL AND s.ends_at <= ?
       AND b.status IN ('attended','no_show','booked')
     ORDER BY s.starts_at`,
    nowIso,
  );

  const fixedNoCredit = await all<FixedSlotAlert>(
    db,
    `SELECT s.id AS session_id, c.id AS client_id, c.full_name, s.starts_at
     FROM sessions s JOIN recurring_rules r ON r.id = s.recurring_rule_id JOIN clients c ON c.id = r.client_id
     WHERE s.status = 'scheduled' AND s.starts_at >= ? AND s.starts_at < ?
       AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id AND b.client_id = c.id AND b.status != 'cancelled')
     ORDER BY s.starts_at`,
    nowIso,
    localDayRangeUtc(addDays(today, 7), addDays(today, 8), tz).start,
  );

  return {
    today,
    sessions: sessions.map((s) => ({ ...s, bookings: bookings.filter((b) => b.session_id === s.id) })),
    alerts: { unpaid, paymentDue, lowPacks, expiring, inactive: inactiveFiltered, fixedNoCredit },
    trialsUpcoming,
    followups,
  };
}
