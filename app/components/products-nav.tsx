import { useLocation } from "react-router";
import { t } from "~/lib/i18n";
import { Segmented } from "./ui";

export function ProductsNav() {
  const { pathname } = useLocation();
  return (
    <Segmented
      items={[
        { to: "/admin/products", label: t.products.plans, active: pathname.startsWith("/admin/products") },
        { to: "/admin/promotions", label: t.products.promotions, active: pathname.startsWith("/admin/promotions") },
        { to: "/admin/credits", label: t.products.ledger, active: pathname.startsWith("/admin/credits") },
      ]}
    />
  );
}
