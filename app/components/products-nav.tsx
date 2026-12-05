import { useLocation } from "react-router";
import { t } from "~/lib/i18n";
import { Segmented } from "./ui";

export function ProductsNav() {
  const { pathname } = useLocation();
  return (
    <Segmented
      items={[
        { to: "/admin/products", label: t.products.plans, active: pathname.startsWith("/admin/products") },
        { to: "/admin/promotions", label: t.products.promotionsShort, active: pathname.startsWith("/admin/promotions") },
        { to: "/admin/credits", label: t.products.ledgerShort, active: pathname.startsWith("/admin/credits") },
        { to: "/admin/reports", label: t.products.reports, active: pathname.startsWith("/admin/reports") },
      ]}
    />
  );
}
