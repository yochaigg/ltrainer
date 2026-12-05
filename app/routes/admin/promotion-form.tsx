import { data, Form } from "react-router";
import { Check, Field, PageHeader, SubmitButton } from "~/components/ui";
import { createPromotion, getPromotion, listProducts, updatePromotion } from "~/lib/db/products";
import { db, redirectOk } from "~/lib/env.server";
import { centsToInput } from "~/lib/format";
import { t } from "~/lib/i18n";
import { parseForm, promotionSchema } from "~/lib/validation";
import type { Route } from "./+types/promotion-form";

export const meta = () => [{ title: `${t.promotions.title} · Ltrainer` }];

export async function loader({ params }: Route.LoaderArgs) {
  const products = await listProducts(db());
  if (params.id === "new") return { promo: null, products };
  const promo = await getPromotion(db(), params.id);
  if (!promo) throw data(t.common.notFound, { status: 404 });
  return { promo, products };
}

export async function action({ request, params }: Route.ActionArgs) {
  const p = parseForm(promotionSchema, await request.formData());
  if (!p.ok) return data({ errors: p.errors }, { status: 400 });
  try {
    if (params.id === "new") await createPromotion(db(), p.data);
    else await updatePromotion(db(), params.id, p.data);
  } catch (e) {
    if (/UNIQUE/i.test((e as Error).message)) return data({ errors: { code: t.errors.invalid } }, { status: 400 });
    throw e;
  }
  return redirectOk("/admin/promotions", t.common.saved);
}

export default function PromotionForm({ loaderData: d, actionData }: Route.ComponentProps) {
  const p = d.promo;
  const e = (actionData?.errors ?? {}) as Record<string, string>;
  return (
    <>
      <PageHeader back="/admin/promotions" title={p ? p.name : t.promotions.new} />
      <Form method="post" className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label={t.promotions.name} error={e.name}>
            <input name="name" className="field" defaultValue={p?.name} required placeholder="Verano" />
          </Field>
          <Field label={t.promotions.code} error={e.code} help={t.promotions.codeHelp}>
            <input name="code" className="field font-mono uppercase" defaultValue={p?.code ?? ""} />
          </Field>
          <Field label={t.promotions.kind} error={e.kind}>
            <select name="kind" className="field" defaultValue={p?.kind ?? "percent"}>
              <option value="percent">{t.promotions.percent}</option>
              <option value="fixed">{t.promotions.fixed}</option>
            </select>
          </Field>
          <Field label={t.promotions.value} error={e.value} help="% or $">
            <input
              name="value"
              inputMode="decimal"
              className="field num"
              required
              defaultValue={p ? (p.kind === "percent" ? String(p.value) : centsToInput(p.value)) : "10"}
            />
          </Field>
        </div>
        <Field label={t.promotions.product} error={e.product_id}>
          <select name="product_id" className="field" defaultValue={p?.product_id ?? ""}>
            <option value="">{t.promotions.anyProduct}</option>
            {d.products.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t.promotions.validFrom} error={e.valid_from}>
            <input type="date" name="valid_from" className="field" defaultValue={p?.valid_from ?? ""} />
          </Field>
          <Field label={t.promotions.validUntil} error={e.valid_until}>
            <input type="date" name="valid_until" className="field" defaultValue={p?.valid_until ?? ""} />
          </Field>
          <Field label={t.promotions.maxUses} error={e.max_uses} help={t.promotions.maxUsesHelp}>
            <input type="number" inputMode="numeric" name="max_uses" className="field" defaultValue={p?.max_uses ?? ""} min={1} />
          </Field>
        </div>
        <Check name="active" label={t.common.active} defaultChecked={p ? !!p.active : true} />
        <SubmitButton primary className="w-full">
          {t.common.save}
        </SubmitButton>
      </Form>
    </>
  );
}
