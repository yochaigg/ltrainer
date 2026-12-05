import { Link } from "react-router";
import { Empty, PageHeader, Panel } from "~/components/ui";
import { listNotifications } from "~/lib/db/messages";
import { db } from "~/lib/env.server";
import { t } from "~/lib/i18n";
import { TEMPLATES } from "~/lib/messages";
import { formatDateTime } from "~/lib/time";
import type { Route } from "./+types/messages";

export const meta = () => [{ title: `${t.messages.title} · Ltrainer` }];

export async function loader() {
  return { list: await listNotifications(db()) };
}

const QUICK = ["class_cancelled", "class_reminder", "weather", "low_credits", "miss_you", "holiday"];

export default function Messages({ loaderData: d }: Route.ComponentProps) {
  return (
    <>
      <PageHeader
        title={t.messages.title}
        actions={
          <Link to="/admin/messages/new" className="btn btn-primary">
            + <span className="hidden sm:inline">{t.messages.new}</span>
          </Link>
        }
      />

      <div className="-mx-4 mb-7 flex gap-2 overflow-x-auto px-4 pb-1">
        {QUICK.map((id) => {
          const tpl = TEMPLATES.find((x) => x.id === id)!;
          return (
            <Link
              key={id}
              to={`/admin/messages/new?tpl=${id}&type=${tpl.audience ?? "session"}`}
              className="flex min-h-[72px] w-36 shrink-0 flex-col justify-between rounded-md border border-line p-3 text-sm font-semibold text-chalk active:bg-raise"
            >
              {tpl.label}
              <span className="text-xs font-normal text-mute">{t.messages.audience[tpl.audience ?? "session"]}</span>
            </Link>
          );
        })}
      </div>

      {d.list.length === 0 ? (
        <Empty>{t.messages.empty}</Empty>
      ) : (
        <Panel>
          {d.list.map((n) => (
            <Link key={n.id} to={`/admin/messages/${n.id}`} className="flex min-h-[64px] items-center gap-3 px-4 py-3 active:bg-raise">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-chalk">{n.audience_label}</span>
                <span className="block truncate text-xs text-mute" lang="es">
                  {n.template}
                </span>
                <span className="text-xs text-mute">
                  {formatDateTime(n.created_at)}
                  {n.kind !== "manual" ? ` · ${t.messages.kind[n.kind]}` : ""}
                </span>
              </span>
              <span className="text-right">
                {n.sent + n.pending > 0 && (
                  <span className={`num block text-lg ${n.pending ? "text-warn" : "text-chalk"}`}>
                    {n.sent}/{n.sent + n.pending}
                  </span>
                )}
                {n.send_email === 1 && <span className="num block text-xs text-mute">✉ {n.emailed}</span>}
              </span>
            </Link>
          ))}
        </Panel>
      )}
    </>
  );
}
