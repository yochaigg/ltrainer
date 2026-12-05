import { beforeEach, describe, expect, it } from "vitest";
import { makeDb } from "./d1-fake";
import { createClient } from "~/lib/db/clients";
import { createProduct } from "~/lib/db/products";
import { assignProduct, getClientProduct, processAutoRenewals, renewPack, setAutoRenew } from "~/lib/db/clientProducts";
import { createSession, upsertSessionType } from "~/lib/db/sessions";
import { bookClient } from "~/lib/db/bookings";
import { prepareReminders, pendingAutoMessages } from "~/lib/db/reminders";
import { deliverPending } from "~/lib/db/delivery";
import { getNotification, listNotifications } from "~/lib/db/messages";
import { setSetting } from "~/lib/db/settings";
import { all, run } from "~/lib/db/index";
import { packWindow } from "~/lib/pricing";
import { addDays, addMinutes, localToUtc, todayLocal } from "~/lib/time";
import type { EmailBinding } from "~/lib/email";

const S = { lateCancelHours: 24, noShowUsesCredit: true };
type DB = ReturnType<typeof makeDb>;
const today = todayLocal();
const tomorrow = addDays(today, 1);

async function setup(db: DB) {
  const type = await upsertSessionType(db, null, { name: "Funcional", kind: "group", duration_min: 60, default_capacity: 10, color: null, active: true });
  const pack = await createProduct(db, { type: "pack", name: "8 clases", sessions_included: 8, price_cents: 400000, valid_days: 30, applies_to: "group", active: true });
  const client = (n: string, phone: string | null, email: string | null) =>
    createClient(db, { full_name: n, phone, email, instagram_handle: null, goals: null, injuries: null, notes: null, status: "active", alert_days: 7 });
  const give = (clientId: string, sessions = 8, extra: { auto_renew?: boolean } = {}) =>
    assignProduct(db, { client_id: clientId, product_id: pack, ...packWindow(addDays(today, -1), 30), sessions_total: sessions, promotion_id: null, notes: null, today, ...extra });
  const session = (startsAt: string) =>
    createSession(db, { session_type_id: type, starts_at: startsAt, ends_at: addMinutes(startsAt, 60), capacity: 10, location: "Rambla", notes: null });
  const book = async (sessionId: string, clientId: string) => {
    const r = await bookClient(db, { sessionId, clientId, settings: S, trialEnabled: false });
    if (!r.ok) throw new Error(r.reason);
    return r.bookingId;
  };
  return { type, pack, client, give, session, book };
}

const caps = { emailReady: true, whatsappApi: false };
function fakeEmail() {
  const sent: { to: unknown; subject: string; text?: string }[] = [];
  const binding: EmailBinding = { async send(m) { sent.push(m); return { messageId: `m${sent.length}` }; } };
  return { sent, sender: { binding, from: "hola@example.uy", fromName: "Ltrainer" } };
}

describe("automatic reminders", () => {
  let db: DB;
  beforeEach(() => { db = makeDb(); });

  it("day-before: prepared once after 19:00, emailed, tap-WhatsApp only for those without email", async () => {
    const t = await setup(db);
    const ana = await t.client("Ana Pérez", "+59899111111", "ana@example.com");
    const leo = await t.client("Leo Díaz", "+59899222222", null);
    await t.give(ana); await t.give(leo);
    const s = await t.session(localToUtc(tomorrow, "10:00"));
    await t.book(s, ana); await t.book(s, leo);

    // before 19:00: nothing
    expect(await prepareReminders(db, new Date(localToUtc(today, "18:30")), caps)).toMatchObject({ dayBefore: 0 });
    // after 19:00: both
    const at = new Date(localToUtc(today, "19:05"));
    expect(await prepareReminders(db, at, caps)).toMatchObject({ dayBefore: 2 });
    // idempotent
    expect(await prepareReminders(db, new Date(localToUtc(today, "19:20")), caps)).toMatchObject({ dayBefore: 0 });

    const [n] = await listNotifications(db);
    expect(n.kind).toBe("day_before");
    const full = (await getNotification(db, n.id))!;
    const a = full.recipients.find((r) => r.client_id === ana)!;
    const l = full.recipients.find((r) => r.client_id === leo)!;
    expect(a.email_status).toBe("pending");
    expect(a.status).toBe("skipped"); // covered by email
    expect(l.status).toBe("pending"); // tap to send
    expect(l.body).toContain("mañana");
    expect(l.body).toContain("10:00");
    expect(l.body).toContain("en Rambla");
    expect(l.body).toMatch(/^¡Hola Leo!/);
    expect(await pendingAutoMessages(db)).toHaveLength(1);

    const e = fakeEmail();
    expect(await deliverPending(db, { email: e.sender, whatsapp: null })).toMatchObject({ emailed: 1 });
    expect(e.sent[0].subject).toBe("Tu clase de mañana");
    expect(e.sent[0].to).toEqual({ name: "Ana Pérez", email: "ana@example.com" });
    // nothing left to email
    expect(await deliverPending(db, { email: e.sender, whatsapp: null })).toMatchObject({ emailed: 0 });
  });

  it("without email set up everyone with a phone gets tap-to-send", async () => {
    const t = await setup(db);
    const ana = await t.client("Ana", "+59899111111", "ana@example.com");
    await t.give(ana);
    await t.book(await t.session(localToUtc(tomorrow, "10:00")), ana);
    await prepareReminders(db, new Date(localToUtc(today, "19:05")), { emailReady: false, whatsappApi: false });
    const [n] = await listNotifications(db);
    const r = (await getNotification(db, n.id))!.recipients[0];
    expect(r.status).toBe("pending");
    expect(r.email_status).toBe("none");
  });

  it("hours-before goes through the WhatsApp API when a template is set; recent bookings are skipped", async () => {
    const t = await setup(db);
    await setSetting(db, "wa_template_hours_before", "recordatorio_hoy");
    await setSetting(db, "reminder_day_before", "0");
    const ana = await t.client("Ana", "+59899111111", null);
    const leo = await t.client("Leo", "+59899222222", null);
    await t.give(ana); await t.give(leo);
    const start = new Date(Date.now() + 90 * 60_000).toISOString();
    const s = await t.session(start);
    const ba = await t.book(s, ana);
    await t.book(s, leo); // booked "now": inside the 2h window → no reminder
    await run(db, "UPDATE bookings SET created_at = ? WHERE id = ?", new Date(Date.now() - 86400_000).toISOString(), ba);

    expect(await prepareReminders(db, new Date(), { emailReady: false, whatsappApi: true })).toMatchObject({ hoursBefore: 1 });
    const calls: { url: string; body: any }[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify({ messages: [{ id: "wamid.1" }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const out = await deliverPending(db, { email: null, whatsapp: { token: "x", phoneNumberId: "123" }, fetchImpl });
    expect(out).toMatchObject({ whatsapped: 1, whatsappFailed: 0 });
    expect(calls[0].url).toContain("/123/messages");
    expect(calls[0].body.to).toBe("59899111111");
    expect(calls[0].body.template.name).toBe("recordatorio_hoy");
    expect(calls[0].body.template.components[0].parameters.map((p: { text: string }) => p.text).slice(0, 2)).toEqual(["Ana", "Funcional"]);
    expect(await pendingAutoMessages(db)).toHaveLength(0); // API messages never wait for a tap
  });

  it("tap reminders for a class that already started are dropped", async () => {
    const t = await setup(db);
    const leo = await t.client("Leo", "+59899222222", null);
    await t.give(leo);
    const startIso = localToUtc(tomorrow, "10:00");
    await t.book(await t.session(startIso), leo);
    await prepareReminders(db, new Date(localToUtc(today, "19:05")), caps);
    expect(await pendingAutoMessages(db)).toHaveLength(1);
    await prepareReminders(db, new Date(Date.parse(startIso) + 60_000), caps);
    expect(await pendingAutoMessages(db)).toHaveLength(0);
  });

  it("renewal nudge: daytime only, once per pack, not with auto-renew", async () => {
    const t = await setup(db);
    await setSetting(db, "reminder_day_before", "0");
    await setSetting(db, "reminder_hours_before", "0");
    const ana = await t.client("Ana", "+59899111111", null);
    const leo = await t.client("Leo", "+59899222222", null);
    const cpA = await t.give(ana, 2);
    const cpL = await t.give(leo, 1);
    await setAutoRenew(db, cpL, true);
    expect(await prepareReminders(db, new Date(localToUtc(today, "23:00")), caps)).toMatchObject({ renewal: 0 });
    expect(await prepareReminders(db, new Date(localToUtc(today, "11:00")), caps)).toMatchObject({ renewal: 1 });
    expect(await prepareReminders(db, new Date(localToUtc(today, "12:00")), caps)).toMatchObject({ renewal: 0 });
    const [n] = await listNotifications(db);
    const r = (await getNotification(db, n.id))!.recipients;
    expect(r).toHaveLength(1);
    expect(r[0].body).toContain("te quedan 2 clases");
    expect(cpA).toBeTruthy();
  });
});

describe("renewals", () => {
  let db: DB;
  beforeEach(() => { db = makeDb(); });

  it("auto-renew creates a payment-due pack once the old one is used up", async () => {
    const t = await setup(db);
    const ana = await t.client("Ana", null, null);
    const cp = await t.give(ana, 8, { auto_renew: true });
    expect(await processAutoRenewals(db)).toBe(0);
    await run(db, "UPDATE client_products SET sessions_left = 0, status = 'expired' WHERE id = ?", cp);
    expect(await processAutoRenewals(db)).toBe(1);
    expect(await processAutoRenewals(db)).toBe(0);
    const old = (await getClientProduct(db, cp))!;
    expect(old.renewed_to_id).toBeTruthy();
    expect(old.auto_renew).toBe(0);
    const fresh = (await getClientProduct(db, old.renewed_to_id!))!;
    expect(fresh).toMatchObject({ payment_status: "due", auto_renew: 1, sessions_left: 8, status: "active", paid_at: null });
    expect(fresh.starts_at <= new Date().toISOString()).toBe(true);
  });

  it("manual renew starts the day after the old pack ends and can't be done twice", async () => {
    const t = await setup(db);
    const ana = await t.client("Ana", null, null);
    const cp = await t.give(ana, 8);
    const id = await renewPack(db, cp, { paid: true });
    const old = (await getClientProduct(db, cp))!;
    const fresh = (await getClientProduct(db, id))!;
    expect(fresh.starts_at).toBe(old.expires_at);
    expect(fresh.payment_status).toBe("paid");
    await expect(renewPack(db, cp, { paid: true })).rejects.toThrow(/already renewed/);
    const events = await all<{ delta: number }>(db, "SELECT delta FROM credit_events WHERE client_product_id = ?", id);
    expect(events).toEqual([{ delta: 8 }]);
  });
});
