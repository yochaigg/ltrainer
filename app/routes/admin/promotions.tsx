import { Link } from "react-router";
import { ProductsNav } from "~/components/products-nav";
import { Empty, PageHeader, Panel, Pill } from "~/components/ui";
import { listPromotions } from "~/lib/db/products";
import { db } from "~/lib/env.server";
import { formatMoney } from "~/lib/format";
import { t } from "~/lib/i18n";
import { promotionApplies } from "~/lib/pricing";
import { formatLocalDate, todayLocal } from "~/lib/time";
import type { Route } from "./+types/promotions";

export const meta = () => [{ title: `${t.promotions.title} · Ltrainer` }];

export async function loader() {
  return { promotions: await listPromotions(db()), today: todayLocal() };
}

export default function Promotions({ loaderData: d }: Route.ComponentProps) {
  return (
    <>
      <PageHeader
        title={t.products.title}
        actions={
          <Link to="/admin/promotions/new" className="btn btn-primary">
            + <span className="hidden sm:inline">{t.promotions.new}</span>
          </Link>
        }
      />
      <ProductsNav />
      {d.promotions.length === 0 ? (
        <Empty>{t.promotions.empty}</Empty>
      ) : (
        <Panel>
          {d.promotions.map((p) => {
            const live = promotionApplies(p, p.product_id ?? "", d.today);
            return (
              <Link key={p.id} to={`/admin/promotions/${p.id}`} className={`flex min-h-[64px] items-center gap-3 px-4 py-3 ${live.ok ? "" : "opacity-60"}`}>
                <span className="num w-16 text-xl font-semibold text-chalk">{p.kind === "percent" ? `-${p.value}%` : `-${formatMoney(p.value)}`}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-chalk">
                    {p.name} {p.code && <span className="ml-1 font-mono text-xs text-mute">{p.code}</span>}
                  </span>
                  <span className="block truncate text-xs text-mute">
                    {[
                      p.product_name ?? t.promotions.anyProduct,
                      p.valid_until ? `${t.common.until} ${formatLocalDate(p.valid_until)}` : null,
                      `${p.uses}${p.max_uses ? `/${p.max_uses}` : ""} ${t.promotions.uses}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                {live.ok ? <Pill tone="good">{t.common.active}</Pill> : <Pill>{t.common.inactive}</Pill>}
              </Link>
            );
          })}
        </Panel>
      )}
    </>
  );
}
