import { useState } from "react";
import { data, Form, Link, useFetcher } from "react-router";
import { HealthSend } from "~/components/booking";
import { bookingTone, Check, Empty, Field, FormError, PageHeader, Panel, Pill, Section, Stat, SubmitButton } from "~/components/ui";
import { clientBookings, trialEligible } from "~/lib/db/bookings";
import { assignProduct, listClientProducts } from "~/lib/db/clientProducts";
import { clientStats, getClient, pauseAlerts } from "~/lib/db/clients";
import { clientDeclarations } from "~/lib/db/health";
import { clientMessages } from "~/lib/db/messages";
import { getProduct, listProducts, listPromotions } from "~/lib/db/products";
import { getSettings } from "~/lib/db/settings";
import { db, publicBase, redirectOk } from "~/lib/env.server";
import { formatMoney, formatPhone, whatsappLink } from "~/lib/format";
import { es, t } from "~/lib/i18n";
import { discountedPrice, packWindow, promotionApplies } from "~/lib/pricing";
import { addDays, daysBetween, formatDateTime, formatLocalDate, localDate, localDayRangeUtc, localToUtc, startOfMonth, todayLocal } from "~/lib/time";
import { assignSchema, parseForm } from "~/lib/validation";
import type { Route } from "./+types/client";

export const meta = ({ loaderData }: Route.MetaArgs) => [{ title: `${loaderData?.client.full_name ?? t.clients.title} · Ltrainer` }];

export async function loader({ params, request }: Route.LoaderArgs) {
  const database = db();
  const client = await getClient(database, params.id);
  if (!client) throw data(t.common.notFound, { status: 404 });
  const settings = await getSettings(database);
  const today = todayLocal(new Date(), settings.timezone);
  const [packs, bookings, stats, declarations, products, promotions, canTrial, messages] = await Promise.all([
    listClientProducts(database, client.id),
    clientBookings(database, client.id),
    clientStats(database, client.id, localDayRangeUtc(startOfMonth(today), today, settings.timezone).start),
    clientDeclarations(database, client.id),
    listProducts(database, { activeOnly: true }),
    listPromotions(database, { activeOnly: true }),
    trialEligible(database, client.id, settings.trial_enabled),
    clientMessages(database, client.id, 10),
  ]);
  const now = new Date().toISOString();
  return {
    client,
    packs,
    upcoming: bookings.filter((b) => b.starts_at >= now && b.status === "booked").reverse(),
    past: bookings.filter((b) => !(b.starts_at >= now && b.status === "booked")).slice(0, 40),
    stats,
    declarations,
    products,
    promotions: promotions.filter((p) => promotionApplies(p, p.product_id ?? "", today).ok),
    canTrial,
    messages,
    today,
    now,
    businessName: settings.business_name,
    publicBase: publicBase(request, settings.public_base_url),
  };
}

export async function action({ request, params }: Route.ActionArgs) {
  const database = db();
  const fd = await request.formData();
  const intent = fd.get("intent");
  if (intent === "pause_alerts") {
    await pauseAlerts(database, params.id, new Date(Date.now() + 30 * 86400000).toISOString());
    return redirectOk(`/admin/clients/${params.id}`, t.common.saved);
  }
  if (intent === "resume_alerts") {
    await pauseAlerts(database, params.id, null);
    return redirectOk(`/admin/clients/${params.id}`, t.common.saved);
  }
  if (intent !== "assign") return data({ errors: {}, error: t.errors.invalid }, { status: 400 });

  const p = parseForm(assignSchema, fd);
  if (!p.ok) return data({ errors: p.errors, error: null }, { status: 400 });
  const product = await getProduct(database, p.data.product_id);
  if (!product) return data({ errors: { product_id: t.errors.invalid }, error: null }, { status: 400 });
  const settings = await getSettings(database);
  const w = packWindow(p.data.start_date, product.valid_days, settings.timezone);
  const expires_at = p.data.expires_date ? localToUtc(addDays(p.data.expires_date, 1), "00:00", settings.timezone) : w.expires_at;
  if (expires_at <= w.starts_at) return data({ errors: { expires_date: t.errors.date }, error: null }, { status: 400 });
  const sessions = product.sessions_included === null ? null : (p.data.sessions_total ?? product.sessions_included);
  try {
    await assignProduct(database, {
      client_id: params.id,
      product_id: product.id,
      starts_at: w.starts_at,
      expires_at,
      sessions_total: sessions,
      promotion_id: p.data.promotion_id,
      price_cents: p.data.price,
      notes: p.data.notes,
      today: todayLocal(new Date(), settings.timezone),
      paid: p.data.paid,
      auto_renew: p.data.auto_renew,
    });
  } catch (e) {
    return data({ errors: {}, error: (e as Error).message }, { status: 400 });
  }
  return redirectOk(`/admin/clients/${params.id}`, t.common.saved);
}

export default function ClientPage({ loaderData: d, actionData }: Route.ComponentProps) {
  const c = d.client;
  const signed = d.declarations.find((h) => h.status === "signed");
  const pending = d.declarations.find((h) => h.status === "pending");
  const activePacks = d.packs.filter((p) => p.status === "active" || p.status === "paused");
  const oldPacks = d.packs.filter((p) => !(p.status === "active" || p.status === "paused"));
  const first = c.full_name.split(" ")[0];
  const alertsPaused = c.alerts_paused_until && c.alerts_paused_until > d.now;

  return (
    <>
      <PageHeader
        back="/admin/clients"
        kicker={t.status.client[c.status]}
        title={c.full_name}
        actions={
          <Link to={`/admin/clients/${c.id}/edit`} className="btn">
            {t.common.edit}
          </Link>
        }
      />

      <div className="-mt-2 mb-6 flex flex-wrap gap-2">
        {c.phone && (
          <>
            <a href={`tel:${c.phone}`} className="btn">
              {formatPhone(c.phone)}
            </a>
            <a href={whatsappLink(c.phone)} target="_blank" rel="noreferrer" className="btn">
              {t.common.whatsapp}
            </a>
          </>
        )}
        <Link to={`/admin/messages/new?type=client&ref=${c.id}`} className="btn">
          {t.messages.messageClient}
        </Link>
        {c.instagram_handle && (
          <a href={`https://instagram.com/${c.instagram_handle}`} target="_blank" rel="noreferrer" className="btn">
            @{c.instagram_handle}
          </a>
        )}
        {c.email && (
          <a href={`mailto:${c.email}`} className="btn max-w-full truncate">
            {c.email}
          </a>
        )}
      </div>

      {d.canTrial && (
        <p className="mb-6 rounded-md border border-line px-4 py-3 text-sm">
          <Pill tone="warn">{t.session.trial}</Pill> <span className="ml-2 text-soft">{t.clients.trialAvailable}</span>
        </p>
      )}

      <Section title={t.clients.stats}>
        <div className="grid grid-cols-2 divide-x divide-line overflow-hidden rounded-md bg-panel sm:grid-cols-4">
          <Stat label={t.clients.thisMonth} value={d.stats.this_month} />
          <Stat
            label={t.clients.lastAttended}
            value={d.stats.last_attended ? `${Math.max(0, daysBetween(localDate(d.stats.last_attended), d.today))}d` : "—"}
            sub={d.stats.last_attended ? formatLocalDate(localDate(d.stats.last_attended)) : t.today.never}
          />
          <Stat label={t.clients.totalAttended} value={d.stats.total_attended} />
          <Stat label={t.clients.noShows} value={d.stats.no_shows} />
        </div>
      </Section>

      <Section title={t.clients.packs}>
        {activePacks.length === 0 ? (
          <Empty>{t.clients.noPacks}</Empty>
        ) : (
          <Panel>
            {activePacks.map((p) => (
              <PackLine key={p.id} p={p} />
            ))}
          </Panel>
        )}
        <AssignForm products={d.products} promotions={d.promotions} today={d.today} actionData={actionData} />
        {oldPacks.length > 0 && (
          <details className="mt-3">
            <summary className="text-sm text-mute underline">
              {t.status.pack.expired} / {t.status.pack.cancelled} ({oldPacks.length})
            </summary>
            <Panel className="mt-2 opacity-70">
              {oldPacks.map((p) => (
                <PackLine key={p.id} p={p} />
              ))}
            </Panel>
          </details>
        )}
      </Section>

      <Section title={t.clients.upcoming}>
        {d.upcoming.length === 0 ? <Empty>{t.clients.noBookings}</Empty> : <BookingList rows={d.upcoming} />}
      </Section>

      <Section title={t.clients.health}>
        {signed ? (
          <Link to={`/admin/health/${signed.id}`} className="flex min-h-[52px] items-center justify-between rounded-md bg-panel px-4">
            <span className="text-sm text-chalk">
              {t.health.signedOn} {formatDateTime(signed.signed_at!)}
            </span>
            <Pill tone="good">{t.today.healthSigned}</Pill>
          </Link>
        ) : pending ? (
          <div className="rounded-md bg-panel p-4">
            <Pill tone="bad">{t.today.healthPending}</Pill>
            {pending.sent_at && <span className="ml-2 text-xs text-mute">· {formatDateTime(pending.sent_at)}</span>}
            <HealthSend
              token={pending.token}
              name={c.full_name}
              phone={c.phone}
              sessionStart={d.upcoming[0]?.starts_at ?? null}
              businessName={d.businessName}
              publicBase={d.publicBase}
            />
          </div>
        ) : (
          <RequestHealth clientId={c.id} />
        )}
      </Section>

      {(c.goals || c.injuries || c.notes) && (
        <Section title={t.clients.profile}>
          <Panel>
            {c.injuries && <ProfileText label={t.clients.injuries} text={c.injuries} warn />}
            {c.goals && <ProfileText label={t.clients.goals} text={c.goals} />}
            {c.notes && <ProfileText label={t.clients.notes} text={c.notes} />}
          </Panel>
        </Section>
      )}

      <Section title={t.clients.past}>
        {d.past.length === 0 ? <Empty>{t.clients.noBookings}</Empty> : <BookingList rows={d.past} />}
      </Section>

      {d.messages.length > 0 && (
        <Section title={t.messages.history}>
          <Panel>
            {d.messages.map((m) => (
              <Link key={m.id} to={`/admin/messages/${m.notification_id}`} className="block px-4 py-3">
                <span className="flex items-center justify-between gap-2">
                  <span className="text-xs text-mute">{formatDateTime(m.sent_at ?? m.created_at)}</span>
                  <Pill tone={m.status === "sent" ? "good" : m.status === "pending" ? "warn" : "mute"}>
                    {t.messages.status[m.status as keyof typeof t.messages.status]}
                  </Pill>
                </span>
                <span className="mt-1 line-clamp-2 block text-sm text-soft" lang="es">
                  {m.body}
                </span>
              </Link>
            ))}
          </Panel>
        </Section>
      )}

      <Form method="post" className="mt-2 flex flex-wrap items-center gap-3 text-sm text-mute">
        {alertsPaused ? (
          <>
            <span>
              {t.clients.alertsPaused} {formatLocalDate(localDate(c.alerts_paused_until!))}
            </span>
            <SubmitButton name="intent" value="resume_alerts">
              {t.clients.resumeAlerts}
            </SubmitButton>
          </>
        ) : (
          <SubmitButton name="intent" value="pause_alerts" className="btn-quiet">
            {t.clients.pauseAlerts}
          </SubmitButton>
        )}
        {c.phone && (
          <a className="btn btn-quiet" href={whatsappLink(c.phone, es.whatsapp.missYou(first))} target="_blank" rel="noreferrer">
            {t.common.whatsapp} · “{es.whatsapp.missYou(first).slice(0, 22)}…”
          </a>
        )}
      </Form>
    </>
  );
}

function ProfileText({ label, text, warn }: { label: string; text: string; warn?: boolean }) {
  return (
    <div className="px-4 py-3">
      <p className={`label ${warn ? "!text-warn" : ""}`}>{label}</p>
      <p className="mt-1 text-sm whitespace-pre-wrap text-soft">{text}</p>
    </div>
  );
}

type Pack = Route.ComponentProps["loaderData"]["packs"][number];

function PackLine({ p }: { p: Pack }) {
  const lastDay = formatLocalDate(addDays(localDate(p.expires_at), -1));
  return (
    <Link to={`/admin/packs/${p.id}`} className="flex min-h-[64px] items-center gap-3 px-4 py-3 active:bg-raise">
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium text-chalk">{p.product_name}</span>
        <span className="block truncate text-xs text-mute">
          {t.pack.validThrough} {lastDay}
          {p.reserved ? ` · ${t.pack.reserved(p.reserved)}` : ""}
        </span>
        <span className="mt-1 flex flex-wrap gap-1.5 empty:hidden">
          {p.status !== "active" && <Pill tone={p.status === "paused" ? "warn" : "mute"}>{t.status.pack[p.status]}</Pill>}
          {p.payment_status === "due" && p.status !== "cancelled" && <Pill tone="bad">{t.pack.paymentDue}</Pill>}
          {p.auto_renew === 1 && <Pill tone="chalk">↻ {t.pack.autoRenew}</Pill>}
          {p.renewed_to_id && <Pill tone="mute">{t.pack.renewed}</Pill>}
        </span>
      </span>
      <span className="text-right">
        <span className={`num block text-2xl font-semibold ${p.sessions_left !== null && p.sessions_left <= 2 ? "text-warn" : "text-chalk"}`}>
          {p.sessions_left === null ? "∞" : p.sessions_left}
        </span>
        {p.sessions_total !== null && (
          <span className="num text-xs text-mute">
            {t.common.of} {p.sessions_total}
          </span>
        )}
      </span>
    </Link>
  );
}

function BookingList({ rows }: { rows: Route.ComponentProps["loaderData"]["past"] }) {
  return (
    <Panel>
      {rows.map((b) => (
        <Link key={b.id} to={`/admin/sessions/${b.session_id}`} className="flex min-h-[52px] items-center gap-3 px-4 py-2">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium text-chalk">{formatDateTime(b.starts_at)}</span>
            <span className="block truncate text-xs text-mute">
              {b.type_name}
              {b.location ? ` · ${b.location}` : ""}
            </span>
          </span>
          <span className="flex flex-col items-end gap-1">
            <Pill tone={bookingTone(b.status)}>{t.status.booking[b.status]}</Pill>
            {b.is_trial ? <Pill tone="warn">{t.session.trial}</Pill> : null}
            {b.unpaid ? <Pill tone="bad">{t.session.unpaid}</Pill> : null}
          </span>
        </Link>
      ))}
    </Panel>
  );
}

function RequestHealth({ clientId }: { clientId: string }) {
  const f = useFetcher();
  return (
    <f.Form method="post" action="/admin/actions/booking" className="flex items-center justify-between gap-3 rounded-md bg-panel px-4 py-3">
      <span className="text-sm text-mute">{t.clients.healthNone}</span>
      <input type="hidden" name="intent" value="health_request" />
      <input type="hidden" name="client_id" value={clientId} />
      <button className="btn">{t.clients.healthRequest}</button>
    </f.Form>
  );
}

function AssignForm({
  products,
  promotions,
  today,
  actionData,
}: {
  products: Route.ComponentProps["loaderData"]["products"];
  promotions: Route.ComponentProps["loaderData"]["promotions"];
  today: string;
  actionData: Route.ComponentProps["actionData"];
}) {
  const [productId, setProductId] = useState(products[0]?.id ?? "");
  const [start, setStart] = useState(today);
  const [promoId, setPromoId] = useState("");
  const product = products.find((p) => p.id === productId);
  const promo = promotions.find((p) => p.id === promoId) ?? null;
  const e = (actionData?.errors ?? {}) as Record<string, string>;
  const open = !!actionData;
  if (products.length === 0)
    return (
      <p className="mt-3 text-sm text-mute">
        <Link to="/admin/products/new" className="underline">
          {t.products.new}
        </Link>
      </p>
    );
  const lastDay = product ? addDays(start, product.valid_days - 1) : start;
  const promos = promotions.filter((p) => !p.product_id || p.product_id === productId);
  const price = product ? discountedPrice(product.price_cents, promo) : 0;

  return (
    <details id="add-pack" className="mt-3" open={open}>
      <summary className="btn btn-primary w-full">+ {t.clients.addPack}</summary>
      <Form method="post" className="mt-3 space-y-4 rounded-md bg-panel p-4">
        <FormError error={actionData?.error} />
        <input type="hidden" name="intent" value="assign" />
        <Field label={t.pack.product} error={e.product_id}>
          <select name="product_id" className="field" value={productId} onChange={(ev) => setProductId(ev.target.value)}>
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {formatMoney(p.price_cents)}
              </option>
            ))}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t.pack.startDate} error={e.start_date}>
            <input type="date" name="start_date" className="field" value={start} onChange={(ev) => setStart(ev.target.value)} required />
          </Field>
          <Field label={t.pack.validThrough} error={e.expires_date}>
            <input type="date" name="expires_date" className="field" key={`${productId}-${start}`} defaultValue={lastDay} />
          </Field>
          {product && product.sessions_included !== null && (
            <Field label={t.pack.sessions} error={e.sessions_total}>
              <input
                type="number"
                inputMode="numeric"
                name="sessions_total"
                className="field"
                key={productId}
                defaultValue={product.sessions_included}
                min={0}
              />
            </Field>
          )}
          <Field label={t.pack.promotion} error={e.promotion_id}>
            <select name="promotion_id" className="field" value={promoId} onChange={(ev) => setPromoId(ev.target.value)}>
              <option value="">{t.common.none}</option>
              {promos.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.kind === "percent" ? `${p.value}%` : formatMoney(p.value)})
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field label={t.pack.price} error={e.price} help={t.pack.priceHelp}>
          <input name="price" inputMode="decimal" className="field" placeholder={formatMoney(price)} />
        </Field>
        <Field label={t.clients.notes} error={e.notes}>
          <input name="notes" className="field" />
        </Field>
        <div className="hair">
          <Check name="paid" label={t.pack.paidNow} help={t.pack.paidNowHelp} defaultChecked />
          <Check name="auto_renew" label={t.pack.autoRenew} help={t.pack.autoRenewHelp} />
        </div>
        <SubmitButton primary className="w-full">
          {t.common.save} · {formatMoney(price)}
        </SubmitButton>
      </Form>
    </details>
  );
}
