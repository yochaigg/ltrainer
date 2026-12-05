import { applyDelta, packStatusAfter, type Pack } from "../credits";
import { discountedPrice, packWindow, promotionApplies } from "../pricing";
import { autoRenewDue, renewalStartDate } from "../reminders";
import { localDate, TZ } from "../time";
import { all, first, run, stmt, tx, uid, nowIso, type Db } from "./index";
import { getProduct, getPromotion } from "./products";
import type { ClientProduct } from "./types";

export interface ClientProductRow extends ClientProduct {
  product_name: string;
  product_type: string;
  applies_to: "any" | "one_on_one" | "group";
  promotion_name: string | null;
  reserved: number;
}

const RESERVED_SQL = `(SELECT COUNT(*) FROM bookings b JOIN sessions s ON s.id = b.session_id
   WHERE b.client_product_id = cp.id AND b.status = 'booked' AND s.status = 'scheduled')`;

export async function listClientProducts(db: Db, clientId: string) {
  return all<ClientProductRow>(
    db,
    `SELECT cp.*, p.name AS product_name, p.type AS product_type, p.applies_to,
       pr.name AS promotion_name, ${RESERVED_SQL} AS reserved
     FROM client_products cp
     JOIN products p ON p.id = cp.product_id
     LEFT JOIN promotions pr ON pr.id = cp.promotion_id
     WHERE cp.client_id = ?
     ORDER BY CASE cp.status WHEN 'active' THEN 0 WHEN 'paused' THEN 1 ELSE 2 END, cp.expires_at DESC`,
    clientId,
  );
}

export async function getClientProduct(db: Db, id: string) {
  return first<ClientProductRow>(
    db,
    `SELECT cp.*, p.name AS product_name, p.type AS product_type, p.applies_to,
       pr.name AS promotion_name, ${RESERVED_SQL} AS reserved
     FROM client_products cp JOIN products p ON p.id = cp.product_id
     LEFT JOIN promotions pr ON pr.id = cp.promotion_id
     WHERE cp.id = ?`,
    id,
  );
}

/** The client's packs in the shape credits.ts expects. `excludeBookingId`'s reservation is not counted. */
export async function packsForCredits(db: Db, clientId: string, excludeBookingId?: string): Promise<Pack[]> {
  const rows = await all<Pack & { reserved: number }>(
    db,
    `SELECT cp.id, p.applies_to, cp.sessions_left, cp.starts_at, cp.expires_at, cp.status,
       (SELECT COUNT(*) FROM bookings b JOIN sessions s ON s.id = b.session_id
         WHERE b.client_product_id = cp.id AND b.status = 'booked' AND s.status = 'scheduled'
           AND b.id != ?) AS reserved
     FROM client_products cp JOIN products p ON p.id = cp.product_id
     WHERE cp.client_id = ?`,
    excludeBookingId ?? "",
    clientId,
  );
  return rows;
}

export interface AssignInput {
  client_id: string;
  product_id: string;
  starts_at: string;
  expires_at: string;
  sessions_total: number | null;
  promotion_id: string | null;
  price_cents?: number | null; // override charged price (after promo); default computed
  notes: string | null;
  today: string; // local date, for promotion validity
  paid?: boolean; // default true; false = "payment due" (shown on Today)
  auto_renew?: boolean;
}

/**
 * Give a client a pack/membership. This is the single entry point that
 * phase 3 payments will call after a successful payment.
 */
export async function assignProduct(db: Db, a: AssignInput): Promise<string> {
  const product = await getProduct(db, a.product_id);
  if (!product) throw new Error("Product not found");
  let promo = null;
  if (a.promotion_id) {
    promo = await getPromotion(db, a.promotion_id);
    if (!promo) throw new Error("Promotion not found");
    const ok = promotionApplies(promo, product.id, a.today);
    if (!ok.ok) throw new Error(ok.reason);
  }
  const paid = a.price_cents ?? discountedPrice(product.price_cents, promo);
  const id = uid();
  const statements = [
    stmt(
      db,
      `INSERT INTO client_products (id, client_id, product_id, sessions_total, sessions_left, starts_at, expires_at,
         status, notes, price_cents, paid_cents, promotion_id, payment_status, paid_at, auto_renew)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      a.client_id,
      product.id,
      a.sessions_total,
      a.sessions_total,
      a.starts_at,
      a.expires_at,
      packStatusAfter("active", a.sessions_total, a.expires_at, nowIso()),
      a.notes,
      product.price_cents,
      paid,
      promo?.id ?? null,
      a.paid === false ? "due" : "paid",
      a.paid === false ? null : nowIso(),
      a.auto_renew ? 1 : 0,
    ),
  ];
  if (a.sessions_total !== null) {
    statements.push(
      stmt(
        db,
        "INSERT INTO credit_events (id, client_product_id, delta, reason) VALUES (?, ?, ?, ?)",
        uid(),
        id,
        a.sessions_total,
        `manual: new ${product.name}`,
      ),
    );
  }
  if (promo) statements.push(stmt(db, "UPDATE promotions SET uses = uses + 1 WHERE id = ?", promo.id));
  await tx(db, statements);
  return id;
}

/** Edit dates / totals of a pack. Changing sessions_left writes a credit event. */
export async function editClientProduct(
  db: Db,
  id: string,
  e: { starts_at: string; expires_at: string; sessions_left: number | null; notes: string | null },
) {
  const cp = await getClientProduct(db, id);
  if (!cp) throw new Error("Pack not found");
  const statements = [];
  const left = e.sessions_left;
  let total = cp.sessions_total;
  if (cp.sessions_left !== null && left !== null && left !== cp.sessions_left) {
    const delta = left - cp.sessions_left;
    total = (cp.sessions_total ?? 0) + delta;
    statements.push(
      stmt(
        db,
        "INSERT INTO credit_events (id, client_product_id, delta, reason) VALUES (?, ?, ?, ?)",
        uid(),
        id,
        delta,
        "manual: pack edited",
      ),
    );
  }
  const status = packStatusAfter(cp.status, cp.sessions_left === null ? null : left, e.expires_at, nowIso());
  statements.unshift(
    stmt(
      db,
      `UPDATE client_products SET starts_at = ?, expires_at = ?, sessions_left = ?, sessions_total = ?, notes = ?, status = ?
       WHERE id = ?`,
      e.starts_at,
      e.expires_at,
      cp.sessions_left === null ? null : left,
      total,
      e.notes,
      status,
      id,
    ),
  );
  await tx(db, statements);
}

/** Manual +/- credit adjustment with a reason (audit trail in credit_events). */
export async function adjustCredits(db: Db, id: string, delta: number, reason: string) {
  const cp = await getClientProduct(db, id);
  if (!cp) throw new Error("Pack not found");
  if (cp.sessions_left === null) throw new Error("Unlimited packs have no session count to adjust");
  if (delta === 0) throw new Error("Adjustment can't be zero");
  const left = applyDelta(cp.sessions_left, delta);
  const realDelta = (left ?? 0) - cp.sessions_left;
  if (realDelta === 0) throw new Error("Pack already has 0 sessions");
  const status = packStatusAfter(cp.status, left, cp.expires_at, nowIso());
  await tx(db, [
    stmt(
      db,
      "UPDATE client_products SET sessions_left = ?, sessions_total = COALESCE(sessions_total, 0) + ?, status = ? WHERE id = ?",
      left,
      realDelta,
      status,
      id,
    ),
    stmt(
      db,
      "INSERT INTO credit_events (id, client_product_id, delta, reason) VALUES (?, ?, ?, ?)",
      uid(),
      id,
      realDelta,
      `manual: ${reason}`,
    ),
  ]);
}

/**
 * Cancel a pack (optionally refunding money). Remaining credits are removed
 * with a credit event; upcoming bookings holding this pack lose their reservation
 * (they will need another pack; they are flagged unpaid).
 */
export async function cancelPack(db: Db, id: string, refundCents: number, reason: string) {
  const cp = await getClientProduct(db, id);
  if (!cp) throw new Error("Pack not found");
  if (cp.status === "cancelled") throw new Error("Pack is already cancelled");
  const paid = cp.paid_cents ?? cp.price_cents ?? 0;
  if (refundCents < 0 || refundCents > paid - cp.refunded_cents)
    throw new Error("Refund can't be more than what was paid");
  const statements = [
    stmt(
      db,
      `UPDATE client_products SET status = 'cancelled', refunded_cents = refunded_cents + ?, refund_reason = ?,
         refunded_at = CASE WHEN ? > 0 THEN ? ELSE refunded_at END, auto_renew = 0,
         sessions_left = CASE WHEN sessions_left IS NULL THEN NULL ELSE 0 END WHERE id = ?`,
      refundCents,
      reason,
      refundCents,
      nowIso(),
      id,
    ),
    stmt(
      db,
      `UPDATE bookings SET client_product_id = NULL, unpaid = 1, updated_at = ?
       WHERE client_product_id = ? AND status = 'booked'`,
      nowIso(),
      id,
    ),
  ];
  if (cp.sessions_left && cp.sessions_left > 0) {
    statements.push(
      stmt(
        db,
        "INSERT INTO credit_events (id, client_product_id, delta, reason) VALUES (?, ?, ?, ?)",
        uid(),
        id,
        -cp.sessions_left,
        `manual: pack cancelled${refundCents ? " (refunded)" : ""} – ${reason}`,
      ),
    );
  }
  await tx(db, statements);
}

/** Mark a pack paid / payment due. */
export async function setPaymentStatus(db: Db, id: string, status: "paid" | "due") {
  await run(
    db,
    "UPDATE client_products SET payment_status = ?, paid_at = ? WHERE id = ?",
    status,
    status === "paid" ? nowIso() : null,
    id,
  );
}

export async function setAutoRenew(db: Db, id: string, on: boolean) {
  await run(db, "UPDATE client_products SET auto_renew = ? WHERE id = ?", on ? 1 : 0, id);
}

/**
 * Renew a pack: same product at today's price, starting the day after the old
 * one ends (or today if it's used up / already over). Auto-renew carries over.
 * Returns the new pack id.
 */
export async function renewPack(
  db: Db,
  id: string,
  opts: { paid: boolean; now?: Date; tz?: string; note?: string },
): Promise<string> {
  const now = opts.now ?? new Date();
  const tz = opts.tz ?? TZ;
  const cp = await getClientProduct(db, id);
  if (!cp) throw new Error("Pack not found");
  if (cp.renewed_to_id) throw new Error("This pack was already renewed");
  const product = await getProduct(db, cp.product_id);
  if (!product) throw new Error("Product not found");
  const start = renewalStartDate(cp, now, tz);
  const w = packWindow(start, product.valid_days, tz);
  const newId = await assignProduct(db, {
    client_id: cp.client_id,
    product_id: product.id,
    ...w,
    sessions_total: product.sessions_included,
    promotion_id: null,
    notes: opts.note ?? "Renewal",
    today: localDate(now, tz),
    paid: opts.paid,
    auto_renew: !!cp.auto_renew,
  });
  await run(db, "UPDATE client_products SET renewed_to_id = ?, auto_renew = 0 WHERE id = ?", newId, id);
  return newId;
}

/** Cron: renew packs with auto-renew that are used up or expired. New pack = payment due. */
export async function processAutoRenewals(db: Db, now = new Date(), tz = TZ): Promise<number> {
  const rows = await all<ClientProduct>(
    db,
    `SELECT * FROM client_products WHERE auto_renew = 1 AND renewed_to_id IS NULL AND status IN ('active','expired')`,
  );
  let n = 0;
  for (const p of rows) {
    if (!autoRenewDue(p, now)) continue;
    await renewPack(db, p.id, { paid: false, now, tz, note: "Auto-renewal" });
    n++;
  }
  return n;
}

/** Pause / resume a pack. */
export async function setPackPaused(db: Db, id: string, paused: boolean) {
  const cp = await getClientProduct(db, id);
  if (!cp) throw new Error("Pack not found");
  const status = paused ? "paused" : packStatusAfter("active", cp.sessions_left, cp.expires_at, nowIso());
  await run(db, "UPDATE client_products SET status = ? WHERE id = ?", status, id);
}

/** Daily job: mark packs expired when expires_at passed or no sessions left (rule e). */
export async function expirePacks(db: Db, now = nowIso()): Promise<number> {
  const r = await run(
    db,
    `UPDATE client_products SET status = 'expired'
     WHERE status = 'active' AND (expires_at <= ? OR (sessions_left IS NOT NULL AND sessions_left <= 0))`,
    now,
  );
  return r.meta.changes ?? 0;
}

// ------------------------------------------------------------------ ledger

export interface LedgerRow {
  id: string;
  delta: number;
  reason: string;
  created_at: string;
  client_product_id: string;
  booking_id: string | null;
  client_id: string;
  client_name: string;
  product_name: string;
}

export async function creditLedger(db: Db, opts: { clientId?: string; limit?: number } = {}) {
  return all<LedgerRow>(
    db,
    `SELECT ce.id, ce.delta, ce.reason, ce.created_at, ce.client_product_id, ce.booking_id,
       c.id AS client_id, c.full_name AS client_name, p.name AS product_name
     FROM credit_events ce
     JOIN client_products cp ON cp.id = ce.client_product_id
     JOIN clients c ON c.id = cp.client_id
     JOIN products p ON p.id = cp.product_id
     ${opts.clientId ? "WHERE c.id = ?" : ""}
     ORDER BY ce.created_at DESC LIMIT ${Math.min(500, opts.limit ?? 200)}`,
    ...(opts.clientId ? [opts.clientId] : []),
  );
}

export async function refundsList(db: Db) {
  return all<ClientProductRow & { client_name: string }>(
    db,
    `SELECT cp.*, p.name AS product_name, p.type AS product_type, p.applies_to, NULL AS promotion_name, 0 AS reserved,
       c.full_name AS client_name
     FROM client_products cp JOIN products p ON p.id = cp.product_id JOIN clients c ON c.id = cp.client_id
     WHERE cp.refunded_cents > 0 ORDER BY cp.created_at DESC LIMIT 100`,
  );
}

export async function salesSummary(db: Db, fromUtc: string, toUtc: string) {
  return first<{ count: number; gross: number; refunded: number }>(
    db,
    `SELECT COUNT(*) AS count, COALESCE(SUM(COALESCE(paid_cents, price_cents, 0)), 0) AS gross,
       COALESCE(SUM(refunded_cents), 0) AS refunded
     FROM client_products WHERE created_at >= ? AND created_at < ?`,
    fromUtc,
    toUtc,
  );
}
