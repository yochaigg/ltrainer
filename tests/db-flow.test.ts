import { beforeEach, describe, expect, it } from "vitest";
import { makeDb } from "./d1-fake";
import { createClient } from "~/lib/db/clients";
import { createProduct, createPromotion } from "~/lib/db/products";
import { assignProduct, adjustCredits, cancelPack, getClientProduct, expirePacks } from "~/lib/db/clientProducts";
import { createSession, upsertSessionType, upsertRule } from "~/lib/db/sessions";
import { bookClient, cancelBooking, setBookingStatus, addToWaitlist, cancelSession, getBooking } from "~/lib/db/bookings";
import { generateUpcoming } from "~/lib/db/jobs";
import { todayData } from "~/lib/db/today";
import { packWindow } from "~/lib/pricing";
import { addDays, addMinutes, localToUtc, todayLocal } from "~/lib/time";

const S = { lateCancelHours: 24, noShowUsesCredit: true };
type DB = ReturnType<typeof makeDb>;

async function setup(db: DB) {
  const groupType = await upsertSessionType(db, null, { name: "Funcional", kind: "group", duration_min: 60, default_capacity: 2, color: null, active: true });
  const ptType = await upsertSessionType(db, null, { name: "Personal", kind: "one_on_one", duration_min: 60, default_capacity: 1, color: null, active: true });
  const pack = await createProduct(db, { type: "pack", name: "8 clases", sessions_included: 8, price_cents: 400000, valid_days: 30, applies_to: "group", active: true });
  const client = (n: string) => createClient(db, { full_name: n, phone: null, email: null, instagram_handle: null, goals: null, injuries: null, notes: null, status: "active", alert_days: 7 });
  return { groupType, ptType, pack, client };
}
const inDays = (d: number, h = 10) => addMinutes(new Date(Date.now() + d * 86400000).toISOString().slice(0, 13) + ":00:00.000Z", h * 0);
async function session(db: DB, type: string, startsAt: string, capacity = 2) {
  return createSession(db, { session_type_id: type, starts_at: startsAt, ends_at: addMinutes(startsAt, 60), capacity, location: null, notes: null });
}
async function givePack(db: DB, clientId: string, productId: string, sessions = 8) {
  const w = packWindow(addDays(todayLocal(), -1), 30);
  return assignProduct(db, { client_id: clientId, product_id: productId, ...w, sessions_total: sessions, promotion_id: null, notes: null, today: todayLocal() });
}
const left = async (db: DB, id: string) => (await getClientProduct(db, id))!.sessions_left;

describe("booking + credits flow (DB)", () => {
  let db: DB;
  beforeEach(() => { db = makeDb(); });

  it("cannot book without paid credit unless first-timer trial", async () => {
    const { groupType, client } = await setup(db);
    const ana = await client("Ana");
    const s1 = await session(db, groupType, inDays(3));
    const s2 = await session(db, groupType, inDays(4));
    // trials disabled: refused
    expect(await bookClient(db, { sessionId: s1, clientId: ana, settings: S, trialEnabled: false })).toEqual({ ok: false, reason: "no_credit" });
    // trial: allowed once, creates a health declaration
    const t = await bookClient(db, { sessionId: s1, clientId: ana, settings: S, trialEnabled: true });
    expect(t).toMatchObject({ ok: true, trial: true });
    expect(t.ok && t.declarationToken).toBeTruthy();
    // second trial refused
    expect(await bookClient(db, { sessionId: s2, clientId: ana, settings: S, trialEnabled: true })).toMatchObject({ ok: false, reason: "no_credit" });
  });

  it("reserves credits: 1 credit = 1 upcoming booking", async () => {
    const { groupType, pack, client } = await setup(db);
    const ana = await client("Ana");
    await givePack(db, ana, pack, 1);
    const s1 = await session(db, groupType, inDays(3));
    const s2 = await session(db, groupType, inDays(4));
    expect(await bookClient(db, { sessionId: s1, clientId: ana, settings: S, trialEnabled: true })).toMatchObject({ ok: true, trial: false });
    expect(await bookClient(db, { sessionId: s2, clientId: ana, settings: S, trialEnabled: true })).toMatchObject({ ok: false, reason: "no_credit" });
  });

  it("pack applies_to is respected (group pack can't book 1:1)", async () => {
    const { ptType, pack, client } = await setup(db);
    const ana = await client("Ana");
    await givePack(db, ana, pack);
    const s = await session(db, ptType, inDays(3), 1);
    expect(await bookClient(db, { sessionId: s, clientId: ana, settings: S, trialEnabled: false })).toMatchObject({ ok: false, reason: "no_credit" });
  });

  it("attended consumes, revert refunds, audit trail kept", async () => {
    const { groupType, pack, client } = await setup(db);
    const ana = await client("Ana");
    const cp = await givePack(db, ana, pack, 2);
    const s = await session(db, groupType, inDays(-1));
    // book directly (past session) via SQL-free path: create future then move
    const fut = await session(db, groupType, inDays(2));
    const r = await bookClient(db, { sessionId: fut, clientId: ana, settings: S, trialEnabled: false });
    expect(r.ok).toBe(true);
    const id = (r as { bookingId: string }).bookingId;
    await setBookingStatus(db, id, "attended", S);
    expect(await left(db, cp)).toBe(1);
    await setBookingStatus(db, id, "no_show", S); // still consumed once
    expect(await left(db, cp)).toBe(1);
    await setBookingStatus(db, id, "booked", S); // refund
    expect(await left(db, cp)).toBe(2);
    await setBookingStatus(db, id, "attended", S);
    await setBookingStatus(db, id, "attended", S); // no-op
    expect(await left(db, cp)).toBe(1);
    const events = db.raw.prepare("SELECT delta, reason FROM credit_events WHERE client_product_id = ? ORDER BY rowid").all(cp);
    expect(events.map((e: any) => `${e.delta}:${e.reason}`)).toEqual([
      "2:manual: new 8 clases", "-1:attended", "1:refund", "-1:attended",
    ]);
    void s;
  });

  it("pack expires at 0 and is reactivated by a refund", async () => {
    const { groupType, pack, client } = await setup(db);
    const ana = await client("Ana");
    const cp = await givePack(db, ana, pack, 1);
    const fut = await session(db, groupType, inDays(2));
    const r = await bookClient(db, { sessionId: fut, clientId: ana, settings: S, trialEnabled: false });
    const id = (r as { bookingId: string }).bookingId;
    await setBookingStatus(db, id, "attended", S);
    expect((await getClientProduct(db, cp))!.status).toBe("expired");
    await setBookingStatus(db, id, "booked", S);
    expect((await getClientProduct(db, cp))!.status).toBe("active");
  });

  it("late cancel (<24h) uses a credit; early cancel doesn't; waitlist is promoted", async () => {
    const { groupType, pack, client } = await setup(db);
    const [ana, bea, cam] = [await client("Ana"), await client("Bea"), await client("Cam")];
    const cpA = await givePack(db, ana, pack, 4);
    await givePack(db, bea, pack, 4);
    await givePack(db, cam, pack, 4);
    const soon = await session(db, groupType, new Date(Date.now() + 5 * 3600_000).toISOString(), 2);
    const rA = await bookClient(db, { sessionId: soon, clientId: ana, settings: S, trialEnabled: false });
    await bookClient(db, { sessionId: soon, clientId: bea, settings: S, trialEnabled: false });
    expect(await bookClient(db, { sessionId: soon, clientId: cam, settings: S, trialEnabled: false })).toMatchObject({ ok: false, reason: "session_full" });
    await addToWaitlist(db, soon, cam);
    const res = await cancelBooking(db, (rA as any).bookingId, S, { trialEnabled: false });
    expect(res).toEqual({ status: "late_cancel", promoted: cam });
    expect(await left(db, cpA)).toBe(3);
    // waive refunds
    await setBookingStatus(db, (rA as any).bookingId, "cancelled", S);
    expect(await left(db, cpA)).toBe(4);

    const later = await session(db, groupType, inDays(5));
    const rA2 = await bookClient(db, { sessionId: later, clientId: ana, settings: S, trialEnabled: false });
    const res2 = await cancelBooking(db, (rA2 as any).bookingId, S, { trialEnabled: false });
    expect(res2.status).toBe("cancelled");
    expect(await left(db, cpA)).toBe(4);
    // can re-book after cancel
    expect(await bookClient(db, { sessionId: later, clientId: ana, settings: S, trialEnabled: false })).toMatchObject({ ok: true });
  });

  it("no unpaid when credit was removed: becomes unpaid at attendance", async () => {
    const { groupType, pack, client } = await setup(db);
    const ana = await client("Ana");
    const cp = await givePack(db, ana, pack, 1);
    const fut = await session(db, groupType, inDays(2));
    const r = await bookClient(db, { sessionId: fut, clientId: ana, settings: S, trialEnabled: false });
    await cancelPack(db, cp, 0, "client moved");
    const b = await getBooking(db, (r as any).bookingId);
    expect(b!.unpaid).toBe(1);
    await setBookingStatus(db, b!.id, "attended", S);
    expect((await getBooking(db, b!.id))!.unpaid).toBe(1);
    const t = await todayData(db);
    expect(t.alerts.unpaid.map((u) => u.full_name)).toContain("Ana");
  });

  it("manual adjustments + refund of a pack", async () => {
    const { pack, client } = await setup(db);
    const ana = await client("Ana");
    const cp = await givePack(db, ana, pack, 8);
    await adjustCredits(db, cp, 2, "bonus");
    expect(await left(db, cp)).toBe(10);
    await adjustCredits(db, cp, -3, "correction");
    expect(await left(db, cp)).toBe(7);
    await expect(cancelPack(db, cp, 999999999, "x")).rejects.toThrow();
    await cancelPack(db, cp, 100000, "injury");
    const row = await getClientProduct(db, cp);
    expect(row).toMatchObject({ status: "cancelled", refunded_cents: 100000, sessions_left: 0 });
  });

  it("promotion lowers the paid price and counts a use", async () => {
    const { pack, client } = await setup(db);
    const ana = await client("Ana");
    const promo = await createPromotion(db, { name: "Verano", code: "VERANO", kind: "percent", value: 25, product_id: null, valid_from: null, valid_until: null, max_uses: 1, active: true });
    const w = packWindow(todayLocal(), 30);
    const cp = await assignProduct(db, { client_id: ana, product_id: pack, ...w, sessions_total: 8, promotion_id: promo, notes: null, today: todayLocal() });
    expect((await getClientProduct(db, cp))!.paid_cents).toBe(300000);
    await expect(assignProduct(db, { client_id: ana, product_id: pack, ...w, sessions_total: 8, promotion_id: promo, notes: null, today: todayLocal() })).rejects.toThrow(/no uses/);
  });

  it("daily expiry job", async () => {
    const { pack, client } = await setup(db);
    const ana = await client("Ana");
    const cp = await givePack(db, ana, pack, 8);
    expect(await expirePacks(db, new Date(Date.now() + 40 * 86400000).toISOString())).toBe(1);
    expect((await getClientProduct(db, cp))!.status).toBe("expired");
  });

  it("generator is idempotent and auto-books fixed clients with credit", async () => {
    const { groupType, ptType, pack, client } = await setup(db);
    const ana = await client("Ana");
    const pt = await createProduct(db, { type: "pack", name: "PT 4", sessions_included: 4, price_cents: 500000, valid_days: 60, applies_to: "one_on_one", active: true });
    await givePack(db, ana, pt, 4);
    await upsertRule(db, null, { session_type_id: groupType, weekday: 0, start_time: "07:00", location: null, capacity: 6, client_id: null, valid_from: "2020-01-01", valid_until: null, active: true });
    await upsertRule(db, null, { session_type_id: ptType, weekday: 2, start_time: "18:00", location: null, capacity: 1, client_id: ana, valid_from: "2020-01-01", valid_until: null, active: true });
    const now = new Date();
    const a = await generateUpcoming(db, now);
    expect(a.created).toBeGreaterThanOrEqual(14);
    expect(a.autoBooked).toBe(4); // only 4 credits
    expect(a.notBooked).toBe(a.created - a.autoBooked - (a.created / 2));
    const b = await generateUpcoming(db, now);
    expect(b.created).toBe(0);
    void pack;
  });

  it("cancelling a session with bookings refunds credits", async () => {
    const { groupType, pack, client } = await setup(db);
    const ana = await client("Ana");
    const cp = await givePack(db, ana, pack, 3);
    const fut = await session(db, groupType, new Date(Date.now() + 3600_000).toISOString());
    const r = await bookClient(db, { sessionId: fut, clientId: ana, settings: S, trialEnabled: false });
    await cancelBooking(db, (r as any).bookingId, S, { trialEnabled: false }); // late cancel
    expect(await left(db, cp)).toBe(2);
    await cancelSession(db, fut, true, S);
    expect(await left(db, cp)).toBe(3);
  });

  it("trial follow-up reminder appears after the trial session ends", async () => {
    const { groupType, client } = await setup(db);
    const ana = await client("Ana");
    const fut = await session(db, groupType, new Date(Date.now() + 3600_000).toISOString());
    const r = await bookClient(db, { sessionId: fut, clientId: ana, settings: S, trialEnabled: true });
    expect((await todayData(db)).trialsUpcoming).toHaveLength(1);
    expect((await todayData(db)).trialsUpcoming[0].health_status).toBe("pending");
    const later = new Date(Date.now() + 3 * 3600_000);
    await setBookingStatus(db, (r as any).bookingId, "attended", S);
    expect((await todayData(db, later)).followups.map((f) => f.full_name)).toEqual(["Ana"]);
  });
});
void localToUtc;
