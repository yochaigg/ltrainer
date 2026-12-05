import { Link } from "react-router";
import { ProductsNav } from "~/components/products-nav";
import { Empty, PageHeader, Panel, Section, Stat } from "~/components/ui";
import { creditLedger, refundsList, salesSummary } from "~/lib/db/clientProducts";
import { db } from "~/lib/env.server";
import { formatMoney } from "~/lib/format";
import { t } from "~/lib/i18n";
import { addDays, formatDateTime, localDayRangeUtc, startOfMonth, todayLocal } from "~/lib/time";
import type { Route } from "./+types/credits";

export const meta = () => [{ title: `${t.ledger.title} · Ltrainer` }];

export async function loader() {
  const database = db();
  const today = todayLocal();
  const { start, end } = localDayRangeUtc(startOfMonth(today), addDays(today, 1));
  const [events, refunds, sales] = await Promise.all([creditLedger(database, { limit: 150 }), refundsList(database), salesSummary(database, start, end)]);
  return { events, refunds, sales };
}

export default function Credits({ loaderData: d }: Route.ComponentProps) {
  return (
    <>
      <PageHeader title={t.products.title} />
      <ProductsNav />
      <div className="mb-7 grid grid-cols-2 divide-x divide-line overflow-hidden rounded-md bg-panel">
        <Stat label={t.ledger.sales} value={formatMoney(d.sales?.gross ?? 0)} sub={`${d.sales?.count ?? 0} packs`} />
        <Stat label={t.ledger.refundedMonth} value={formatMoney(d.sales?.refunded ?? 0)} />
      </div>

      {d.refunds.length > 0 && (
        <Section title={t.ledger.refunds}>
          <Panel>
            {d.refunds.map((r) => (
              <Link key={r.id} to={`/admin/packs/${r.id}`} className="flex min-h-[52px] items-center gap-3 px-4 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-chalk">{r.client_name}</span>
                  <span className="block truncate text-xs text-mute">
                    {r.product_name} · {r.refund_reason}
                  </span>
                </span>
                <span className="num text-bad">-{formatMoney(r.refunded_cents)}</span>
              </Link>
            ))}
          </Panel>
        </Section>
      )}

      <Section title={t.ledger.events}>
        {d.events.length === 0 ? (
          <Empty>{t.ledger.empty}</Empty>
        ) : (
          <Panel>
            {d.events.map((e) => (
              <Link key={e.id} to={`/admin/packs/${e.client_product_id}`} className="flex min-h-[52px] items-center gap-3 px-4 py-2">
                <span className={`num w-10 text-lg font-semibold ${e.delta < 0 ? "text-bad" : "text-good"}`}>{e.delta > 0 ? `+${e.delta}` : e.delta}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-chalk">{e.client_name}</span>
                  <span className="block truncate text-xs text-mute">
                    {e.reason} · {e.product_name} · {formatDateTime(e.created_at)}
                  </span>
                </span>
              </Link>
            ))}
          </Panel>
        )}
      </Section>
    </>
  );
}
