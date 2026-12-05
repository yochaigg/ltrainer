import { data, Form, Link } from "react-router";
import { Empty, Field, PageHeader, SubmitButton } from "~/components/ui";
import { createSession, getSessionType, listSessionTypes } from "~/lib/db/sessions";
import { getSettings } from "~/lib/db/settings";
import { db, redirectOk } from "~/lib/env.server";
import { t } from "~/lib/i18n";
import { addMinutes, isLocalDate, localToUtc, todayLocal } from "~/lib/time";
import { parseForm, sessionSchema } from "~/lib/validation";
import type { Route } from "./+types/session-new";

export const meta = () => [{ title: `${t.calendar.newSession} · Ltrainer` }];

export async function loader({ request }: Route.LoaderArgs) {
  const types = await listSessionTypes(db(), { activeOnly: true });
  const date = new URL(request.url).searchParams.get("date");
  return { types, date: date && isLocalDate(date) ? date : todayLocal() };
}

export async function action({ request }: Route.ActionArgs) {
  const database = db();
  const p = parseForm(sessionSchema, await request.formData());
  if (!p.ok) return data({ errors: p.errors }, { status: 400 });
  const type = await getSessionType(database, p.data.session_type_id);
  if (!type) return data({ errors: { session_type_id: t.errors.invalid } }, { status: 400 });
  const settings = await getSettings(database);
  const starts = localToUtc(p.data.date, p.data.time, settings.timezone);
  const id = await createSession(database, {
    session_type_id: type.id,
    starts_at: starts,
    ends_at: addMinutes(starts, p.data.duration_min ?? type.duration_min),
    capacity: p.data.capacity,
    location: p.data.location,
    notes: p.data.notes,
  });
  return redirectOk(`/admin/sessions/${id}`, t.session.created);
}

export default function NewSession({ loaderData: d, actionData }: Route.ComponentProps) {
  const errs = (actionData?.errors ?? {}) as Record<string, string>;
  if (d.types.length === 0)
    return (
      <>
        <PageHeader back="/admin/calendar" title={t.calendar.newSession} />
        <Empty>
          {t.schedule.noTypes}{" "}
          <Link to="/admin/schedule" className="text-chalk underline">
            {t.schedule.newType}
          </Link>
        </Empty>
      </>
    );
  return (
    <>
      <PageHeader back="/admin/calendar" title={t.calendar.newSession} />
      <Form method="post" className="space-y-4">
        <Field label={t.session.type} error={errs.session_type_id}>
          <select
            name="session_type_id"
            className="field"
            required
            onChange={(e) => {
              const ty = d.types.find((x) => x.id === e.target.value);
              const cap = e.currentTarget.form?.elements.namedItem("capacity") as HTMLInputElement | null;
              const dur = e.currentTarget.form?.elements.namedItem("duration_min") as HTMLInputElement | null;
              if (ty && cap) cap.value = String(ty.default_capacity);
              if (ty && dur) dur.value = String(ty.duration_min);
            }}
          >
            {d.types.map((ty) => (
              <option key={ty.id} value={ty.id}>
                {ty.name} · {t.kind[ty.kind]}
              </option>
            ))}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t.session.date} error={errs.date}>
            <input type="date" name="date" className="field" defaultValue={d.date} required />
          </Field>
          <Field label={t.session.time} error={errs.time}>
            <input type="time" name="time" className="field" defaultValue="08:00" required />
          </Field>
          <Field label={t.schedule.duration} error={errs.duration_min}>
            <input type="number" inputMode="numeric" name="duration_min" className="field" defaultValue={d.types[0].duration_min} />
          </Field>
          <Field label={t.session.capacity} error={errs.capacity}>
            <input type="number" inputMode="numeric" name="capacity" className="field" defaultValue={d.types[0].default_capacity} min={1} required />
          </Field>
        </div>
        <Field label={t.session.location} error={errs.location}>
          <input name="location" className="field" />
        </Field>
        <Field label={t.session.notes} error={errs.notes}>
          <textarea name="notes" className="field" />
        </Field>
        <SubmitButton primary className="w-full">
          {t.common.save}
        </SubmitButton>
      </Form>
    </>
  );
}
