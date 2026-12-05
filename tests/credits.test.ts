import { describe, expect, it } from "vitest";
import {
  applyDelta, cancellationStatus, decideBooking, isLateCancel, isTrialEligible, packStatusAfter,
  planStatusChange, selectPack, statusConsumes, suggestedRefundCents, type Pack, type StatusChangeInput,
} from "~/lib/credits";

const S = { lateCancelHours: 24, noShowUsesCredit: true };
const start = "2026-12-10T10:00:00.000Z";
const pack = (o: Partial<Pack> = {}): Pack => ({
  id: "p1", applies_to: "any", sessions_left: 5, starts_at: "2026-12-01T03:00:00.000Z",
  expires_at: "2027-01-01T03:00:00.000Z", status: "active", reserved: 0, ...o,
});

describe("selectPack (rule b)", () => {
  it("matches kind via applies_to", () => {
    expect(selectPack([pack({ applies_to: "group" })], "one_on_one", start)).toBeNull();
    expect(selectPack([pack({ applies_to: "one_on_one" })], "one_on_one", start)?.id).toBe("p1");
    expect(selectPack([pack({ applies_to: "any" })], "group", start)?.id).toBe("p1");
  });
  it("picks the one expiring soonest", () => {
    const a = pack({ id: "a", expires_at: "2027-02-01T03:00:00.000Z" });
    const b = pack({ id: "b", expires_at: "2026-12-20T03:00:00.000Z" });
    expect(selectPack([a, b], "group", start)?.id).toBe("b");
  });
  it("ignores empty, expired, not-started, paused, cancelled packs", () => {
    expect(selectPack([pack({ sessions_left: 0 })], "group", start)).toBeNull();
    expect(selectPack([pack({ expires_at: start })], "group", start)).toBeNull();
    expect(selectPack([pack({ starts_at: "2026-12-11T03:00:00.000Z" })], "group", start)).toBeNull();
    expect(selectPack([pack({ status: "paused" })], "group", start)).toBeNull();
    expect(selectPack([pack({ status: "expired" })], "group", start)).toBeNull();
  });
  it("unlimited is usable", () => {
    expect(selectPack([pack({ sessions_left: null, reserved: 99 })], "group", start)?.id).toBe("p1");
  });
  it("counts reservations by other upcoming bookings", () => {
    expect(selectPack([pack({ sessions_left: 2, reserved: 2 })], "group", start)).toBeNull();
    expect(selectPack([pack({ sessions_left: 2, reserved: 1 })], "group", start)?.id).toBe("p1");
    expect(selectPack([pack({ sessions_left: 2, reserved: 2 })], "group", start, { countReserved: false })?.id).toBe("p1");
  });
  it("pack valid until the last local day covers an evening session that is next day in UTC", () => {
    // Pack valid through local 10 Dec (expires 11 Dec 00:00 local = 03:00Z). Session 10 Dec 22:00 local = 11 Dec 01:00Z.
    const p = pack({ expires_at: "2026-12-11T03:00:00.000Z" });
    expect(selectPack([p], "group", "2026-12-11T01:00:00.000Z")?.id).toBe("p1");
    expect(selectPack([p], "group", "2026-12-11T03:00:00.000Z")).toBeNull();
  });
});

describe("statusConsumes (rule a)", () => {
  it("attended and late_cancel consume", () => {
    expect(statusConsumes("attended", S)).toBe(true);
    expect(statusConsumes("late_cancel", S)).toBe(true);
    expect(statusConsumes("booked", S)).toBe(false);
    expect(statusConsumes("cancelled", S)).toBe(false);
  });
  it("no_show depends on setting", () => {
    expect(statusConsumes("no_show", S)).toBe(true);
    expect(statusConsumes("no_show", { ...S, noShowUsesCredit: false })).toBe(false);
  });
});

describe("late cancel (24h)", () => {
  it("24h boundary", () => {
    expect(isLateCancel(start, "2026-12-09T10:00:00.000Z", 24)).toBe(false); // exactly 24h before
    expect(isLateCancel(start, "2026-12-09T10:00:01.000Z", 24)).toBe(true);
    expect(isLateCancel(start, "2026-12-10T11:00:00.000Z", 24)).toBe(true); // after start
    expect(cancellationStatus(start, "2026-12-08T10:00:00.000Z", S)).toBe("cancelled");
    expect(cancellationStatus(start, "2026-12-10T09:00:00.000Z", S)).toBe("late_cancel");
  });
});

describe("decideBooking (rule c: no paid credit, no booking)", () => {
  const base = {
    kind: "group" as const, sessionStart: start, sessionStatus: "scheduled" as const, capacity: 2,
    activeBookings: 0, alreadyBooked: false, packs: [pack()], trialEligible: false,
  };
  it("books against the chosen pack", () => {
    expect(decideBooking(base)).toEqual({ ok: true, trial: false, packId: "p1" });
  });
  it("refuses without credit", () => {
    expect(decideBooking({ ...base, packs: [] })).toEqual({ ok: false, reason: "no_credit" });
  });
  it("first-timer gets a free trial", () => {
    expect(decideBooking({ ...base, packs: [], trialEligible: true })).toEqual({ ok: true, trial: true, packId: null });
  });
  it("paid credit wins over trial", () => {
    expect(decideBooking({ ...base, trialEligible: true })).toMatchObject({ trial: false });
  });
  it("full / not open / duplicate", () => {
    expect(decideBooking({ ...base, activeBookings: 2 })).toEqual({ ok: false, reason: "session_full" });
    expect(decideBooking({ ...base, sessionStatus: "cancelled" })).toEqual({ ok: false, reason: "session_not_open" });
    expect(decideBooking({ ...base, alreadyBooked: true })).toEqual({ ok: false, reason: "already_booked" });
  });
});

describe("isTrialEligible", () => {
  const h = { trialEnabled: true, hadTrial: false, everHadPack: false, attendedCount: 0 };
  it("only true for a brand-new client", () => {
    expect(isTrialEligible(h)).toBe(true);
    expect(isTrialEligible({ ...h, trialEnabled: false })).toBe(false);
    expect(isTrialEligible({ ...h, hadTrial: true })).toBe(false);
    expect(isTrialEligible({ ...h, everHadPack: true })).toBe(false);
    expect(isTrialEligible({ ...h, attendedCount: 1 })).toBe(false);
  });
});

describe("planStatusChange (rules a, c, d)", () => {
  const base: StatusChangeInput = {
    from: "booked", to: "attended", isTrial: false, kind: "group", sessionStart: start,
    consumedNet: 0, assignedPackId: "p1", packs: [pack()], settings: S,
  };
  it("attended consumes from the reserved pack", () => {
    expect(planStatusChange(base)).toEqual({ consumeFrom: "p1", refundTo: null, packId: "p1", unpaid: false, reason: "attended" });
  });
  it("reserved pack can be used even though its last credit is 'reserved' (by this booking)", () => {
    const p = planStatusChange({ ...base, packs: [pack({ sessions_left: 1, reserved: 0 })] });
    expect(p.consumeFrom).toBe("p1");
  });
  it("falls back to another pack if reserved one is gone", () => {
    const p = planStatusChange({ ...base, packs: [pack({ status: "cancelled" }), pack({ id: "p2" })] });
    expect(p.consumeFrom).toBe("p2");
    expect(p.packId).toBe("p2");
  });
  it("marks unpaid when no credit is left", () => {
    const p = planStatusChange({ ...base, packs: [pack({ sessions_left: 0 })] });
    expect(p).toMatchObject({ consumeFrom: null, unpaid: true });
  });
  it("never consumes twice", () => {
    const p = planStatusChange({ ...base, from: "attended", to: "no_show", consumedNet: -1 });
    expect(p).toMatchObject({ consumeFrom: null, refundTo: null });
  });
  it("reverting attended -> booked refunds (rule d) and keeps reservation", () => {
    const p = planStatusChange({ ...base, from: "attended", to: "booked", consumedNet: -1 });
    expect(p).toEqual({ consumeFrom: null, refundTo: "p1", packId: "p1", unpaid: false, reason: "refund" });
  });
  it("no_show with setting off refunds a previous attended", () => {
    const p = planStatusChange({ ...base, from: "attended", to: "no_show", consumedNet: -1, settings: { ...S, noShowUsesCredit: false } });
    expect(p.refundTo).toBe("p1");
  });
  it("late_cancel consumes, plain cancel releases reservation", () => {
    expect(planStatusChange({ ...base, to: "late_cancel" }).consumeFrom).toBe("p1");
    expect(planStatusChange({ ...base, to: "cancelled" })).toMatchObject({ consumeFrom: null, packId: null });
  });
  it("waiving a late cancel refunds", () => {
    const p = planStatusChange({ ...base, from: "late_cancel", to: "cancelled", consumedNet: -1 });
    expect(p).toMatchObject({ refundTo: "p1", packId: null });
  });
  it("trial bookings never consume", () => {
    const p = planStatusChange({ ...base, isTrial: true, assignedPackId: null, packs: [] });
    expect(p).toMatchObject({ consumeFrom: null, unpaid: false });
  });
  it("net zero after consume+refund means consume again", () => {
    const p = planStatusChange({ ...base, consumedNet: 0 });
    expect(p.consumeFrom).toBe("p1");
  });
});

describe("pack state (rule e)", () => {
  const now = "2026-12-10T12:00:00.000Z";
  it("expires at 0 sessions or after expiry", () => {
    expect(packStatusAfter("active", 0, "2027-01-01T00:00:00Z", now)).toBe("expired");
    expect(packStatusAfter("active", 3, "2026-12-10T11:00:00Z", now)).toBe("expired");
    expect(packStatusAfter("active", null, "2027-01-01T00:00:00Z", now)).toBe("active");
  });
  it("refund reactivates an emptied pack that hasn't expired", () => {
    expect(packStatusAfter("expired", 1, "2027-01-01T00:00:00Z", now)).toBe("active");
  });
  it("leaves paused/cancelled alone", () => {
    expect(packStatusAfter("paused", 0, "2020-01-01T00:00:00Z", now)).toBe("paused");
    expect(packStatusAfter("cancelled", 5, "2027-01-01T00:00:00Z", now)).toBe("cancelled");
  });
  it("applyDelta", () => {
    expect(applyDelta(3, -1)).toBe(2);
    expect(applyDelta(0, -1)).toBe(0);
    expect(applyDelta(null, -1)).toBeNull();
  });
});

describe("suggestedRefundCents", () => {
  it("proportional to unused sessions", () => {
    expect(suggestedRefundCents({ paidCents: 400000, sessionsTotal: 8, sessionsLeft: 2, startsAt: "", expiresAt: "", now: "" })).toBe(100000);
  });
  it("unlimited: proportional to remaining days", () => {
    expect(suggestedRefundCents({
      paidCents: 300000, sessionsTotal: null, sessionsLeft: null,
      startsAt: "2026-12-01T03:00:00.000Z", expiresAt: "2026-12-31T03:00:00.000Z", now: "2026-12-16T03:00:00.000Z",
    })).toBe(150000);
  });
});
