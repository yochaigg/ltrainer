/**
 * ALL credit rules live here. Pure functions: no database, no clock
 * (the caller passes `now`). The DB layer (app/lib/db/bookings.ts) asks
 * these functions what to do and then writes the result atomically,
 * always together with a credit_events row.
 *
 * Rules
 *  a. A credit is consumed when a booking becomes attended, no_show
 *     (if no_show_uses_credit = 1) or late_cancel (cancelled within
 *     late_cancel_hours of the start).
 *  b. Which credit: active client_product matching the session kind
 *     (applies_to), sessions_left > 0 (or unlimited), started and not
 *     expired at the session time; the one expiring soonest wins.
 *  c. Booking REQUIRES a usable paid credit (credits already reserved
 *     by other upcoming bookings don't count), except a client's free
 *     trial class. If at consumption time the reserved credit is gone,
 *     the booking is flagged unpaid and shown on Today.
 *  d. Reverting a consuming status refunds the credit (credit_events +1).
 *  e. A pack is expired when expires_at passes or sessions_left hits 0.
 */

export type SessionKind = "one_on_one" | "group";
export type AppliesTo = "any" | SessionKind;
export type BookingStatus = "booked" | "attended" | "no_show" | "cancelled" | "late_cancel";
export type PackStatus = "active" | "expired" | "paused" | "cancelled";

export interface CreditSettings {
  lateCancelHours: number;
  noShowUsesCredit: boolean;
}

export interface Pack {
  id: string;
  applies_to: AppliesTo;
  sessions_left: number | null; // null = unlimited
  starts_at: string; // UTC ISO
  expires_at: string; // UTC ISO
  status: PackStatus;
  /** Upcoming 'booked' bookings already holding this pack (excluding the one being decided). */
  reserved?: number;
}

export function packMatchesKind(applies: AppliesTo, kind: SessionKind): boolean {
  return applies === "any" || applies === kind;
}

/** Is this pack usable for a session starting at `sessionStart`? */
export function packIsUsable(
  pack: Pack,
  kind: SessionKind,
  sessionStart: string,
  opts: { countReserved: boolean },
): boolean {
  if (pack.status !== "active") return false;
  if (!packMatchesKind(pack.applies_to, kind)) return false;
  // The pack must cover the session instant: started on/before, expires after.
  if (pack.starts_at > sessionStart) return false;
  if (pack.expires_at <= sessionStart) return false;
  if (pack.sessions_left === null) return true;
  const reserved = opts.countReserved ? (pack.reserved ?? 0) : 0;
  return pack.sessions_left - reserved > 0;
}

/** Rule b: pick the usable pack that expires soonest (ties: fewest sessions left, then id). */
export function selectPack(
  packs: Pack[],
  kind: SessionKind,
  sessionStart: string,
  opts: { countReserved: boolean } = { countReserved: true },
): Pack | null {
  const usable = packs.filter((p) => packIsUsable(p, kind, sessionStart, opts));
  usable.sort((a, b) => {
    if (a.expires_at !== b.expires_at) return a.expires_at < b.expires_at ? -1 : 1;
    const al = a.sessions_left ?? Number.POSITIVE_INFINITY;
    const bl = b.sessions_left ?? Number.POSITIVE_INFINITY;
    if (al !== bl) return al - bl;
    return a.id < b.id ? -1 : 1;
  });
  return usable[0] ?? null;
}

/** Rule a: does this status use a credit? */
export function statusConsumes(status: BookingStatus, s: CreditSettings): boolean {
  if (status === "attended" || status === "late_cancel") return true;
  if (status === "no_show") return s.noShowUsesCredit;
  return false;
}

/** Cancelling at `now`: is it a late cancel? (within lateCancelHours before start, or after start) */
export function isLateCancel(sessionStart: string, now: string, lateCancelHours: number): boolean {
  const msBefore = Date.parse(sessionStart) - Date.parse(now);
  return msBefore < lateCancelHours * 3600_000;
}

export function cancellationStatus(
  sessionStart: string,
  now: string,
  s: CreditSettings,
): "cancelled" | "late_cancel" {
  return isLateCancel(sessionStart, now, s.lateCancelHours) ? "late_cancel" : "cancelled";
}

// ---------------------------------------------------------------- booking

export type BookDecision =
  | { ok: true; trial: true; packId: null }
  | { ok: true; trial: false; packId: string }
  | { ok: false; reason: "no_credit" | "session_full" | "session_not_open" | "already_booked" };

export interface BookInput {
  kind: SessionKind;
  sessionStart: string;
  sessionStatus: "scheduled" | "cancelled" | "completed";
  capacity: number;
  activeBookings: number; // bookings in status 'booked' / 'attended' etc. that take a spot
  alreadyBooked: boolean;
  packs: Pack[];
  trialEligible: boolean;
}

/** Decide whether a client can be booked into a session (rule c). */
export function decideBooking(i: BookInput): BookDecision {
  if (i.sessionStatus !== "scheduled") return { ok: false, reason: "session_not_open" };
  if (i.alreadyBooked) return { ok: false, reason: "already_booked" };
  if (i.activeBookings >= i.capacity) return { ok: false, reason: "session_full" };
  const pack = selectPack(i.packs, i.kind, i.sessionStart, { countReserved: true });
  if (pack) return { ok: true, trial: false, packId: pack.id };
  if (i.trialEligible) return { ok: true, trial: true, packId: null };
  return { ok: false, reason: "no_credit" };
}

/**
 * Trial: a first-timer gets ONE free class. Eligible when trials are on and the
 * client has never had a trial booking, never had a pack, and never attended.
 */
export function isTrialEligible(h: {
  trialEnabled: boolean;
  hadTrial: boolean;
  everHadPack: boolean;
  attendedCount: number;
}): boolean {
  return h.trialEnabled && !h.hadTrial && !h.everHadPack && h.attendedCount === 0;
}

/** Spots taken in a session: everything except cancelled bookings (late cancels free the spot too). */
export function takesSpot(status: BookingStatus): boolean {
  return status === "booked" || status === "attended" || status === "no_show";
}

// ---------------------------------------------------------- status change

export interface StatusChangeInput {
  from: BookingStatus;
  to: BookingStatus;
  isTrial: boolean;
  kind: SessionKind;
  sessionStart: string;
  /** Net credit_events delta already recorded for this booking (e.g. -1 if consumed). */
  consumedNet: number;
  /** Pack the booking currently holds (reservation or consumption). */
  assignedPackId: string | null;
  /** All the client's packs; `reserved` should exclude this booking. */
  packs: Pack[];
  settings: CreditSettings;
}

export interface StatusChangePlan {
  /** Pack to take one credit from (credit_events -1). */
  consumeFrom: string | null;
  /** Pack to give one credit back to (credit_events +1). */
  refundTo: string | null;
  /** Value for bookings.client_product_id after the change. */
  packId: string | null;
  unpaid: boolean;
  /** Reason string for the credit_events row. */
  reason: string | null;
}

/**
 * Rules a, c, d: what happens to credits when a booking changes status.
 * Idempotent with respect to `consumedNet`: it never consumes twice and never
 * refunds something that wasn't consumed.
 */
export function planStatusChange(i: StatusChangeInput): StatusChangePlan {
  const wantsConsume = !i.isTrial && statusConsumes(i.to, i.settings);
  const hasConsumed = i.consumedNet < 0;

  if (wantsConsume && !hasConsumed) {
    // Prefer the reserved pack if it still has a credit (ignore reservations: it IS ours).
    const assigned = i.packs.find((p) => p.id === i.assignedPackId);
    let pack: Pack | null = null;
    if (assigned && packIsUsable(assigned, i.kind, i.sessionStart, { countReserved: false })) {
      pack = assigned;
    } else {
      pack = selectPack(i.packs, i.kind, i.sessionStart, { countReserved: true });
    }
    if (!pack) {
      return { consumeFrom: null, refundTo: null, packId: i.assignedPackId, unpaid: true, reason: null };
    }
    return { consumeFrom: pack.id, refundTo: null, packId: pack.id, unpaid: false, reason: i.to };
  }

  if (!wantsConsume && hasConsumed) {
    // Rule d: give the credit back to the pack it came from.
    const refundTo = i.assignedPackId;
    const stillHolds = i.to === "booked";
    return {
      consumeFrom: null,
      refundTo,
      packId: stillHolds ? i.assignedPackId : null,
      unpaid: false,
      reason: "refund",
    };
  }

  if (wantsConsume && hasConsumed) {
    // e.g. attended -> no_show: still consumed, nothing moves.
    return { consumeFrom: null, refundTo: null, packId: i.assignedPackId, unpaid: false, reason: null };
  }

  // Neither consumes. Going to a non-spot status releases the reservation;
  // back to 'booked' keeps/assigns a reservation.
  if (i.to === "cancelled") {
    return { consumeFrom: null, refundTo: null, packId: null, unpaid: false, reason: null };
  }
  if (i.to === "booked" && !i.isTrial) {
    const assigned = i.packs.find((p) => p.id === i.assignedPackId);
    const keep =
      assigned && packIsUsable(assigned, i.kind, i.sessionStart, { countReserved: true })
        ? assigned
        : selectPack(i.packs, i.kind, i.sessionStart, { countReserved: true });
    return { consumeFrom: null, refundTo: null, packId: keep?.id ?? null, unpaid: !keep, reason: null };
  }
  return { consumeFrom: null, refundTo: null, packId: i.assignedPackId, unpaid: false, reason: null };
}

// ------------------------------------------------------------- pack state

/** Rule e: status a pack should have after a change. Never touches paused/cancelled. */
export function packStatusAfter(
  current: PackStatus,
  sessionsLeft: number | null,
  expiresAt: string,
  now: string,
): PackStatus {
  if (current === "paused" || current === "cancelled") return current;
  if (expiresAt <= now) return "expired";
  if (sessionsLeft !== null && sessionsLeft <= 0) return "expired";
  return "active";
}

/** Apply a delta to sessions_left (unlimited stays unlimited, never below 0). */
export function applyDelta(sessionsLeft: number | null, delta: number): number | null {
  if (sessionsLeft === null) return null;
  return Math.max(0, sessionsLeft + delta);
}

// --------------------------------------------------------- refunds (money)

/**
 * Refund suggestion when cancelling a pack: proportional to unused sessions.
 * Unlimited packs: proportional to unused days.
 */
export function suggestedRefundCents(p: {
  paidCents: number;
  sessionsTotal: number | null;
  sessionsLeft: number | null;
  startsAt: string;
  expiresAt: string;
  now: string;
}): number {
  if (p.paidCents <= 0) return 0;
  if (p.sessionsTotal !== null && p.sessionsLeft !== null) {
    if (p.sessionsTotal <= 0) return 0;
    return Math.round((p.paidCents * Math.max(0, p.sessionsLeft)) / p.sessionsTotal);
  }
  const total = Date.parse(p.expiresAt) - Date.parse(p.startsAt);
  const left = Date.parse(p.expiresAt) - Math.max(Date.parse(p.now), Date.parse(p.startsAt));
  if (total <= 0 || left <= 0) return 0;
  return Math.round((p.paidCents * Math.min(left, total)) / total);
}
