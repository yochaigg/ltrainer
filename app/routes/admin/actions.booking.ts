/**
 * One endpoint for quick booking actions used by fetchers on Today, the
 * session page and the client page. POST only.
 */
import { data } from "react-router";
import { z } from "zod";
import {
  addToWaitlist,
  bookClient,
  cancelBooking,
  completeFollowup,
  removeFromWaitlist,
  setBookingStatus,
} from "~/lib/db/bookings";
import { ensureDeclaration, markDeclarationSent } from "~/lib/db/health";
import { creditSettings, getSettings } from "~/lib/db/settings";
import { db } from "~/lib/env.server";
import { t } from "~/lib/i18n";
import { formToObject } from "~/lib/validation";
import type { Route } from "./+types/actions.booking";

const id = z.string().trim().min(1).max(64);
const schema = z.discriminatedUnion("intent", [
  z.object({ intent: z.literal("book"), session_id: id, client_id: id }),
  z.object({ intent: z.literal("waitlist"), session_id: id, client_id: id }),
  z.object({ intent: z.literal("unwaitlist"), waitlist_id: id }),
  z.object({
    intent: z.literal("status"),
    booking_id: id,
    to: z.enum(["booked", "attended", "no_show", "cancelled", "late_cancel"]),
  }),
  z.object({ intent: z.literal("cancel"), booking_id: id, waive: z.string().optional() }),
  z.object({ intent: z.literal("followup"), booking_id: id, notes: z.string().max(1000).optional() }),
  z.object({ intent: z.literal("health_request"), client_id: id }),
  z.object({ intent: z.literal("health_sent"), token: z.string().min(10).max(100) }),
]);

export type BookingActionData = { ok: boolean; error?: string; message?: string; token?: string | null };

export async function loader() {
  throw data("Method not allowed", { status: 405 });
}

export async function action({ request }: Route.ActionArgs) {
  const parsed = schema.safeParse(formToObject(await request.formData()));
  if (!parsed.success) return data<BookingActionData>({ ok: false, error: t.errors.invalid }, { status: 400 });
  const d = parsed.data;
  const database = db();
  const settings = await getSettings(database);
  const cs = creditSettings(settings);

  try {
    switch (d.intent) {
      case "book": {
        const r = await bookClient(database, {
          sessionId: d.session_id,
          clientId: d.client_id,
          settings: cs,
          trialEnabled: settings.trial_enabled,
        });
        if (!r.ok) return data<BookingActionData>({ ok: false, error: r.reason });
        return data<BookingActionData>({
          ok: true,
          message: r.trial ? t.session.trial : t.session.book,
          token: r.declarationToken,
        });
      }
      case "waitlist":
        await addToWaitlist(database, d.session_id, d.client_id);
        return data<BookingActionData>({ ok: true });
      case "unwaitlist":
        await removeFromWaitlist(database, d.waitlist_id);
        return data<BookingActionData>({ ok: true });
      case "status":
        await setBookingStatus(database, d.booking_id, d.to, cs);
        return data<BookingActionData>({ ok: true });
      case "cancel": {
        const r = await cancelBooking(database, d.booking_id, cs, {
          waive: d.waive === "1",
          trialEnabled: settings.trial_enabled,
        });
        return data<BookingActionData>({ ok: true, message: t.status.booking[r.status] });
      }
      case "followup":
        await completeFollowup(database, d.booking_id, d.notes?.trim() || null);
        return data<BookingActionData>({ ok: true });
      case "health_request": {
        const token = await ensureDeclaration(database, d.client_id);
        return data<BookingActionData>({ ok: true, token });
      }
      case "health_sent":
        await markDeclarationSent(database, d.token);
        return data<BookingActionData>({ ok: true });
    }
  } catch (e) {
    return data<BookingActionData>({ ok: false, error: (e as Error).message || t.errors.generic }, { status: 400 });
  }
}
