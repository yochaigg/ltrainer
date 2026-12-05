import { useMemo, useState } from "react";
import { data, Form, useSubmit } from "react-router";
import { z } from "zod";
import {
  Check,
  Empty,
  Field,
  FormError,
  PageHeader,
  Panel,
  Pill,
  Section,
  SubmitButton,
} from "~/components/ui";
import { listClients } from "~/lib/db/clients";
import { env } from "cloudflare:workers";
import { deliverPending } from "~/lib/db/delivery";
import {
  createNotification,
  resolveAudience,
  type Audience,
} from "~/lib/db/messages";
import { senders } from "~/lib/senders.server";
import { listSessionsBetween } from "~/lib/db/sessions";
import { getSettings } from "~/lib/db/settings";
import { db, redirectOk } from "~/lib/env.server";
import { formatPhone } from "~/lib/format";
import { es, t } from "~/lib/i18n";
import {
  AUDIENCES,
  missingPlaceholders,
  PLACEHOLDERS,
  renderTemplate,
  TEMPLATES,
  type AudienceType,
} from "~/lib/messages";
import {
  addDays,
  formatLocalDate,
  isLocalDate,
  localDate,
  localDayRangeUtc,
  localTime,
  todayLocal,
} from "~/lib/time";
import type { Route } from "./+types/message-new";

export const meta = () => [{ title: `${t.messages.new} · Ltrainer` }];

const audienceSchema = z.object({
  type: z.enum(AUDIENCES as [AudienceType, ...AudienceType[]]).catch("session"),
  ref: z
    .string()
    .trim()
    .max(64)
    .optional()
    .transform((s) => s || null),
  wl: z
    .string()
    .optional()
    .transform((v) => v === "1" || v === "on"),
});

function readAudience(params: URLSearchParams | FormData): Audience {
  const a = audienceSchema.parse({
    type: params.get("type") ?? undefined,
    ref: (params.get("ref") as string) ?? undefined,
    wl: (params.get("wl") as string) ?? undefined,
  });
  return { type: a.type, ref: a.ref, includeWaitlist: a.wl };
}

export async function loader({ request }: Route.LoaderArgs) {
  const database = db();
  const settings = await getSettings(database);
  const url = new URL(request.url);
  const today = todayLocal(new Date(), settings.timezone);
  let audience = readAudience(url.searchParams);
  if (audience.type === "day" && !(audience.ref && isLocalDate(audience.ref)))
    audience = { ...audience, ref: today };
  const range = localDayRangeUtc(
    addDays(today, -2),
    addDays(today, 15),
    settings.timezone,
  );
  const [sessions, clients, resolved] = await Promise.all([
    listSessionsBetween(database, range.start, range.end),
    listClients(database, { status: "all" }),
    audience.ref || !["session", "client"].includes(audience.type)
      ? resolveAudience(database, audience, {
          businessName: settings.business_name,
          tz: settings.timezone,
        })
      : Promise.resolve({ label: "", recipients: [] }),
  ]);
  const tplId = url.searchParams.get("tpl");
  return {
    audience,
    today,
    sessions: sessions.map((s) => ({
      id: s.id,
      label: `${formatLocalDate(localDate(s.starts_at))} · ${localTime(s.starts_at)} · ${s.type_name} (${s.booked})${s.status === "cancelled" ? " ✕" : ""}`,
    })),
    clients: clients
      .filter((c) => c.status !== "archived")
      .map((c) => ({ id: c.id, full_name: c.full_name })),
    label: resolved.label,
    recipients: resolved.recipients,
    template: TEMPLATES.find((x) => x.id === tplId) ?? null,
    emailReady: !!senders(env, settings).email,
    defaultSubject: renderTemplate(es.reminders.subjectDefault, {
      negocio: settings.business_name,
    }),
  };
}

export async function action({ request }: Route.ActionArgs) {
  const database = db();
  const fd = await request.formData();
  const audience = readAudience(fd);
  const body = z.string().trim().min(2).max(2000).safeParse(fd.get("body"));
  if (!body.success) return data({ error: t.errors.required }, { status: 400 });
  const settings = await getSettings(database);
  const x = senders(env, settings);
  const viaWa = fd.get("via_whatsapp") === "on";
  const viaEmail = fd.get("via_email") === "on" && !!x.email;
  if (!viaWa && !viaEmail)
    return data({ error: t.messages.pickChannel }, { status: 400 });
  const subject = z
    .string()
    .trim()
    .min(1)
    .max(150)
    .safeParse(fd.get("subject"));
  const r = await resolveAudience(database, audience, {
    businessName: settings.business_name,
    tz: settings.timezone,
  });
  if (r.recipients.length === 0)
    return data({ error: t.messages.nobody }, { status: 400 });
  const id = await createNotification(database, {
    channel: "whatsapp_link",
    audience,
    label: r.label,
    template: body.data,
    recipients: r.recipients,
    whatsapp: viaWa,
    email: viaEmail,
    subject: viaEmail
      ? subject.success
        ? subject.data
        : renderTemplate(es.reminders.subjectDefault, {
            negocio: settings.business_name,
          })
      : null,
  });
  let msg = t.messages.recipients(r.recipients.length);
  if (viaEmail) {
    // Send emails right away (the cron picks up any leftovers within 15 minutes).
    const out = await deliverPending(
      database,
      { email: x.email, whatsapp: null },
      { notificationId: id },
    );
    msg += ` · ${t.messages.emailedNow(out.emailed)}`;
  }
  return redirectOk(`/admin/messages/${id}`, msg);
}

export default function NewMessage({
  loaderData: d,
  actionData,
}: Route.ComponentProps) {
  const submit = useSubmit();
  const a = d.audience;
  const [body, setBody] = useState(d.template?.body ?? defaultBody(a.type));
  const [viaWa, setViaWa] = useState(true);
  const [viaEmail, setViaEmail] = useState(d.emailReady);
  const missing = missingPlaceholders(body, a.type);
  const reachable = (r: (typeof d.recipients)[number]) =>
    (viaWa && !!r.phone) || (viaEmail && !!r.email);
  const reached = d.recipients.filter(reachable);
  const preview = useMemo(
    () => (d.recipients[0] ? renderTemplate(body, d.recipients[0].vars) : ""),
    [body, d.recipients],
  );
  const needsRef = a.type === "session" || a.type === "client";

  return (
    <>
      <PageHeader back="/admin/messages" title={t.messages.new} />

      {/* Who: GET form, updates the URL and the recipient list */}
      <Form
        method="get"
        replace
        preventScrollReset
        onChange={(e) =>
          submit(e.currentTarget, { replace: true, preventScrollReset: true })
        }
      >
        {d.template && <input type="hidden" name="tpl" value={d.template.id} />}
        <Section title={t.messages.to}>
          <div className="flex flex-wrap gap-1.5">
            {AUDIENCES.map((x) => (
              <label
                key={x}
                className={`btn cursor-pointer !min-h-[40px] text-sm ${a.type === x ? "btn-on" : ""}`}
              >
                <input
                  type="radio"
                  name="type"
                  value={x}
                  defaultChecked={a.type === x}
                  className="sr-only"
                />
                {t.messages.audience[x]}
              </label>
            ))}
          </div>
          <div className="mt-3">
            {a.type === "session" && (
              <>
                <Field label={t.messages.pickSession}>
                  <select
                    name="ref"
                    className="field"
                    defaultValue={a.ref ?? ""}
                    key={`s-${a.ref}`}
                  >
                    <option value="">—</option>
                    {d.sessions.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </Field>
                <Check
                  name="wl"
                  label={t.messages.includeWaitlist}
                  defaultChecked={a.includeWaitlist}
                />
              </>
            )}
            {a.type === "client" && (
              <Field label={t.messages.pickClient}>
                <select
                  name="ref"
                  className="field"
                  defaultValue={a.ref ?? ""}
                  key={`c-${a.ref}`}
                >
                  <option value="">—</option>
                  {d.clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.full_name}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            {a.type === "day" && (
              <Field label={t.messages.pickDay}>
                <input
                  type="date"
                  name="ref"
                  className="field"
                  defaultValue={a.ref ?? d.today}
                  key={`d-${a.ref}`}
                />
              </Field>
            )}
            {a.type === "status" && (
              <Field label={t.messages.pickStatus}>
                <select
                  name="ref"
                  className="field"
                  defaultValue={a.ref ?? "active"}
                  key={`st-${a.ref}`}
                >
                  {(["active", "lead", "paused", "archived"] as const).map(
                    (s) => (
                      <option key={s} value={s}>
                        {t.status.client[s]}
                      </option>
                    ),
                  )}
                </select>
              </Field>
            )}
          </div>
        </Section>
      </Form>

      {(!needsRef || a.ref) && (
        <Section
          title={t.messages.recipients(d.recipients.length)}
          aside={
            d.recipients.length - reached.length > 0 ? (
              <Pill tone="warn">
                {t.messages.unreachable(d.recipients.length - reached.length)}
              </Pill>
            ) : undefined
          }
        >
          {d.recipients.length === 0 ? (
            <Empty>{t.messages.nobody}</Empty>
          ) : (
            <p className="text-sm leading-relaxed text-soft">
              {d.recipients.map((r, i) => (
                <span
                  key={r.client_id}
                  className={reachable(r) ? "" : "text-mute line-through"}
                >
                  {r.full_name}
                  {i < d.recipients.length - 1 ? ", " : ""}
                </span>
              ))}
            </p>
          )}
        </Section>
      )}

      {/* What: POST form */}
      <Form method="post" className="space-y-4">
        <FormError error={actionData?.error} />
        <input type="hidden" name="type" value={a.type} />
        <input type="hidden" name="ref" value={a.ref ?? ""} />
        <input type="hidden" name="wl" value={a.includeWaitlist ? "1" : ""} />
        <Field label={t.messages.template}>
          <select
            className="field"
            defaultValue={d.template?.id ?? ""}
            onChange={(e) => {
              const tpl = TEMPLATES.find((x) => x.id === e.target.value);
              if (tpl) setBody(tpl.body);
            }}
          >
            <option value="">—</option>
            {TEMPLATES.map((tpl) => (
              <option key={tpl.id} value={tpl.id}>
                {tpl.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t.messages.body}>
          <textarea
            name="body"
            className="field !min-h-[140px]"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            maxLength={2000}
            required
            lang="es"
          />
        </Field>
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-mute">
          <span>{t.messages.placeholdersHelp}</span>
          {PLACEHOLDERS.map((p) => (
            <button
              key={p}
              type="button"
              className="rounded border border-line px-2 py-1 font-mono text-soft"
              onClick={() => setBody((b) => `${b}{${p}}`)}
            >
              {`{${p}}`}
            </button>
          ))}
        </div>
        {missing.length > 0 && (
          <p className="text-sm text-warn">
            {t.messages.missing(missing.map((m) => `{${m}}`).join(", "))}
          </p>
        )}
        {preview && (
          <div>
            <p className="label mb-1.5">
              {t.messages.preview} · {d.recipients[0].full_name}
              {d.recipients[0].phone
                ? ` · ${formatPhone(d.recipients[0].phone)}`
                : ""}
            </p>
            <Panel>
              <p
                className="px-4 py-3 text-sm whitespace-pre-wrap text-chalk"
                lang="es"
              >
                {preview}
              </p>
            </Panel>
          </div>
        )}
        <fieldset>
          <legend className="label mb-1.5">{t.messages.via}</legend>
          <div className="hair rounded-md bg-panel px-4 py-1">
            <label className="flex min-h-[48px] cursor-pointer items-start gap-3 py-2">
              <input
                type="checkbox"
                name="via_whatsapp"
                checked={viaWa}
                onChange={(e) => setViaWa(e.target.checked)}
                className="mt-0.5 size-6 shrink-0 accent-[#f3f3f0]"
              />
              <span>
                <span className="block text-sm font-medium text-chalk">
                  {t.messages.viaWhatsapp}
                </span>
                <span className="mt-0.5 block text-xs text-mute">
                  {t.messages.viaWhatsappHelp}
                </span>
              </span>
            </label>
            <label
              className={`flex min-h-[48px] items-start gap-3 py-2 ${d.emailReady ? "cursor-pointer" : "opacity-60"}`}
            >
              <input
                type="checkbox"
                name="via_email"
                checked={viaEmail}
                disabled={!d.emailReady}
                onChange={(e) => setViaEmail(e.target.checked)}
                className="mt-0.5 size-6 shrink-0 accent-[#f3f3f0]"
              />
              <span>
                <span className="block text-sm font-medium text-chalk">
                  {t.messages.viaEmail}
                </span>
                <span className="mt-0.5 block text-xs text-mute">
                  {d.emailReady ? t.messages.viaEmailHelp : t.messages.emailOff}
                </span>
              </span>
            </label>
          </div>
        </fieldset>
        {viaEmail && (
          <Field label={t.messages.subject}>
            <input
              name="subject"
              className="field"
              defaultValue={d.defaultSubject}
              maxLength={150}
              lang="es"
            />
          </Field>
        )}
        <SubmitButton primary className="w-full">
          {t.messages.create} · {reached.length}
        </SubmitButton>
      </Form>
    </>
  );
}

function defaultBody(type: AudienceType): string {
  return (
    TEMPLATES.find((x) => x.audience === type) ??
    TEMPLATES[TEMPLATES.length - 1]
  ).body;
}
