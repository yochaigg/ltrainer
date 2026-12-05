import {
  applyDelta,
  cancellationStatus,
  decideBooking,
  isTrialEligible,
  packStatusAfter,
  planStatusChange,
  type BookingStatus,
  type CreditSettings,
} from "../credits";
import { packsForCredits } from "./clientProducts";
import { ensureDeclaration } from "./health";
import { all, first, run, stmt, tx, uid, type Db } from "./index";
import { getSession } from "./sessions";
import type { Booking, ClientProduct } from "./types";

export interface BookingRow extends Booking {
  full_name: string;
  phone: string | null;
  product_name: string | null;
  sessions_left: number | null;
  health_status: "pending" | "signed" | null;
}

export async function listSessionBookings(db: Db, sessionId: string) {
  return all<BookingRow>(
    db,
    `SELECT b.*, c.full_name, c.phone, p.name AS product_name, cp.sessions_left,
       (SELECT CASE WHEN SUM(h.status = 'signed') > 0 THEN 'signed' WHEN COUNT(*) > 0 THEN 'pending' END
          FROM health_declarations h WHERE h.client_id = b.client_id) AS health_status
     FROM bookings b JOIN clients c ON c.id = b.client_id
     LEFT JOIN client_products cp ON cp.id = b.client_product_id
     LEFT JOIN products p ON p.id = cp.product_id
     WHERE b.session_id = ?
     ORDER BY CASE b.status WHEN 'cancelled' THEN 2 WHEN 'late_cancel' THEN 1 ELSE 0 END, b.created_at`,
    sessionId,
  );
}

export async function listWaitlist(db: Db, sessionId: string) {
  return all<{ id: string; client_id: string; full_name: string; promoted: number; created_at: string }>(
    db,
    `SELECT w.id, w.client_id, c.full_name, w.promoted, w.created_at FROM waitlist w
     JOIN clients c ON c.id = w.client_id WHERE w.session_id = ? ORDER BY w.created_at`,
    sessionId,
  );
}

export interface ClientBookingRow extends Booking {
  starts_at: string;
  ends_at: string;
  session_status: string;
  type_name: string;
  kind: string;
  location: string | null;
}

export async function clientBookings(db: Db, clientId: string) {
  return all<ClientBookingRow>(
    db,
    `SELECT b.*, s.starts_at, s.ends_at, s.status AS session_status, s.location, t.name AS type_name, t.kind
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN session_types t ON t.id = s.session_type_id
     WHERE b.client_id = ? ORDER BY s.starts_at DESC LIMIT 200`,
    clientId,
  );
}

export async function getBooking(db: Db, id: string) {
  return first<Booking>(db, "SELECT * FROM bookings WHERE id = ?", id);
}

async function consumedNet(db: Db, bookingId: string): Promise<number> {
  const r = await first<{ net: number | null }>(
    db,
    "SELECT SUM(delta) AS net FROM credit_events WHERE booking_id = ?",
    bookingId,
  );
  return r?.net ?? 0;
}

export async function trialEligible(db: Db, clientId: string, trialEnabled: boolean) {
  const r = await first<{ had_trial: number; packs: number; attended: number }>(
    db,
    `SELECT
       (SELECT COUNT(*) FROM bookings WHERE client_id = ? AND is_trial = 1 AND status != 'cancelled') AS had_trial,
       (SELECT COUNT(*) FROM client_products WHERE client_id = ?) AS packs,
       (SELECT COUNT(*) FROM bookings WHERE client_id = ? AND status = 'attended') AS attended`,
    clientId,
    clientId,
    clientId,
  );
  return isTrialEligible({
    trialEnabled,
    hadTrial: (r?.had_trial ?? 0) > 0,
    everHadPack: (r?.packs ?? 0) > 0,
    attendedCount: r?.attended ?? 0,
  });
}

export type BookResult =
  | { ok: true; bookingId: string; trial: boolean; declarationToken: string | null }
  | { ok: false; reason: "no_credit" | "session_full" | "session_not_open" | "already_booked" | "not_found" };

/** Book a client into a session (rule c: needs a paid credit, or a free first trial). */
export async function bookClient(
  db: Db,
  a: { sessionId: string; clientId: string; settings: CreditSettings; trialEnabled: boolean },
): Promise<BookResult> {
  const session = await getSession(db, a.sessionId);
  if (!session) return { ok: false, reason: "not_found" };
  const existing = await first<Booking>(
    db,
    "SELECT * FROM bookings WHERE session_id = ? AND client_id = ?",
    a.sessionId,
    a.clientId,
  );
  const packs = await packsForCredits(db, a.clientId, existing?.id);
  const decision = decideBooking({
    kind: session.kind,
    sessionStart: session.starts_at,
    sessionStatus: session.status,
    capacity: session.capacity,
    activeBookings: session.booked,
    alreadyBooked: !!existing && existing.status !== "cancelled",
    packs,
    trialEligible: await trialEligible(db, a.clientId, a.trialEnabled),
  });
  if (!decision.ok) return decision;

  const now = new Date().toISOString();
  const id = existing?.id ?? uid();
  const statements = [
    existing
      ? stmt(
          db,
          `UPDATE bookings SET status = 'booked', client_product_id = ?, unpaid = 0, is_trial = ?, updated_at = ? WHERE id = ?`,
          decision.packId,
          decision.trial ? 1 : 0,
          now,
          id,
        )
      : stmt(
          db,
          `INSERT INTO bookings (id, session_id, client_id, status, client_product_id, unpaid, is_trial)
           VALUES (?, ?, ?, 'booked', ?, 0, ?)`,
          id,
          a.sessionId,
          a.clientId,
          decision.packId,
          decision.trial ? 1 : 0,
        ),
    stmt(db, "DELETE FROM waitlist WHERE session_id = ? AND client_id = ? AND promoted = 0", a.sessionId, a.clientId),
  ];
  await tx(db, statements);
  let declarationToken: string | null = null;
  if (decision.trial) declarationToken = await ensureDeclaration(db, a.clientId);
  return { ok: true, bookingId: id, trial: decision.trial, declarationToken };
}

/**
 * Change a booking's status and move credits accordingly (rules a, c, d, e).
 * Everything is written in one transaction together with credit_events.
 */
export async function setBookingStatus(
  db: Db,
  bookingId: string,
  to: BookingStatus,
  settings: CreditSettings,
  now = new Date().toISOString(),
) {
  const booking = await getBooking(db, bookingId);
  if (!booking) throw new Error("Booking not found");
  if (booking.status === to) return;
  const session = await getSession(db, booking.session_id);
  if (!session) throw new Error("Session not found");

  const plan = planStatusChange({
    from: booking.status,
    to,
    isTrial: !!booking.is_trial,
    kind: session.kind,
    sessionStart: session.starts_at,
    consumedNet: await consumedNet(db, bookingId),
    assignedPackId: booking.client_product_id,
    packs: await packsForCredits(db, booking.client_id, bookingId),
    settings,
  });

  const statements = [
    stmt(
      db,
      "UPDATE bookings SET status = ?, client_product_id = ?, unpaid = ?, updated_at = ? WHERE id = ?",
      to,
      plan.packId,
      plan.unpaid ? 1 : 0,
      now,
      bookingId,
    ),
  ];
  const move = async (packId: string, delta: number, reason: string) => {
    const cp = await first<ClientProduct>(db, "SELECT * FROM client_products WHERE id = ?", packId);
    if (!cp) return;
    const left = applyDelta(cp.sessions_left, delta);
    statements.push(
      stmt(
        db,
        "UPDATE client_products SET sessions_left = ?, status = ? WHERE id = ?",
        left,
        packStatusAfter(cp.status, left, cp.expires_at, now),
        packId,
      ),
      stmt(
        db,
        "INSERT INTO credit_events (id, client_product_id, booking_id, delta, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        uid(),
        packId,
        bookingId,
        delta,
        reason,
        now,
      ),
    );
  };
  if (plan.consumeFrom) await move(plan.consumeFrom, -1, plan.reason ?? to);
  if (plan.refundTo) await move(plan.refundTo, +1, "refund");
  await tx(db, statements);
}

/**
 * Cancel a booking. Inside the late-cancel window it becomes late_cancel and
 * uses a credit, unless `waive` (or the trainer cancelled the session).
 * The spot is freed and the waitlist is promoted.
 */
export async function cancelBooking(
  db: Db,
  bookingId: string,
  settings: CreditSettings,
  opts: { waive?: boolean; trialEnabled: boolean; now?: string },
): Promise<{ status: "cancelled" | "late_cancel"; promoted: string | null }> {
  const now = opts.now ?? new Date().toISOString();
  const booking = await getBooking(db, bookingId);
  if (!booking) throw new Error("Booking not found");
  const session = await getSession(db, booking.session_id);
  if (!session) throw new Error("Session not found");
  const status = opts.waive || booking.is_trial ? "cancelled" : cancellationStatus(session.starts_at, now, settings);
  await setBookingStatus(db, bookingId, status, settings, now);
  const promoted = await promoteWaitlist(db, booking.session_id, settings, opts.trialEnabled);
  return { status, promoted };
}

// ---------------------------------------------------------------- waitlist

export async function addToWaitlist(db: Db, sessionId: string, clientId: string) {
  await run(
    db,
    "INSERT INTO waitlist (id, session_id, client_id) VALUES (?, ?, ?) ON CONFLICT(session_id, client_id) DO UPDATE SET promoted = 0",
    uid(),
    sessionId,
    clientId,
  );
}

export async function removeFromWaitlist(db: Db, id: string) {
  await run(db, "DELETE FROM waitlist WHERE id = ?", id);
}

/**
 * When a spot frees up, book the first waitlisted client who has a usable
 * credit (or a free trial) and mark the entry promoted. Notifications come in phase 4.
 */
export async function promoteWaitlist(
  db: Db,
  sessionId: string,
  settings: CreditSettings,
  trialEnabled: boolean,
): Promise<string | null> {
  const session = await getSession(db, sessionId);
  if (!session || session.status !== "scheduled" || session.booked >= session.capacity) return null;
  if (session.starts_at <= new Date().toISOString()) return null;
  const queue = await all<{ id: string; client_id: string }>(
    db,
    "SELECT id, client_id FROM waitlist WHERE session_id = ? AND promoted = 0 ORDER BY created_at",
    sessionId,
  );
  for (const w of queue) {
    const r = await bookClient(db, { sessionId, clientId: w.client_id, settings, trialEnabled });
    if (r.ok) {
      await run(
        db,
        "INSERT INTO waitlist (id, session_id, client_id, promoted) VALUES (?, ?, ?, 1) ON CONFLICT(session_id, client_id) DO UPDATE SET promoted = 1",
        uid(),
        sessionId,
        w.client_id,
      );
      return w.client_id;
    }
  }
  return null;
}

// ----------------------------------------------------------------- session

/** Cancel a session; optionally cancel all its bookings with no charge (credits refunded). */
export async function cancelSession(
  db: Db,
  sessionId: string,
  cancelBookings: boolean,
  settings: CreditSettings,
) {
  const cancelledAt = new Date();
  await run(db, "UPDATE sessions SET status = 'cancelled', cancelled_at = ? WHERE id = ?", cancelledAt.toISOString(), sessionId);
  if (!cancelBookings) return;
  const rows = await all<{ id: string; status: string }>(
    db,
    "SELECT id, status FROM bookings WHERE session_id = ? AND status != 'cancelled'",
    sessionId,
  );
  // Everyone gets their credit back (the class didn't happen), late cancels included.
  for (const b of rows) await setBookingStatus(db, b.id, "cancelled", settings);
  // People who had already cancelled (late) weren't coming: date their change just before
  // the class was cancelled so the "class cancelled" message doesn't go to them.
  const earlier = rows.filter((b) => b.status === "late_cancel").map((b) => b.id);
  for (const id of earlier) {
    await run(db, "UPDATE bookings SET updated_at = ? WHERE id = ?", new Date(cancelledAt.getTime() - 1).toISOString(), id);
  }
  await run(db, "DELETE FROM waitlist WHERE session_id = ? AND promoted = 0", sessionId);
}

export async function reopenSession(db: Db, sessionId: string) {
  await run(db, "UPDATE sessions SET status = 'scheduled', cancelled_at = NULL WHERE id = ?", sessionId);
}

// --------------------------------------------------------------- follow-up

export async function completeFollowup(db: Db, bookingId: string, notes: string | null) {
  await run(
    db,
    "UPDATE bookings SET followup_done_at = ?, followup_notes = ? WHERE id = ?",
    new Date().toISOString(),
    notes,
    bookingId,
  );
}
