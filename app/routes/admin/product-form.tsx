import { data, Form } from "react-router";
import { Check, Field, PageHeader, Panel, Section, SubmitButton } from "~/components/ui";
import { createProduct, getProduct, priceHistory, updateProduct } from "~/lib/db/products";
import { db, redirectOk } from "~/lib/env.server";
import { centsToInput, formatMoney } from "~/lib/format";
import { t } from "~/lib/i18n";
import { formatDateTime } from "~/lib/time";
import { parseForm, productSchema } from "~/lib/validation";
import type { Route } from "./+types/product-form";

export const meta = () => [{ title: `${t.products.title} · Ltrainer` }];

export async function loader({ params }: Route.LoaderArgs) {
  if (!params.id) return { product: null, history: [] };
  const product = await getProduct(db(), params.id);
  if (!product) throw data(t.common.notFound, { status: 404 });
  return { product, history: await priceHistory(db(), product.id) };
}

export async function action({ request, params }: Route.ActionArgs) {
  const p = parseForm(productSchema, await request.formData());
  if (!p.ok) return data({ errors: p.errors }, { status: 400 });
  const input = {
    ...p.data,
    price_cents: p.data.price,
    sessions_included: p.data.type === "drop_in" ? 1 : p.data.sessions_included,
  };
  if (params.id) await updateProduct(db(), params.id, input);
  else await createProduct(db(), input);
  return redirectOk("/admin/products", t.common.saved);
}

export default function ProductForm({ loaderData: d, actionData }: Route.ComponentProps) {
  const p = d.product;
  const e = (actionData?.errors ?? {}) as Record<string, string>;
  return (
    <>
      <PageHeader back="/admin/products" title={p ? p.name : t.products.new} />
      <Form method="post" className="space-y-4">
        <Field label={t.products.name} error={e.name}>
          <input name="name" className="field" defaultValue={p?.name} required placeholder="Pack 8 clases" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t.products.type} error={e.type}>
            <select name="type" className="field" defaultValue={p?.type ?? "pack"}>
              {(["pack", "monthly", "drop_in"] as const).map((x) => (
                <option key={x} value={x}>
                  {t.productType[x]}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t.products.appliesTo} error={e.applies_to}>
            <select name="applies_to" className="field" defaultValue={p?.applies_to ?? "any"}>
              {(["any", "group", "one_on_one"] as const).map((x) => (
                <option key={x} value={x}>
                  {t.appliesTo[x]}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t.products.sessionsIncluded} error={e.sessions_included} help={t.products.sessionsHelp}>
            <input name="sessions_included" type="number" inputMode="numeric" className="field" defaultValue={p ? (p.sessions_included ?? "") : 8} min={1} />
          </Field>
          <Field label={t.products.validDays} error={e.valid_days}>
            <input name="valid_days" type="number" inputMode="numeric" className="field" defaultValue={p?.valid_days ?? 30} min={1} required />
          </Field>
        </div>
        <Field label={t.products.price} error={e.price} help={p ? t.products.priceNote : undefined}>
          <input name="price" inputMode="decimal" className="field num text-lg" defaultValue={centsToInput(p?.price_cents)} required placeholder="2500" />
        </Field>
        <Check name="active" label={t.products.active} defaultChecked={p ? !!p.active : true} />
        <SubmitButton primary className="w-full">
          {t.common.save}
        </SubmitButton>
      </Form>

      {d.history.length > 0 && (
        <Section title={t.products.priceHistory} className="mt-8">
          <Panel>
            {d.history.map((h) => (
              <div key={h.id} className="flex items-center justify-between px-4 py-2 text-sm">
                <span className="text-mute">{formatDateTime(h.created_at)}</span>
                <span className="num text-chalk">
                  {formatMoney(h.old_cents)} → {formatMoney(h.new_cents)}
                </span>
              </div>
            ))}
          </Panel>
        </Section>
      )}
    </>
  );
}
