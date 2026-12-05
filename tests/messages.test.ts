import { beforeEach, describe, expect, it } from "vitest";
import { makeDb } from "./d1-fake";
import { missingPlaceholders, renderTemplate, TEMPLATES } from "~/lib/messages";
import { createClient } from "~/lib/db/clients";
import { createProduct } from "~/lib/db/products";
import { assignProduct } from "~/lib/db/clientProducts";
import { createSession, upsertSessionType } from "~/lib/db/sessions";
import { addToWaitlist, bookClient, cancelBooking, cancelSession } from "~/lib/db/bookings";
import { createNotification, getNotification, resolveAudience, setRecipientStatus } from "~/lib/db/messages";
import { packWindow } from "~/lib/pricing";
import { addDays, addMinutes, localToUtc, todayLocal } from "~/lib/time";

const S = { lateCancelHours: 24, noShowUsesCredit: true };

describe("templates", () => {
  it("renders placeholders, tolerant of spaces and case", () => {
    expect(renderTemplate("Hola {nombre}, clase {CLASE} a las { hora }.", { nombre: "Ana", clase: "Funcional", hora: "08:00" }))
      .toBe("Hola Ana, clase Funcional a las 08:00.");
  });
  it("missing values become empty", () => {
    expect(renderTemplate("Hola {nombre} {apellido}!", { nombre: "Ana" })).toBe("Hola Ana !");
  });
  it("warns about session placeholders when audience has no class", () => {
    expect(missingPlaceholders("Hola {nombre}, la clase {clase}", "all")).toEqual(["clase"]);
    expect(missingPlaceholders("Hola {nombre}, la clase {clase}", "session")).toEqual([]);
    expect(missingPlaceholders("{foo}", "session")).toEqual(["foo"]);
  });
  it("cancel template exists", () => {
    expect(TEMPLATES.find((t) => t.id === "class_cancelled")!.body).toContain("{hora}");
  });
});

describe("audiences", () => {
  let db: ReturnType<typeof makeDb>;
  let ids: Record<string, string>;
  beforeEach(async () => {
    db = makeDb();
    const type = await upsertSessionType(db, null, { name: "Funcional", kind: "group", duration_min: 60, default_capacity: 2, color: null, active: true });
    const prod = await createProduct(db, { type: "pack", name: "8", sessions_included: 8, price_cents: 1, valid_days: 30, applies_to: "any", active: true });
    const mk = (n: string, phone: string | null, status: "active" | "lead" = "active") =>
      createClient(db, { full_name: n, phone, email: null, instagram_handle: null, goals: null, injuries: null, notes: null, status, alert_days: 7 });
    ids = { ana: await mk("Ana Pérez", "+59899000001"), bea: await mk("Bea Ruiz", null), cam: await mk("Cam Sosa", "+59899000003"), lia: await mk("Lía Lead", "+59899000004", "lead") };
    for (const c of [ids.ana, ids.bea, ids.cam]) {
      await assignProduct(db, { client_id: c, product_id: prod, ...packWindow(addDays(todayLocal(), -1), 30), sessions_total: c === ids.cam ? 2 : 8, promotion_id: null, notes: null, today: todayLocal() });
    }
    // Tomorrow 08:00 Montevideo
    const starts = localToUtc(addDays(todayLocal(), 1), "08:00");
    ids.s8 = await createSession(db, { session_type_id: type, starts_at: starts, ends_at: addMinutes(starts, 60), capacity: 2, location: "Parque Rodó", notes: null });
    for (const c of [ids.ana, ids.bea]) await bookClient(db, { sessionId: ids.s8, clientId: c, settings: S, trialEnabled: false });
    await addToWaitlist(db, ids.s8, ids.cam);
  });

  it("session participants of the 08:00 class, personalised", async () => {
    const r = await resolveAudience(db, { type: "session", ref: ids.s8 }, { businessName: "Ltrainer" });
    expect(r.recipients.map((x) => x.full_name)).toEqual(["Ana Pérez", "Bea Ruiz"]);
    expect(r.recipients[0].vars).toMatchObject({ nombre: "Ana", clase: "Funcional", hora: "08:00", lugar: "Parque Rodó" });
    expect(r.label).toContain("08:00");
  });

  it("include waitlist", async () => {
    const r = await resolveAudience(db, { type: "session", ref: ids.s8, includeWaitlist: true }, { businessName: "L" });
    expect(r.recipients.map((x) => x.full_name)).toContain("Cam Sosa");
  });

  it("cancelled class still reaches those who were booked, not who cancelled earlier", async () => {
    const r0 = await resolveAudience(db, { type: "session", ref: ids.s8 }, { businessName: "L" });
    const beaBooking = (db.raw.prepare("SELECT id FROM bookings WHERE client_id = ?").get(ids.bea) as { id: string }).id;
    await cancelBooking(db, beaBooking, S, { trialEnabled: false }); // Bea cancels herself first (Cam gets promoted)
    await new Promise((r) => setTimeout(r, 5));
    await cancelSession(db, ids.s8, true, S);
    const r = await resolveAudience(db, { type: "session", ref: ids.s8 }, { businessName: "L" });
    expect(r0.recipients).toHaveLength(2);
    expect(r.recipients.map((x) => x.full_name).sort()).toEqual(["Ana Pérez", "Cam Sosa"]);
  });

  it("all / status / one client / day / low credits", async () => {
    expect((await resolveAudience(db, { type: "all", ref: null }, { businessName: "L" })).recipients).toHaveLength(3);
    expect((await resolveAudience(db, { type: "status", ref: "lead" }, { businessName: "L" })).recipients.map((x) => x.full_name)).toEqual(["Lía Lead"]);
    expect((await resolveAudience(db, { type: "client", ref: ids.ana }, { businessName: "L" })).recipients).toHaveLength(1);
    const day = await resolveAudience(db, { type: "day", ref: addDays(todayLocal(), 1) }, { businessName: "L" });
    expect(day.recipients).toHaveLength(2);
    const low = await resolveAudience(db, { type: "low_credits", ref: null }, { businessName: "L" });
    expect(low.recipients.map((x) => x.full_name)).toEqual(["Cam Sosa"]);
    expect(low.recipients[0].vars.clases_restantes).toBe("2");
  });

  it("saves personalised copies; no phone = skipped; status updates", async () => {
    const tpl = TEMPLATES.find((t) => t.id === "class_cancelled")!.body;
    const a = await resolveAudience(db, { type: "session", ref: ids.s8 }, { businessName: "L" });
    const id = await createNotification(db, { channel: "whatsapp_link", audience: { type: "session", ref: ids.s8 }, label: a.label, template: tpl, recipients: a.recipients });
    const n = await getNotification(db, id);
    expect(n).toMatchObject({ total: 2, pending: 1, skipped: 1, sent: 0 });
    const ana = n!.recipients.find((r) => r.full_name === "Ana Pérez")!;
    expect(ana.body).toContain("¡Hola Ana!");
    expect(ana.body).toContain("08:00");
    await setRecipientStatus(db, ana.id, "sent");
    expect(await getNotification(db, id)).toMatchObject({ sent: 1, pending: 0 });
  });
});

describe("group text", () => {
  it("addresses everyone", async () => {
    const { groupBody } = await import("~/lib/db/messages");
    expect(groupBody("¡Hola {nombre}! Clase {clase} a las {hora}", { nombre: "Ana", clase: "Funcional", hora: "08:00" }))
      .toBe("¡Hola a todos! Clase Funcional a las 08:00");
  });
});
