import { data, Form } from "react-router";
import { Field, FormError, PageHeader, SubmitButton } from "~/components/ui";
import { createClient, findClientByPhone, getClient, updateClient } from "~/lib/db/clients";
import { getSettings } from "~/lib/db/settings";
import { db, redirectOk } from "~/lib/env.server";
import { formatPhone } from "~/lib/format";
import { t } from "~/lib/i18n";
import { clientSchema, parseForm } from "~/lib/validation";
import type { Route } from "./+types/client-form";

export const meta = () => [{ title: `${t.clients.title} · Ltrainer` }];

export async function loader({ params }: Route.LoaderArgs) {
  const database = db();
  const settings = await getSettings(database);
  if (!params.id) return { client: null, defaultAlertDays: settings.default_alert_days };
  const client = await getClient(database, params.id);
  if (!client) throw data(t.common.notFound, { status: 404 });
  return { client, defaultAlertDays: settings.default_alert_days };
}

export async function action({ request, params }: Route.ActionArgs) {
  const database = db();
  const p = parseForm(clientSchema, await request.formData());
  if (!p.ok) return data({ errors: p.errors, error: null }, { status: 400 });
  if (p.data.phone) {
    const other = await findClientByPhone(database, p.data.phone);
    if (other && other.id !== params.id) return data({ errors: { phone: t.clients.duplicatePhone }, error: null }, { status: 400 });
  }
  if (params.id) {
    await updateClient(database, params.id, p.data);
    return redirectOk(`/admin/clients/${params.id}`, t.common.saved);
  }
  const id = await createClient(database, p.data);
  return redirectOk(`/admin/clients/${id}`, t.common.saved);
}

export default function ClientForm({ loaderData: d, actionData }: Route.ComponentProps) {
  const c = d.client;
  const e = (actionData?.errors ?? {}) as Record<string, string>;
  return (
    <>
      <PageHeader back={c ? `/admin/clients/${c.id}` : "/admin/clients"} title={c ? c.full_name : t.clients.new} />
      <Form method="post" className="space-y-4">
        <FormError error={actionData?.error} />
        <Field label={t.clients.fullName} error={e.full_name}>
          <input name="full_name" className="field" defaultValue={c?.full_name} required autoComplete="off" />
        </Field>
        <Field label={t.clients.phone} error={e.phone} help={t.clients.phoneHelp}>
          <input name="phone" type="tel" inputMode="tel" className="field" defaultValue={formatPhone(c?.phone)} placeholder="099 123 456" />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t.clients.email} error={e.email}>
            <input name="email" type="email" inputMode="email" className="field" defaultValue={c?.email ?? ""} />
          </Field>
          <Field label={t.clients.instagram} error={e.instagram_handle}>
            <input name="instagram_handle" className="field" defaultValue={c?.instagram_handle ? `@${c.instagram_handle}` : ""} placeholder="@usuario" />
          </Field>
        </div>
        <Field label={t.clients.goals} error={e.goals}>
          <textarea name="goals" className="field" defaultValue={c?.goals ?? ""} />
        </Field>
        <Field label={t.clients.injuries} error={e.injuries}>
          <textarea name="injuries" className="field" defaultValue={c?.injuries ?? ""} />
        </Field>
        <Field label={t.clients.notes} error={e.notes}>
          <textarea name="notes" className="field" defaultValue={c?.notes ?? ""} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t.clients.status} error={e.status}>
            <select name="status" className="field" defaultValue={c?.status ?? "active"}>
              {(["active", "lead", "paused", "archived"] as const).map((s) => (
                <option key={s} value={s}>
                  {t.status.client[s]}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t.clients.alertDays} error={e.alert_days}>
            <input name="alert_days" type="number" inputMode="numeric" className="field" defaultValue={c?.alert_days ?? d.defaultAlertDays} min={1} required />
          </Field>
        </div>
        <SubmitButton primary className="w-full">
          {t.common.save}
        </SubmitButton>
      </Form>
    </>
  );
}
