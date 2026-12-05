import { data, Form } from "react-router";
import { env } from "cloudflare:workers";
import {
  Check,
  Field,
  PageHeader,
  Pill,
  Section,
  SubmitButton,
} from "~/components/ui";
import { lastReminderRun } from "~/lib/db/reminders";
import { getSettings } from "~/lib/db/settings";
import { connectionStatus } from "~/lib/senders.server";
import { formatDateTime } from "~/lib/time";
import { tx, stmt } from "~/lib/db";
import { db, redirectOk } from "~/lib/env.server";
import { t } from "~/lib/i18n";
import { parseForm, settingsSchema } from "~/lib/validation";
import type { Route } from "./+types/settings";

export const meta = () => [{ title: `${t.settings.title} · Ltrainer` }];

export async function loader({ request }: Route.LoaderArgs) {
  const database = db();
  const settings = await getSettings(database);
  const email =
    env.ENVIRONMENT === "development" ? "dev (local)" : ((env as unknown as { ADMIN_EMAIL?: string }).ADMIN_EMAIL ?? "");
  const last = await lastReminderRun(database);
  const clock = await env.SCHEDULER.get(env.SCHEDULER.idFromName("main"))
    .status()
    .catch(() => null);
  return {
    settings,
    email,
    conn: connectionStatus(env, settings),
    lastReminder: last?.created_at ?? null,
    clock,
  };
}

export async function action({ request }: Route.ActionArgs) {
  const database = db();
  const fd = await request.formData();
  if (fd.get("intent") === "run_jobs") {
    const stub = env.SCHEDULER.get(env.SCHEDULER.idFromName("main"));
    await stub.ensure();
    await stub.tick(new Date());
    return redirectOk("/admin/settings", t.settings.ranNow);
  }
  const p = parseForm(settingsSchema, fd);
  if (!p.ok) return data({ errors: p.errors }, { status: 400 });
  const v = p.data;
  const sql =
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value";
  await tx(database, [
    stmt(database, sql, "business_name", v.business_name),
    stmt(database, sql, "late_cancel_hours", String(v.late_cancel_hours)),
    stmt(
      database,
      sql,
      "no_show_uses_credit",
      v.no_show_uses_credit ? "1" : "0",
    ),
    stmt(database, sql, "default_alert_days", String(v.default_alert_days)),
    stmt(database, sql, "trial_enabled", v.trial_enabled ? "1" : "0"),
    stmt(database, sql, "bank_details", v.bank_details ?? ""),
    stmt(database, sql, "public_base_url", v.public_base_url),
    stmt(
      database,
      sql,
      "reminder_day_before",
      v.reminder_day_before ? "1" : "0",
    ),
    stmt(database, sql, "reminder_day_before_time", v.reminder_day_before_time),
    stmt(
      database,
      sql,
      "reminder_hours_before",
      String(v.reminder_hours_before),
    ),
    stmt(database, sql, "renewal_nudge", v.renewal_nudge ? "1" : "0"),
    stmt(database, sql, "reminder_email", v.reminder_email ? "1" : "0"),
    stmt(database, sql, "reminder_whatsapp", v.reminder_whatsapp ? "1" : "0"),
    stmt(database, sql, "email_from", v.email_from),
    stmt(database, sql, "email_reply_to", v.email_reply_to),
    stmt(database, sql, "wa_template_day_before", v.wa_template_day_before),
    stmt(database, sql, "wa_template_hours_before", v.wa_template_hours_before),
    stmt(database, sql, "wa_template_renewal", v.wa_template_renewal),
    stmt(database, sql, "wa_template_language", v.wa_template_language),
  ]);
  return redirectOk("/admin/settings", t.common.saved);
}

export default function Settings({
  loaderData: d,
  actionData,
}: Route.ComponentProps) {
  const s = d.settings;
  const e = (actionData?.errors ?? {}) as Record<string, string>;
  return (
    <>
      <PageHeader title={t.settings.title} />
      <Form method="post">
        <Section title={t.settings.general}>
          <div className="space-y-5">
            <Field label={t.settings.businessName} error={e.business_name}>
              <input
                name="business_name"
                className="field"
                defaultValue={s.business_name}
                required
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field
                label={t.settings.lateCancelHours}
                error={e.late_cancel_hours}
                help={t.settings.lateCancelHelp}
              >
                <input
                  name="late_cancel_hours"
                  type="number"
                  inputMode="numeric"
                  className="field num"
                  defaultValue={s.late_cancel_hours}
                  min={0}
                  required
                />
              </Field>
              <Field
                label={t.settings.defaultAlertDays}
                error={e.default_alert_days}
              >
                <input
                  name="default_alert_days"
                  type="number"
                  inputMode="numeric"
                  className="field num"
                  defaultValue={s.default_alert_days}
                  min={1}
                  required
                />
              </Field>
            </div>
            <div className="rounded-md bg-panel px-4 py-1">
              <Check
                name="no_show_uses_credit"
                label={t.settings.noShowUsesCredit}
                defaultChecked={s.no_show_uses_credit}
              />
              <Check
                name="trial_enabled"
                label={t.settings.trialEnabled}
                help={t.settings.trialHelp}
                defaultChecked={s.trial_enabled}
              />
            </div>
            <Field label={t.settings.bankDetails} error={e.bank_details}>
              <textarea
                name="bank_details"
                className="field"
                defaultValue={s.bank_details}
                placeholder="BROU · Caja de ahorro · 000000000-00000"
              />
            </Field>
            <Field
              label={t.settings.publicUrl}
              error={e.public_base_url}
              help={t.settings.publicUrlHelp}
            >
              <input
                name="public_base_url"
                type="url"
                className="field"
                defaultValue={s.public_base_url}
                placeholder="https://ltrainer.example.workers.dev"
              />
            </Field>
          </div>
        </Section>

        <Section title={t.settings.reminders}>
          <p className="-mt-1 mb-3 text-sm text-soft">
            {t.settings.remindersHelp}
          </p>
          <div className="space-y-4">
            <div className="hair rounded-md bg-panel px-4 py-1">
              <Check
                name="reminder_day_before"
                label={t.settings.dayBefore}
                defaultChecked={s.reminder_day_before}
              />
              <Check
                name="renewal_nudge"
                label={t.settings.renewalNudge}
                help={t.settings.renewalHelp}
                defaultChecked={s.renewal_nudge}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field
                label={t.settings.dayBeforeTime}
                error={e.reminder_day_before_time}
              >
                <input
                  name="reminder_day_before_time"
                  type="time"
                  className="field num"
                  defaultValue={s.reminder_day_before_time}
                  required
                />
              </Field>
              <Field
                label={t.settings.hoursBefore}
                error={e.reminder_hours_before}
                help={t.settings.hoursBeforeHelp}
              >
                <input
                  name="reminder_hours_before"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={12}
                  className="field num"
                  defaultValue={s.reminder_hours_before}
                  required
                />
              </Field>
            </div>
            <div className="hair rounded-md bg-panel px-4 py-1">
              <Check
                name="reminder_email"
                label={t.settings.byEmail}
                defaultChecked={s.reminder_email}
              />
              <Check
                name="reminder_whatsapp"
                label={t.settings.byWhatsapp}
                help={t.settings.byWhatsappHelp}
                defaultChecked={s.reminder_whatsapp}
              />
            </div>
            <div className="flex min-h-[44px] items-center justify-between gap-3 text-xs text-mute">
              <span>
                {t.settings.lastCheck}: {d.clock?.lastRun ? formatDateTime(d.clock.lastRun) : "—"}
                <br />
                {t.settings.nextCheck}: {d.clock?.nextRun ? formatDateTime(d.clock.nextRun) : "—"}
              </span>
              <button form="run-jobs" className="btn !px-3 text-xs">
                {t.settings.runNow}
              </button>
            </div>
            {d.lastReminder && (
              <p className="text-xs text-mute">
                {t.settings.lastRun}: {formatDateTime(d.lastReminder)}
              </p>
            )}
          </div>
        </Section>

        <Section title={t.settings.channels}>
          <div className="space-y-4">
            <div className="flex min-h-[44px] items-center justify-between gap-3">
              <span className="font-medium text-chalk">{t.settings.email}</span>
              {d.conn.emailBinding && d.conn.emailFrom ? (
                <Pill tone="good">{t.settings.connected}</Pill>
              ) : d.conn.emailBinding ? (
                <Pill tone="warn">{t.settings.missingFrom}</Pill>
              ) : (
                <Pill>{t.settings.notConnected}</Pill>
              )}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                label={t.settings.emailFrom}
                error={e.email_from}
                help={t.settings.emailFromHelp}
              >
                <input
                  name="email_from"
                  type="email"
                  className="field"
                  defaultValue={s.email_from}
                  placeholder="hola@tudominio.uy"
                />
              </Field>
              <Field
                label={t.settings.emailReplyTo}
                error={e.email_reply_to}
                help={t.settings.emailReplyToHelp}
              >
                <input
                  name="email_reply_to"
                  type="email"
                  className="field"
                  defaultValue={s.email_reply_to}
                />
              </Field>
            </div>
            <div className="flex min-h-[44px] items-center justify-between gap-3 border-t border-line pt-4">
              <span className="font-medium text-chalk">
                {t.settings.whatsappApi}
              </span>
              <Pill tone={d.conn.whatsappApi ? "good" : "mute"}>
                {d.conn.whatsappApi
                  ? t.settings.connected
                  : t.settings.notConnected}
              </Pill>
            </div>
            <details
              className="rounded-md bg-panel px-4 py-1"
              open={d.conn.whatsappApi}
            >
              <summary className="flex min-h-[48px] cursor-pointer items-center text-sm text-soft">
                {t.settings.waTemplates}
              </summary>
              <p className="mb-3 text-xs text-mute">
                {t.settings.waTemplatesHelp}
              </p>
              <div className="grid grid-cols-2 gap-3 pb-4">
                <Field
                  label={t.settings.waDayBefore}
                  error={e.wa_template_day_before}
                >
                  <input
                    name="wa_template_day_before"
                    className="field"
                    defaultValue={s.wa_template_day_before}
                    placeholder="recordatorio_manana"
                  />
                </Field>
                <Field
                  label={t.settings.waHoursBefore}
                  error={e.wa_template_hours_before}
                >
                  <input
                    name="wa_template_hours_before"
                    className="field"
                    defaultValue={s.wa_template_hours_before}
                    placeholder="recordatorio_hoy"
                  />
                </Field>
                <Field
                  label={t.settings.waRenewal}
                  error={e.wa_template_renewal}
                >
                  <input
                    name="wa_template_renewal"
                    className="field"
                    defaultValue={s.wa_template_renewal}
                    placeholder="renovar_pack"
                  />
                </Field>
                <Field
                  label={t.settings.waLanguage}
                  error={e.wa_template_language}
                >
                  <input
                    name="wa_template_language"
                    className="field"
                    defaultValue={s.wa_template_language}
                    required
                  />
                </Field>
              </div>
            </details>
            <p className="text-xs text-mute">{t.settings.seeReadme}</p>
          </div>
        </Section>

        <SubmitButton primary className="w-full">
          {t.common.save}
        </SubmitButton>
      </Form>
      <Form method="post" id="run-jobs">
        <input type="hidden" name="intent" value="run_jobs" />
      </Form>
      <div className="mt-8 flex items-center justify-between gap-3">
        <p className="text-xs text-mute">
          {t.settings.access} {d.email || "—"} · {s.timezone}
        </p>
        <Form method="post" action="/logout" reloadDocument>
          <button className="btn btn-quiet !px-3 text-xs">{t.login.logout}</button>
        </Form>
      </div>
    </>
  );
}
