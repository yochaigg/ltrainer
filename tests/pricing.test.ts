import { describe, expect, it } from "vitest";
import { discountedPrice, packWindow, promotionApplies, type Promotion } from "~/lib/pricing";

describe("packWindow", () => {
  it("30 days from 1 Dec is valid through 30 Dec local", () => {
    expect(packWindow("2026-12-01", 30)).toEqual({
      starts_at: "2026-12-01T03:00:00.000Z",
      expires_at: "2026-12-31T03:00:00.000Z",
    });
  });
  it("drop-in 1 day", () => {
    expect(packWindow("2026-12-31", 1).expires_at).toBe("2027-01-01T03:00:00.000Z");
  });
});

describe("promotions", () => {
  const promo = (o: Partial<Promotion> = {}): Promotion => ({
    id: "x", kind: "percent", value: 20, product_id: null, valid_from: "2026-12-01", valid_until: "2026-12-31",
    max_uses: 10, uses: 0, active: 1, ...o,
  });
  it("percent and fixed", () => {
    expect(discountedPrice(250000, promo())).toBe(200000);
    expect(discountedPrice(250000, promo({ kind: "fixed", value: 50000 }))).toBe(200000);
    expect(discountedPrice(10000, promo({ kind: "fixed", value: 50000 }))).toBe(0);
    expect(discountedPrice(250000, null)).toBe(250000);
  });
  it("applies only within window/uses/product", () => {
    expect(promotionApplies(promo(), "p", "2026-12-15").ok).toBe(true);
    expect(promotionApplies(promo(), "p", "2026-12-31").ok).toBe(true);
    expect(promotionApplies(promo(), "p", "2027-01-01").ok).toBe(false);
    expect(promotionApplies(promo(), "p", "2026-11-30").ok).toBe(false);
    expect(promotionApplies(promo({ uses: 10 }), "p", "2026-12-15").ok).toBe(false);
    expect(promotionApplies(promo({ product_id: "q" }), "p", "2026-12-15").ok).toBe(false);
    expect(promotionApplies(promo({ active: 0 }), "p", "2026-12-15").ok).toBe(false);
  });
});
