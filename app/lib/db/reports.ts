/**
 * Monthly report: money in/out, attendance, fill rate per time slot, clients, trials.
 * A month is a Montevideo calendar month; money is counted when it's paid (paid_at)
 * or refunded (refunded_at), classes when they take place.
 */
import { localDate, localDayRangeUtc, localTime, TZ, weekdayMon0 } from "../time";
import { all, first, type Db } from "./index";

export function monthBounds(month: string, tz = TZ) {
  const from = `${month}-01`;
  const [y, m] = month.split("-").map(Number);
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
  const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
  return { from, to: next, prev, next: next.slice(0, 7), ...localDayRangeUtc(from, next, tz) };
}

export interface MonthReport {
  month: string;
  money: { collected: number; refunds: number; net: number; discounts: number; packsSold: number; due: number; dueCount: number };
  byProduct: { name: string; count: number; cents: number }[];
  classes: {
    held: number;
    cancelled: number;
    attended: number;
    noShow: number;
    lateCancel: number;
    cancelledByClient: number;
    attendanceRate: number | null; // attended / (attended + no-show)
    fillRate: number | null; // places taken / capacity, group classes
  };
  bySlot: { key: string; weekday: number; time: string; sessions: number; taken: number; capacity: number }[];
  byType: { name: string; sessions: number; attended: number }[];
  clients: { trained: number; newClients: number; trials: number; trialsConverted: number };
}

const rate = (a: number, b: number) => (b > 0 ? a / b : null);

export async function monthReport(db: Db, month: string, now = new Date(), tz = TZ): Promise<MonthReport> {
  const b = monthBounds(month, tz);
  const end = b.end < now.toISOString() ? b.end : now.toISOString(); // classes held so far

  const money = await first<{ collected: number; discounts: number; packs: number }>(
    db,
    `SELECT COALESCE(SUM(COALESCE(paid_cents, price_cents, 0)), 0) AS collected,
       COALESCE(SUM(CASE WHEN promotion_id IS NOT NULL THEN MAX(COALESCE(price_cents, 0) - COALESCE(paid_cents, price_cents, 0), 0) ELSE 0 END), 0) AS discounts,
       COUNT(*) AS packs
     FROM client_products WHERE paid_at >= ? AND paid_at < ?`,
    b.start,
    b.end,
  );
  const refunds = await first<{ cents: number }>(
    db,
    "SELECT COALESCE(SUM(refunded_cents), 0) AS cents FROM client_products WHERE refunded_at >= ? AND refunded_at < ?",
    b.start,
    b.end,
  );
  const due = await first<{ cents: number; n: number }>(
    db,
    `SELECT COALESCE(SUM(COALESCE(paid_cents, price_cents, 0)), 0) AS cents, COUNT(*) AS n
     FROM client_products WHERE payment_status = 'due' AND status != 'cancelled'`,
  );
  const byProduct = await all<{ name: string; count: number; cents: number }>(
    db,
    `SELECT p.name, COUNT(*) AS count, COALESCE(SUM(COALESCE(cp.paid_cents, cp.price_cents, 0)), 0) AS cents
     FROM client_products cp JOIN products p ON p.id = cp.product_id
     WHERE cp.paid_at >= ? AND cp.paid_at < ?
     GROUP BY p.id ORDER BY cents DESC, p.name`,
    b.start,
    b.end,
  );

  type S = { id: string; starts_at: string; status: string; capacity: number; kind: string; type_name: string; attended: number; no_show: number; late: number; cxl: number; booked: number };
  const sessions = await all<S>(
    db,
    `SELECT s.id, s.starts_at, s.status, s.capacity, t.kind, t.name AS type_name,
       SUM(b.status = 'attended') AS attended, SUM(b.status = 'no_show') AS no_show,
       SUM(b.status = 'late_cancel') AS late, SUM(b.status = 'cancelled') AS cxl, SUM(b.status = 'booked') AS booked
     FROM sessions s JOIN session_types t ON t.id = s.session_type_id
     LEFT JOIN bookings b ON b.session_id = s.id
     WHERE s.starts_at >= ? AND s.starts_at < ?
     GROUP BY s.id ORDER BY s.starts_at`,
    b.start,
    end,
  );
  const held = sessions.filter((s) => s.status !== "cancelled");
  const sum = (k: keyof S, list = held) => list.reduce((a, s) => a + (Number(s[k]) || 0), 0);
  const taken = (s: S) => (s.attended || 0) + (s.no_show || 0) + (s.booked || 0);
  const group = held.filter((s) => s.kind === "group");

  const slots = new Map<string, MonthReport["bySlot"][number]>();
  for (const s of group) {
    const d = localDate(s.starts_at, tz);
    const wd = weekdayMon0(d);
    const time = localTime(s.starts_at, tz);
    const key = `${wd}-${time}`;
    const x = slots.get(key) ?? { key, weekday: wd, time, sessions: 0, taken: 0, capacity: 0 };
    x.sessions++;
    x.taken += taken(s);
    x.capacity += s.capacity;
    slots.set(key, x);
  }
  const types = new Map<string, { name: string; sessions: number; attended: number }>();
  for (const s of held) {
    const x = types.get(s.type_name) ?? { name: s.type_name, sessions: 0, attended: 0 };
    x.sessions++;
    x.attended += s.attended || 0;
    types.set(s.type_name, x);
  }

  const clients = await first<{ trained: number; newClients: number }>(
    db,
    `SELECT
       (SELECT COUNT(DISTINCT b.client_id) FROM bookings b JOIN sessions s ON s.id = b.session_id
         WHERE b.status = 'attended' AND s.starts_at >= ? AND s.starts_at < ?) AS trained,
       (SELECT COUNT(*) FROM clients WHERE created_at >= ? AND created_at < ?) AS newClients`,
    b.start,
    b.end,
    b.start,
    b.end,
  );
  const trials = await first<{ trials: number; converted: number }>(
    db,
    `SELECT COUNT(*) AS trials,
       SUM(EXISTS (SELECT 1 FROM client_products cp WHERE cp.client_id = b.client_id AND cp.created_at >= b.created_at)) AS converted
     FROM bookings b JOIN sessions s ON s.id = b.session_id
     WHERE b.is_trial = 1 AND b.status IN ('attended','no_show','booked') AND s.starts_at >= ? AND s.starts_at < ?`,
    b.start,
    end,
  );

  const attended = sum("attended");
  const noShow = sum("no_show");
  const collected = money?.collected ?? 0;
  const refundCents = refunds?.cents ?? 0;
  return {
    month,
    money: {
      collected,
      refunds: refundCents,
      net: collected - refundCents,
      discounts: money?.discounts ?? 0,
      packsSold: money?.packs ?? 0,
      due: due?.cents ?? 0,
      dueCount: due?.n ?? 0,
    },
    byProduct,
    classes: {
      held: held.length,
      cancelled: sessions.length - held.length,
      attended,
      noShow,
      lateCancel: sum("late"),
      cancelledByClient: sum("cxl"),
      attendanceRate: rate(attended, attended + noShow),
      fillRate: rate(group.reduce((a, s) => a + taken(s), 0), group.reduce((a, s) => a + s.capacity, 0)),
    },
    bySlot: [...slots.values()].sort((a, c) => a.weekday - c.weekday || a.time.localeCompare(c.time)),
    byType: [...types.values()].sort((a, c) => c.attended - a.attended),
    clients: {
      trained: clients?.trained ?? 0,
      newClients: clients?.newClients ?? 0,
      trials: trials?.trials ?? 0,
      trialsConverted: trials?.converted ?? 0,
    },
  };
}

