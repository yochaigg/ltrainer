import { data, Link, useFetcher } from "react-router";
import { z } from "zod";
import { CopyButton, PageHeader, Panel, Pill } from "~/components/ui";
import { getNotification, setRecipientStatus } from "~/lib/db/messages";
import { db } from "~/lib/env.server";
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

const schema = z.object({ recipient_id: z.string().min(1).max(64), status: z.enum(["pending", "sent", "skipped"]) });

export async function action({ request }: Route.ActionArgs) {
  const p = schema.safeParse(Object.fromEntries(await request.formData()));
  if (!p.success) return data({ ok: false }, { status: 400 });
  await setRecipientStatus(db(), p.data.recipient_id, p.data.status);
  return { ok: true };
}

export default function MessagePage({ loaderData: { n } }: Route.ComponentProps) {
  const sendable = n.recipients.filter((r) => r.phone);
  const nextId = n.recipients.find((r) => r.status === "pending")?.id;
  const groupText = n.group_body ?? n.template;

  return (
    <>
      <PageHeader back="/admin/messages" kicker={formatDateTime(n.created_at)} title={n.audience_label} />
      <div className="-mt-3 mb-5">
        <p className="num text-2xl font-semibold text-chalk">{t.messages.progress(n.sent, sendable.length)}</p>
        <div className="mt-2 h-1 overflow-hidden rounded bg-raise">
          <div className="h-full bg-chalk transition-all" style={{ width: `${sendable.length ? (n.sent / sendable.length) * 100 : 0}%` }} />
        </div>
        <p className="mt-3 text-sm text-mute">{n.pending === 0 ? t.messages.allDone : t.messages.sendHelp}</p>
      </div>

      <Panel>
        {n.recipients.map((r) => (
          <RecipientRow key={r.id} r={r} isNext={r.id === nextId} />
        ))}
      </Panel>

      <div className="mt-6 space-y-2">
        <p className="label">{t.messages.copyAll}</p>
        <p className="rounded-md border border-line p-3 text-sm whitespace-pre-wrap text-soft" lang="es">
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

function RecipientRow({ r, isNext }: { r: R; isNext: boolean }) {
  const f = useFetcher();
  const status = (f.formData?.get("status") as R["status"] | undefined) ?? r.status;
  const mark = (s: string) => f.submit({ recipient_id: r.id, status: s }, { method: "post" });

  return (
    <div className={`px-4 py-3 ${status === "skipped" ? "opacity-50" : ""}`}>
      <div className="flex items-center gap-3">
        <Link to={`/admin/clients/${r.client_id}`} className="min-w-0 flex-1">
          <span className="block truncate font-medium text-chalk">{r.full_name}</span>
          <span className="block truncate text-xs text-mute">{r.phone ? formatPhone(r.phone) : r.error ?? "—"}</span>
        </Link>
        {status === "sent" ? (
          <>
            <Pill tone="good">{t.messages.status.sent}</Pill>
            {r.phone && (
              <a className="btn btn-quiet !px-3 text-xs" href={whatsappLink(r.phone, r.body)} target="_blank" rel="noreferrer">
                {t.messages.resend}
              </a>
            )}
          </>
        ) : status === "skipped" ? (
          <>
            <Pill>{t.messages.status.skipped}</Pill>
            {r.phone && (
              <button type="button" className="btn btn-quiet !px-3 text-xs" onClick={() => mark("pending")}>
                {t.today.undo}
              </button>
            )}
          </>
        ) : (
          <>
            <button type="button" className="btn btn-quiet !px-3 text-xs" onClick={() => mark("skipped")}>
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
