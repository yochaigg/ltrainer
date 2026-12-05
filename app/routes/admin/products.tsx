import { Link } from "react-router";
import { ProductsNav } from "~/components/products-nav";
import { Empty, PageHeader, Panel, Pill } from "~/components/ui";
import { listProducts } from "~/lib/db/products";
import { db } from "~/lib/env.server";
import { formatMoney } from "~/lib/format";
import { t } from "~/lib/i18n";
import type { Route } from "./+types/products";

export const meta = () => [{ title: `${t.products.title} · Ltrainer` }];

export async function loader() {
  return { products: await listProducts(db()) };
}

export default function Products({ loaderData: d }: Route.ComponentProps) {
  return (
    <>
      <PageHeader
        title={t.products.title}
        actions={
          <Link to="/admin/products/new" className="btn btn-primary">
            + <span className="hidden sm:inline">{t.products.new}</span>
          </Link>
        }
      />
      <ProductsNav />
      {d.products.length === 0 ? (
        <Empty>{t.products.empty}</Empty>
      ) : (
        <Panel>
          {d.products.map((p) => (
            <Link key={p.id} to={`/admin/products/${p.id}`} className={`flex min-h-[64px] items-center gap-3 px-4 py-3 active:bg-raise ${p.active ? "" : "opacity-50"}`}>
              <span className="num w-10 text-center text-2xl font-semibold text-chalk">{p.sessions_included ?? "∞"}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-chalk">{p.name}</span>
                <span className="block truncate text-xs text-mute">
                  {t.productType[p.type]} · {p.valid_days} d · {t.appliesTo[p.applies_to]} · {p.sold} {t.products.sold}
                </span>
                {!p.active && <Pill>{t.common.inactive}</Pill>}
              </span>
              <span className="num text-lg text-chalk">{formatMoney(p.price_cents)}</span>
            </Link>
          ))}
        </Panel>
      )}
    </>
  );
}
