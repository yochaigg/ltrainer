import { data, Form } from "react-router";
import { env } from "cloudflare:workers";
import { Check, Field, PageHeader, SubmitButton } from "~/components/ui";
import { getSettings } from "~/lib/db/settings";
import { tx, stmt } from "~/lib/db";
import { db, redirectOk } from "~/lib/env.server";
import { t } from "~/lib/i18n";
import { parseForm, settingsSchema } from "~/lib/validation";
import type { Route } from "./+types/settings";

export const meta = () => [{ title: `${t.settings.title} · Ltrainer` }];

export async function loader({ request }: Route.LoaderArgs) {
  const settings = await getSettings(db());
  const email = env.ENVIRONMENT === "development" ? "dev (local)" : (request.headers.get("Cf-Access-Authenticated-User-Email") ?? "");
  return { settings, email };
}

export async function action({ request }: Route.ActionArgs) {
  const database = db();
  const p = parseForm(settingsSchema, await request.formData());
  if (!p.ok) return data({ errors: p.errors }, { status: 400 });
  const v = p.data;
  const sql = "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value";
  await tx(database, [
    stmt(database, sql, "business_name", v.business_name),
    stmt(database, sql, "late_cancel_hours", String(v.late_cancel_hours)),
    stmt(database, sql, "no_show_uses_credit", v.no_show_uses_credit ? "1" : "0"),
    stmt(database, sql, "default_alert_days", String(v.default_alert_days)),
    stmt(database, sql, "trial_enabled", v.trial_enabled ? "1" : "0"),
    stmt(database, sql, "bank_details", v.bank_details ?? ""),
    stmt(database, sql, "public_base_url", v.public_base_url),
  ]);
  return redirectOk("/admin/settings", t.common.saved);
}

export default function Settings({ loaderData: d, actionData }: Route.ComponentProps) {
  const s = d.settings;
  const e = (actionData?.errors ?? {}) as Record<string, string>;
  return (
    <>
      <PageHeader title={t.settings.title} />
      <Form method="post" className="space-y-5">
        <Field label={t.settings.businessName} error={e.business_name}>
          <input name="business_name" className="field" defaultValue={s.business_name} required />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t.settings.lateCancelHours} error={e.late_cancel_hours} help={t.settings.lateCancelHelp}>
            <input name="late_cancel_hours" type="number" inputMode="numeric" className="field num" defaultValue={s.late_cancel_hours} min={0} required />
          </Field>
          <Field label={t.settings.defaultAlertDays} error={e.default_alert_days}>
            <input name="default_alert_days" type="number" inputMode="numeric" className="field num" defaultValue={s.default_alert_days} min={1} required />
          </Field>
        </div>
        <div className="rounded-md bg-panel px-4 py-1">
          <Check name="no_show_uses_credit" label={t.settings.noShowUsesCredit} defaultChecked={s.no_show_uses_credit} />
          <Check name="trial_enabled" label={t.settings.trialEnabled} help={t.settings.trialHelp} defaultChecked={s.trial_enabled} />
        </div>
        <Field label={t.settings.bankDetails} error={e.bank_details}>
          <textarea name="bank_details" className="field" defaultValue={s.bank_details} placeholder="BROU · Caja de ahorro · 000000000-00000" />
        </Field>
        <Field label={t.settings.publicUrl} error={e.public_base_url} help={t.settings.publicUrlHelp}>
          <input name="public_base_url" type="url" className="field" defaultValue={s.public_base_url} placeholder="https://ltrainer.example.workers.dev" />
        </Field>
        <SubmitButton primary className="w-full">
          {t.common.save}
        </SubmitButton>
      </Form>
      <p className="mt-8 text-xs text-mute">
        {t.settings.access} {d.email || "—"} · {s.timezone}
      </p>
    </>
  );
}
