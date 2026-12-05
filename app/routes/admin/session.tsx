import { data, Form, Link, useFetcher } from "react-router";
import { z } from "zod";
import { AddBooking, BookingLine } from "~/components/booking";
import { Check, Empty, Field, FormError, PageHeader, Panel, Pill, Section, SubmitButton } from "~/components/ui";
import { cancelSession, listSessionBookings, listWaitlist, reopenSession } from "~/lib/db/bookings";
import { listClients } from "~/lib/db/clients";
import { getSession, updateSession } from "~/lib/db/sessions";
import { creditSettings, getSettings } from "~/lib/db/settings";
import { db, publicBase, redirectOk } from "~/lib/env.server";
import { t } from "~/lib/i18n";
import { addMinutes, formatLocalDate, localDate, localTime, localToUtc } from "~/lib/time";
import { formToObject, parseForm, sessionSchema } from "~/lib/validation";
import type { Route } from "./+types/session";

export const meta = ({ loaderData }: Route.MetaArgs) => [{ title: `${loaderData?.session.type_name ?? t.session.title} · Ltrainer` }];

export async function loader({ params, request }: Route.LoaderArgs) {
  const database = db();
  const session = await getSession(database, params.id);
  if (!session) throw data(t.common.notFound, { status: 404 });
  const [bookings, waitlist, clients, settings] = await Promise.all([
    listSessionBookings(database, session.id),
    listWaitlist(database, session.id),
    listClients(database),
    getSettings(database),
  ]);
  const booked = new Set(bookings.filter((b) => b.status !== "cancelled").map((b) => b.client_id));
  return {
    session,
    bookings,
    waitlist,
    clients: clients.filter((c) => !booked.has(c.id) && c.status !== "archived").map((c) => ({ id: c.id, full_name: c.full_name, phone: c.phone })),
    lateCancelHours: settings.late_cancel_hours,
    businessName: settings.business_name,
    publicBase: publicBase(request, settings.public_base_url),
  };
}

export async function action({ request, params }: Route.ActionArgs) {
  const database = db();
  const fd = await request.formData();
  const intent = z.enum(["update", "cancel", "reopen"]).safeParse(fd.get("intent"));
  if (!intent.success) return data({ error: t.errors.invalid, errors: {} }, { status: 400 });
  const session = await getSession(database, params.id);
  if (!session) throw data(t.common.notFound, { status: 404 });
  const settings = await getSettings(database);

  if (intent.data === "cancel") {
    const form = formToObject(fd);
    await cancelSession(database, session.id, form.cancel_bookings === "on", creditSettings(settings));
    if (form.notify === "on" && session.booked > 0) {
      return redirectOk(`/admin/messages/new?type=session&ref=${session.id}&tpl=class_cancelled`, t.messages.afterCancel);
    }
    return redirectOk(`/admin/sessions/${session.id}`, t.status.session.cancelled);
  }
  if (intent.data === "reopen") {
    await reopenSession(database, session.id);
    return redirectOk(`/admin/sessions/${session.id}`, t.common.saved);
  }
  const p = parseForm(sessionSchema, fd);
  if (!p.ok) return data({ error: null, errors: p.errors }, { status: 400 });
  const starts = localToUtc(p.data.date, p.data.time, settings.timezone);
  const duration = p.data.duration_min ?? Math.round((Date.parse(session.ends_at) - Date.parse(session.starts_at)) / 60000);
  await updateSession(database, session.id, {
    starts_at: starts,
    ends_at: addMinutes(starts, duration),
    capacity: p.data.capacity,
    location: p.data.location,
    notes: p.data.notes,
  });
  return redirectOk(`/admin/sessions/${session.id}`, t.common.saved);
}

export default function SessionPage({ loaderData: d, actionData }: Route.ComponentProps) {
  const s = d.session;
  const active = d.bookings.filter((b) => b.status !== "cancelled");
  const cancelled = d.bookings.filter((b) => b.status === "cancelled");
  const isFull = s.booked >= s.capacity;
  const duration = Math.round((Date.parse(s.ends_at) - Date.parse(s.starts_at)) / 60000);
  const errs = (actionData?.errors ?? {}) as Record<string, string>;

  return (
    <>
      <PageHeader
        back={`/admin/calendar?week=${localDate(s.starts_at)}`}
        kicker={`${formatLocalDate(localDate(s.starts_at))} · ${localTime(s.starts_at)}–${localTime(s.ends_at)}`}
        title={s.type_name}
      />
      <div className="-mt-3 mb-6 flex flex-wrap items-center gap-3 text-sm">
        <span className="num text-2xl font-semibold text-chalk">
          {s.booked}/{s.capacity}
        </span>
        <span className="text-mute">{[s.location, t.kind[s.kind], s.recurring_rule_id ? t.session.created_recurring : t.session.oneOff].filter(Boolean).join(" · ")}</span>
        {s.status === "cancelled" && <Pill tone="bad">{t.status.session.cancelled}</Pill>}
      </div>

      {(s.booked > 0 || s.status === "cancelled") && (
        <Link
          to={`/admin/messages/new?type=session&ref=${s.id}${s.status === "cancelled" ? "&tpl=class_cancelled" : ""}`}
          className="btn mb-6 w-full"
        >
          {t.messages.notifyParticipants}
        </Link>
      )}

      {s.status === "cancelled" && (
        <Form method="post" className="mb-6 flex items-center justify-between gap-3 rounded-md border border-line p-4">
          <p className="text-sm">{t.session.cancelled}</p>
          <SubmitButton name="intent" value="reopen">
            {t.session.reopen}
          </SubmitButton>
        </Form>
      )}

      {s.status === "scheduled" && (
        <Section title={t.session.addBooking}>
          <AddBooking
            sessionId={s.id}
            sessionStart={s.starts_at}
            clients={d.clients}
            isFull={isFull}
            businessName={d.businessName}
            publicBase={d.publicBase}
          />
        </Section>
      )}

      <Section title={t.session.bookings}>
        {active.length === 0 ? (
          <Empty>{t.today.nobody}</Empty>
        ) : (
          <Panel>
            {active.map((b) => (
              <BookingLine key={b.id} b={b} sessionStart={s.starts_at} lateCancelHours={d.lateCancelHours} />
            ))}
          </Panel>
        )}
        {cancelled.length > 0 && (
          <Panel className="mt-2 opacity-70">
            {cancelled.map((b) => (
              <BookingLine key={b.id} b={b} sessionStart={s.starts_at} lateCancelHours={d.lateCancelHours} compact />
            ))}
          </Panel>
        )}
      </Section>

      {d.waitlist.length > 0 && (
        <Section title={t.session.waitlist}>
          <Panel>
            {d.waitlist.map((w, i) => (
              <WaitRow key={w.id} w={w} pos={i + 1} />
            ))}
          </Panel>
        </Section>
      )}

      {s.status === "scheduled" && (
        <Section title={t.common.edit}>
          <Form method="post" className="space-y-4 rounded-md bg-panel p-4">
            <FormError error={actionData?.error} />
            <input type="hidden" name="intent" value="update" />
            <input type="hidden" name="session_type_id" value={s.session_type_id} />
            <div className="grid grid-cols-2 gap-3">
              <Field label={t.session.date} error={errs.date}>
                <input type="date" name="date" className="field" defaultValue={localDate(s.starts_at)} required />
              </Field>
              <Field label={t.session.time} error={errs.time}>
                <input type="time" name="time" className="field" defaultValue={localTime(s.starts_at)} required />
              </Field>
              <Field label={t.schedule.duration} error={errs.duration_min}>
                <input type="number" inputMode="numeric" name="duration_min" className="field" defaultValue={duration} />
              </Field>
              <Field label={t.session.capacity} error={errs.capacity}>
                <input type="number" inputMode="numeric" name="capacity" className="field" defaultValue={s.capacity} min={1} required />
              </Field>
            </div>
            <Field label={t.session.location} error={errs.location}>
              <input name="location" className="field" defaultValue={s.location ?? ""} />
            </Field>
            <Field label={t.session.notes} error={errs.notes}>
              <textarea name="notes" className="field" defaultValue={s.notes ?? ""} />
            </Field>
            <SubmitButton primary>{t.common.save}</SubmitButton>
          </Form>
        </Section>
      )}

      {s.status === "scheduled" && (
        <Section title={t.session.cancelSession}>
          <Form method="post" className="rounded-md border border-line p-4">
            <input type="hidden" name="intent" value="cancel" />
            <Check name="cancel_bookings" label={t.session.cancelAllBookings} defaultChecked />
            {s.booked > 0 && <Check name="notify" label={`${t.messages.notifyParticipants} (WhatsApp)`} defaultChecked />}
            <SubmitButton danger confirm={t.common.confirm} className="mt-2">
              {t.session.cancelSession}
            </SubmitButton>
          </Form>
        </Section>
      )}
      <p className="text-xs text-mute">
        <Link to="/admin/schedule" className="underline">
          {t.calendar.schedule}
        </Link>
      </p>
    </>
  );
}

function WaitRow({ w, pos }: { w: { id: string; client_id: string; full_name: string; promoted: number }; pos: number }) {
  const f = useFetcher();
  if (f.formData) return null;
  return (
    <div className="flex min-h-[52px] items-center gap-3 px-4 py-2">
      <span className="num w-6 text-mute">{pos}</span>
      <Link to={`/admin/clients/${w.client_id}`} className="min-w-0 flex-1 truncate font-medium text-chalk">
        {w.full_name}
      </Link>
      {w.promoted ? <Pill tone="good">{t.session.promoted}</Pill> : null}
      <f.Form method="post" action="/admin/actions/booking">
        <input type="hidden" name="intent" value="unwaitlist" />
        <input type="hidden" name="waitlist_id" value={w.id} />
        <button className="btn btn-quiet !px-3 text-xs">{t.session.remove}</button>
      </f.Form>
    </div>
  );
}
