import { describe, expect, it } from "vitest";
import { makeDb } from "./d1-fake";
import { createClient } from "~/lib/db/clients";
import { createProduct } from "~/lib/db/products";
import { assignProduct, cancelPack } from "~/lib/db/clientProducts";
import { createSession, upsertSessionType } from "~/lib/db/sessions";
import { bookClient, setBookingStatus } from "~/lib/db/bookings";
import { monthBounds, monthReport } from "~/lib/db/reports";
import { run } from "~/lib/db/index";
import { packWindow } from "~/lib/pricing";
import { addMinutes, localToUtc } from "~/lib/time";

const S = { lateCancelHours: 24, noShowUsesCredit: true };

describe("monthly report", () => {
  it("month bounds handle December and January", () => {
    expect(monthBounds("2026-12")).toMatchObject({ from: "2026-12-01", to: "2027-01-01", prev: "2026-11", next: "2027-01" });
    expect(monthBounds("2026-01").prev).toBe("2025-12");
    expect(monthBounds("2026-12").start).toBe("2026-12-01T03:00:00.000Z"); // Montevideo midnight
  });

  it("counts money by paid/refund date and attendance by class", async () => {
    const db = makeDb();
    const type = await upsertSessionType(db, null, { name: "Funcional", kind: "group", duration_min: 60, default_capacity: 4, color: null, active: true });
    const pack = await createProduct(db, { type: "pack", name: "8 clases", sessions_included: 8, price_cents: 400000, valid_days: 60, applies_to: "group", active: true });
    const mk = (n: string) => createClient(db, { full_name: n, phone: null, email: null, instagram_handle: null, goals: null, injuries: null, notes: null, status: "active", alert_days: 7 });
    const [ana, leo, sol] = await Promise.all([mk("Ana"), mk("Leo"), mk("Sol")]);
    const give = (c: string, paid = true) =>
      assignProduct(db, { client_id: c, product_id: pack, ...packWindow("2026-11-01", 60), sessions_total: 8, promotion_id: null, notes: null, today: "2026-11-01", paid });
    const a = await give(ana);
    const l = await give(leo);
    await give(sol, false); // payment due: not income
    await run(db, "UPDATE client_products SET paid_at = '2026-11-05T12:00:00.000Z' WHERE id IN (?, ?)", a, l);
    await cancelPack(db, l, 100000, "moved away");
    await run(db, "UPDATE client_products SET refunded_at = '2026-11-20T12:00:00.000Z' WHERE id = ?", l);
    await run(db, "UPDATE clients SET created_at = '2026-11-02T12:00:00.000Z'");

    // A future-dated session booked normally, then moved into November (past) for marking.
    const start = localToUtc("2026-11-10", "08:00");
    const sid = await createSession(db, { session_type_id: type, starts_at: new Date(Date.now() + 86400_000 * 3).toISOString(), ends_at: new Date(Date.now() + 86400_000 * 3 + 3600_000).toISOString(), capacity: 4, location: null, notes: null });
    const b1 = await bookClient(db, { sessionId: sid, clientId: ana, settings: S, trialEnabled: false });
    const b2 = await bookClient(db, { sessionId: sid, clientId: sol, settings: S, trialEnabled: false });
    if (!b1.ok || !b2.ok) throw new Error("booking failed");
    await run(db, "UPDATE sessions SET starts_at = ?, ends_at = ? WHERE id = ?", start, addMinutes(start, 60), sid);
    await setBookingStatus(db, b1.bookingId, "attended", S);
    await setBookingStatus(db, b2.bookingId, "no_show", S);

    const r = await monthReport(db, "2026-11", new Date("2026-12-05T12:00:00Z"));
    expect(r.money).toMatchObject({ collected: 800000, refunds: 100000, net: 700000, packsSold: 2, due: 400000, dueCount: 1 });
    expect(r.byProduct).toEqual([{ name: "8 clases", count: 2, cents: 800000 }]);
    expect(r.classes).toMatchObject({ held: 1, attended: 1, noShow: 1, attendanceRate: 0.5, fillRate: 0.5 });
    expect(r.bySlot).toEqual([{ key: "1-08:00", weekday: 1, time: "08:00", sessions: 1, taken: 2, capacity: 4 }]);
    expect(r.clients).toMatchObject({ trained: 1, newClients: 3 });

    const dec = await monthReport(db, "2026-12", new Date("2026-12-05T12:00:00Z"));
    expect(dec.money.net).toBe(0);
    expect(dec.classes.held).toBe(0);
  });
});
