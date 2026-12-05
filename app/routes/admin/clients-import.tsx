import { useState } from "react";
import { data, Form } from "react-router";
import { Field, FormError, PageHeader, Panel, Pill, Section, SubmitButton } from "~/components/ui";
import { importClients } from "~/lib/db/clients";
import { getProduct, listProducts } from "~/lib/db/products";
import { getSettings } from "~/lib/db/settings";
import { previewImport } from "~/lib/csv";
import { db, redirectOk } from "~/lib/env.server";
import { formatPhone } from "~/lib/format";
import { t } from "~/lib/i18n";
import { packWindow } from "~/lib/pricing";
import { todayLocal } from "~/lib/time";
import type { Route } from "./+types/clients-import";

export const meta = () => [{ title: `${t.import.title} · Ltrainer` }];

export async function loader() {
  const products = await listProducts(db(), { activeOnly: true });
  return { products: products.filter((p) => p.sessions_included !== null) };
}

export async function action({ request }: Route.ActionArgs) {
  const database = db();
  const fd = await request.formData();
  const csv = String(fd.get("csv") ?? "");
  if (csv.length > 500_000) return data({ preview: null, error: "File too large" }, { status: 400 });
  const rows = previewImport(csv);
  if (fd.get("intent") !== "import") return { preview: rows, error: null, csv };

  const settings = await getSettings(database);
  const productId = String(fd.get("product_id") ?? "");
  let pack = null;
  if (productId) {
    const product = await getProduct(database, productId);
    if (!product) return data({ preview: rows, error: t.errors.invalid, csv }, { status: 400 });
    const days = Number(fd.get("valid_days") ?? product.valid_days);
    const w = packWindow(todayLocal(new Date(), settings.timezone), Number.isInteger(days) && days > 0 && days < 3650 ? days : product.valid_days, settings.timezone);
    pack = { product_id: product.id, ...w };
  }
  const ok = rows.filter((r) => r.problems.length === 0);
  const r = await importClients(
    database,
    ok.map((x) => ({ full_name: x.full_name.slice(0, 120), phone: x.phone, email: x.email, sessions_left: x.sessions_left })),
    pack,
    settings.default_alert_days,
  );
  return redirectOk("/admin/clients", t.import.done(r.created, r.skipped));
}

export default function ImportPage({ loaderData: d, actionData }: Route.ComponentProps) {
  const [csv, setCsv] = useState(actionData && "csv" in actionData ? (actionData.csv ?? "") : "");
  const preview = actionData?.preview ?? null;
  const good = preview?.filter((r) => r.problems.length === 0) ?? [];
  const bad = preview?.filter((r) => r.problems.length > 0) ?? [];

  return (
    <>
      <PageHeader back="/admin/clients" title={t.import.title} />
      <p className="-mt-2 mb-5 text-sm text-mute">{t.import.help}</p>
      <Form method="post" className="space-y-4">
        <FormError error={actionData?.error} />
        <Field label={t.import.file}>
          <input
            type="file"
            accept=".csv,text/csv,text/plain"
            className="field"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) setCsv(await f.text());
            }}
          />
        </Field>
        <Field label={t.import.paste}>
          <textarea
            name="csv"
            className="field font-mono text-sm"
            rows={6}
            value={csv}
            onChange={(e) => setCsv(e.target.value)}
            placeholder={"name,phone,email,sessions_left\nAna Pérez,099123456,ana@mail.com,5"}
          />
        </Field>
        <SubmitButton name="intent" value="preview" className="w-full">
          {t.import.preview}
        </SubmitButton>

        {preview && (
          <>
            <Section title={t.import.rowsOk(good.length)}>
              <Panel>
                {good.map((r) => (
                  <div key={r.line} className="flex items-center gap-3 px-4 py-2 text-sm">
                    <span className="num w-8 text-mute">{r.line}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-chalk">{r.full_name}</span>
                      <span className="block truncate text-xs text-mute">{[formatPhone(r.phone), r.email].filter(Boolean).join(" · ")}</span>
                    </span>
                    <span className="num text-lg text-chalk">{r.sessions_left ?? ""}</span>
                  </div>
                ))}
              </Panel>
            </Section>
            {bad.length > 0 && (
              <Section title={t.import.rowsBad(bad.length)}>
                <Panel>
                  {bad.map((r) => (
                    <div key={r.line} className="px-4 py-2 text-sm">
                      <span className="num mr-2 text-mute">{r.line}</span>
                      <span className="text-chalk">{r.full_name || "—"}</span>
                      <span className="block">
                        <Pill tone="bad">{r.problems.join(", ")}</Pill>
                      </span>
                    </div>
                  ))}
                </Panel>
              </Section>
            )}
            {good.some((r) => r.sessions_left) && (
              <div className="grid grid-cols-2 gap-3">
                <Field label={t.import.packFor}>
                  <select name="product_id" className="field" defaultValue={d.products[0]?.id ?? ""}>
                    <option value="">{t.import.noPack}</option>
                    {d.products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label={t.import.validDays}>
                  <input name="valid_days" type="number" inputMode="numeric" className="field" defaultValue={d.products[0]?.valid_days ?? 30} />
                </Field>
              </div>
            )}
            {good.length > 0 && (
              <SubmitButton primary name="intent" value="import" className="w-full">
                {t.import.confirm} ({good.length})
              </SubmitButton>
            )}
          </>
        )}
      </Form>
    </>
  );
}
