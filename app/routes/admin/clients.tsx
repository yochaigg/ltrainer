import { Form, Link, useSubmit } from "react-router";
import { Empty, PageHeader, Panel, Pill } from "~/components/ui";
import { listClients } from "~/lib/db/clients";
import { db } from "~/lib/env.server";
import { formatPhone, initials } from "~/lib/format";
import { t } from "~/lib/i18n";
import type { Route } from "./+types/clients";

export const meta = () => [{ title: `${t.clients.title} · Ltrainer` }];

const STATUSES = ["active", "lead", "paused", "archived", "all"] as const;

export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, 80);
  const s = url.searchParams.get("status") ?? "";
  const status = (STATUSES as readonly string[]).includes(s) ? (s as (typeof STATUSES)[number]) : undefined;
  const clients = await listClients(db(), { q: q || undefined, status });
  return { clients, q, status: status ?? "" };
}

export default function Clients({ loaderData: d }: Route.ComponentProps) {
  const submit = useSubmit();
  return (
    <>
      <PageHeader
        title={t.clients.title}
        kicker={`${d.clients.length}`}
        actions={
          <>
            <Link to="/admin/clients/import" className="btn hidden sm:inline-flex">
              {t.clients.import}
            </Link>
            <Link to="/admin/clients/new" className="btn btn-primary">
              + <span className="hidden sm:inline">{t.clients.new}</span>
            </Link>
          </>
        }
      />
      <Form method="get" className="mb-4 space-y-3" onChange={(e) => submit(e.currentTarget, { replace: true })}>
        <input
          type="search"
          name="q"
          defaultValue={d.q}
          placeholder={t.clients.searchPlaceholder}
          className="field"
          aria-label={t.common.search}
        />
        <div className="flex gap-1 overflow-x-auto">
          {[["", t.common.active + " +"], ...STATUSES.map((s) => [s, s === "all" ? t.common.all : t.status.client[s]])].map(([v, label]) => (
            <label key={v} className={`btn cursor-pointer !min-h-[38px] text-sm ${d.status === v ? "btn-on" : ""}`}>
              <input type="radio" name="status" value={v} defaultChecked={d.status === v} className="sr-only" />
              {label}
            </label>
          ))}
        </div>
      </Form>

      {d.clients.length === 0 ? (
        <Empty>{t.clients.empty}</Empty>
      ) : (
        <Panel>
          {d.clients.map((c) => (
            <Link key={c.id} to={`/admin/clients/${c.id}`} className="flex min-h-[60px] items-center gap-3 px-4 py-2.5 active:bg-raise">
              <span className="display grid size-10 shrink-0 place-items-center rounded-full bg-raise text-sm font-semibold text-soft">
                {initials(c.full_name)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-chalk">{c.full_name}</span>
                <span className="block truncate text-xs text-mute">
                  {[formatPhone(c.phone), c.instagram_handle ? `@${c.instagram_handle}` : null].filter(Boolean).join(" · ") || "—"}
                </span>
              </span>
              <span className="text-right">
                {c.has_unlimited ? (
                  <span className="num text-lg text-chalk">∞</span>
                ) : c.active_packs ? (
                  <span className={`num text-lg ${(c.sessions_left ?? 0) <= 2 ? "text-warn" : "text-chalk"}`}>{c.sessions_left ?? 0}</span>
                ) : null}
                {c.status !== "active" && (
                  <span className="block">
                    <Pill tone={c.status === "lead" ? "warn" : "mute"}>{t.status.client[c.status]}</Pill>
                  </span>
                )}
              </span>
            </Link>
          ))}
        </Panel>
      )}
      <Link to="/admin/clients/import" className="btn mt-4 w-full sm:hidden">
        {t.clients.import}
      </Link>
    </>
  );
}
