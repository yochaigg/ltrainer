/** Pure helpers for selling products: pack dates and promotions. */
import { addDays, localToUtc, TZ } from "./time";

/**
 * A pack bought with start date D and valid_days N is valid for the whole
 * local days D … D+N-1 (Montevideo). Stored as [starts_at, expires_at) in UTC.
 */
export function packWindow(startDate: string, validDays: number, tz = TZ) {
  return {
    starts_at: localToUtc(startDate, "00:00", tz),
    expires_at: localToUtc(addDays(startDate, validDays), "00:00", tz),
  };
}

/** Last valid local day for display, from an expires_at instant. */
export function lastValidDay(expiresLocalDate: string): string {
  return addDays(expiresLocalDate, -1);
}

export interface Promotion {
  id: string;
  kind: "percent" | "fixed";
  value: number;
  product_id: string | null;
  valid_from: string | null;
  valid_until: string | null;
  max_uses: number | null;
  uses: number;
  active: number | boolean;
}

export type PromoCheck = { ok: true } | { ok: false; reason: string };

export function promotionApplies(p: Promotion, productId: string, onDate: string): PromoCheck {
  if (!p.active) return { ok: false, reason: "Promotion is not active" };
  if (p.product_id && p.product_id !== productId)
    return { ok: false, reason: "Promotion is for another product" };
  if (p.valid_from && onDate < p.valid_from) return { ok: false, reason: "Promotion hasn't started" };
  if (p.valid_until && onDate > p.valid_until) return { ok: false, reason: "Promotion has ended" };
  if (p.max_uses !== null && p.uses >= p.max_uses)
    return { ok: false, reason: "Promotion has no uses left" };
  return { ok: true };
}

/** Price after a promotion, in cents. Never negative. */
export function discountedPrice(priceCents: number, p: Pick<Promotion, "kind" | "value"> | null): number {
  if (!p) return priceCents;
  if (p.kind === "percent") {
    const pct = Math.min(100, Math.max(0, p.value));
    return Math.max(0, Math.round((priceCents * (100 - pct)) / 100));
  }
  return Math.max(0, priceCents - p.value);
}
