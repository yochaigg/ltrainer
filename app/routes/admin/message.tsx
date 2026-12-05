import { data, Form, Link, useFetcher } from "react-router";
import { z } from "zod";
import { CopyButton, PageHeader, Panel, Pill } from "~/components/ui";
import { env } from "cloudflare:workers";
import { deliverPending } from "~/lib/db/delivery";
import { run } from "~/lib/db";
import { getNotification, setRecipientStatus } from "~/lib/db/messages";
import { getSettings } from "~/lib/db/settings";
import { db, redirectOk } from "~/lib/env.server";
import { senders } from "~/lib/senders.server";
import { formatPhone, whatsappLink } from "~/lib/format";
import { t } from "~/lib/i18n";
import { formatDateTime } from "~/lib/time";
import type { Route } from "./+types/message";

export const meta = () => [{ title: `${t.messages.title} · Ltrainer` }];

export async function loader({ params }: Route.LoaderArgs) {
  const n = await getNotification(db(), params.id);
  if (!n) throw data(t.common.notFound, { status: 404 });
  return { n };
}

const schema = z.object({
  recipient_id: z.string().min(1).max(64),
  status: z.enum(["pending", "sent", "skipped"]),
});

/** Not sent through WhatsApp on purpose (so not counted in the WhatsApp progress). */
const NOT_WA = [
  "sent by email",
  "email only",
  "WhatsApp off",
  "no phone",
  "class started",
];

export async function action({ request, params }: Route.ActionArgs) {
  const fd = await request.formData();
  if (fd.get("intent") === "retry_email") {
    const database = db();
    await run(
      database,
      "UPDATE notification_recipients SET email_status = 'pending', email_error = NULL WHERE notification_id = ? AND email_status = 'failed'",
      params.id,
    );
    const out = await deliverPending(
      database,
      {
        email: senders(env, await getSettings(database)).email,
        whatsapp: null,
      },
      { notificationId: params.id },
    );
    return redirectOk(
      `/admin/messages/${params.id}`,
      t.messages.emailedNow(out.emailed),
    );
  }
  const p = schema.safeParse(Object.fromEntries(fd));
  if (!p.success) return data({ ok: false }, { status: 400 });
  await setRecipientStatus(db(), p.data.recipient_id, p.data.status);
  return { ok: true };
}

export default function MessagePage({
  loaderData: { n },
}: Route.ComponentProps) {
  const sendable = n.recipients.filter(
    (r) => r.phone && !NOT_WA.includes(r.error ?? ""),
  );
  const emails = n.recipients.filter((r) => r.email_status !== "none");
  const emailsSent = emails.filter((r) => r.email_status === "sent").length;
  const api = n.channel === "whatsapp_api";
  const nextId = api
    ? undefined
    : n.recipients.find((r) => r.status === "pending")?.id;
  const groupText = n.group_body ?? n.template;

  return (
    <>
      <PageHeader
        back="/admin/messages"
        kicker={formatDateTime(n.created_at)}
        title={n.audience_label}
      />
      <div className="-mt-3 mb-5">
        {n.kind !== "manual" && (
          <p className="mb-2">
            <Pill tone="chalk">{t.messages.kind[n.kind]}</Pill>
          </p>
        )}
        {sendable.length > 0 && (
          <>
            <p className="num text-2xl font-semibold text-chalk">
              {t.messages.viaWhatsapp} ·{" "}
              {t.messages.progress(n.sent, sendable.length)}
            </p>
            <div className="mt-2 h-1 overflow-hidden rounded bg-raise">
              <div
                className="h-full bg-chalk transition-all"
                style={{ width: `${(n.sent / sendable.length) * 100}%` }}
              />
            </div>
          </>
        )}
        {emails.length > 0 && (
          <p
            className={`num text-chalk ${sendable.length ? "mt-3 text-base" : "text-2xl font-semibold"}`}
          >
            {t.messages.emailSummary(emailsSent, emails.length)}
          </p>
        )}
        {n.subject && emails.length > 0 && (
          <p className="mt-1 text-xs text-mute" lang="es">
            “{n.subject}”
          </p>
        )}
        {n.email_failed > 0 && (
          <Form method="post" className="mt-2">
            <button
              name="intent"
              value="retry_email"
              className="btn !px-3 text-xs"
            >
              ↻ {t.messages.status.failed} ({n.email_failed})
            </button>
          </Form>
        )}
        <p className="mt-3 text-sm text-mute">
          {n.pending === 0
            ? t.messages.allDone
            : api
              ? t.messages.channel.whatsapp_api
              : t.messages.sendHelp}
        </p>
      </div>

      <Panel>
        {n.recipients.map((r) => (
          <RecipientRow key={r.id} r={r} isNext={r.id === nextId} api={api} />
        ))}
      </Panel>

      <div className="mt-6 space-y-2">
        <p className="label">{t.messages.copyAll}</p>
        <p
          className="rounded-md border border-line p-3 text-sm whitespace-pre-wrap text-soft"
          lang="es"
        >
          {groupText}
        </p>
        <CopyButton text={groupText} label={t.messages.copyText} />
      </div>
      <p className="mt-8 text-xs text-mute">
        <Link to="/admin/messages/new" className="underline">
          {t.messages.new}
        </Link>
      </p>
    </>
  );
}

type R = Route.ComponentProps["loaderData"]["n"]["recipients"][number];

function RecipientRow({
  r,
  isNext,
  api,
}: {
  r: R;
  isNext: boolean;
  api: boolean;
}) {
  const f = useFetcher();
  const status =
    (f.formData?.get("status") as R["status"] | undefined) ?? r.status;
  const mark = (s: string) =>
    f.submit({ recipient_id: r.id, status: s }, { method: "post" });

  return (
    <div className={`px-4 py-3 ${status === "skipped" ? "opacity-50" : ""}`}>
      <div className="flex items-center gap-3">
        <Link to={`/admin/clients/${r.client_id}`} className="min-w-0 flex-1">
          <span className="block truncate font-medium text-chalk">
            {r.full_name}
          </span>
          <span className="block truncate text-xs text-mute">
            {[
              r.phone ? formatPhone(r.phone) : null,
              r.email,
              NOT_WA.includes(r.error ?? "") || !r.phone ? r.error : null,
            ]
              .filter(Boolean)
              .join(" · ") || "—"}
          </span>
          {r.email_status !== "none" && (
            <span
              className={`mt-1 inline-block text-xs ${r.email_status === "sent" ? "text-good" : r.email_status === "failed" ? "text-bad" : "text-mute"}`}
            >
              ✉ {t.messages.emailStatus[r.email_status]}
              {r.email_error ? ` · ${r.email_error}` : ""}
            </span>
          )}
        </Link>
        {api ? (
          <Pill
            tone={
              status === "sent" ? "good" : status === "failed" ? "bad" : "mute"
            }
          >
            {t.messages.status[status]}
          </Pill>
        ) : status === "failed" ? (
          <Pill tone="bad">{t.messages.status.failed}</Pill>
        ) : status === "sent" ? (
          <>
            <Pill tone="good">{t.messages.status.sent}</Pill>
            {r.phone && (
              <a
                className="btn btn-quiet !px-3 text-xs"
                href={whatsappLink(r.phone, r.body)}
                target="_blank"
                rel="noreferrer"
              >
                {t.messages.resend}
              </a>
            )}
          </>
        ) : status === "skipped" ? (
          <>
            <Pill>{t.messages.status.skipped}</Pill>
            {r.phone && !NOT_WA.includes(r.error ?? "") && (
              <button
                type="button"
                className="btn btn-quiet !px-3 text-xs"
                onClick={() => mark("pending")}
              >
                {t.today.undo}
              </button>
            )}
          </>
        ) : (
          <>
            <button
              type="button"
              className="btn btn-quiet !px-3 text-xs"
              onClick={() => mark("skipped")}
            >
              {t.messages.skip}
            </button>
            {r.phone && (
              <a
                className={`btn ${isNext ? "btn-primary" : ""}`}
                href={whatsappLink(r.phone, r.body)}
                target="_blank"
                rel="noreferrer"
                onClick={() => mark("sent")}
              >
                {t.messages.send}
              </a>
            )}
          </>
        )}
      </div>
      <details className="mt-1">
        <summary className="text-xs text-mute">{t.messages.preview}</summary>
        <p className="mt-1 text-sm whitespace-pre-wrap text-soft" lang="es">
          {r.body}
        </p>
      </details>
    </div>
  );
}
