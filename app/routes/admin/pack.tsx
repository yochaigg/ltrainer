import { data, Form, Link } from "react-router";
import { Empty, Field, FormError, PageHeader, Panel, Pill, Section, Stat, SubmitButton } from "~/components/ui";
import { suggestedRefundCents } from "~/lib/credits";
import {
  adjustCredits,
  cancelPack,
  creditLedger,
  editClientProduct,
  getClientProduct,
  renewPack,
  setAutoRenew,
  setPackPaused,
  setPaymentStatus,
} from "~/lib/db/clientProducts";
import { getClient } from "~/lib/db/clients";
import { getSettings } from "~/lib/db/settings";
import { db, redirectOk } from "~/lib/env.server";
import { centsToInput, formatMoney } from "~/lib/format";
import { t } from "~/lib/i18n";
import { addDays, formatDateTime, formatLocalDate, localDate, localToUtc } from "~/lib/time";
import { adjustSchema, editPackSchema, parseForm, refundSchema } from "~/lib/validation";
import type { Route } from "./+types/pack";

export const meta = () => [{ title: `${t.pack.edit} · Ltrainer` }];

export async function loader({ params }: Route.LoaderArgs) {
  const database = db();
  const pack = await getClientProduct(database, params.id);
  if (!pack) throw data(t.common.notFound, { status: 404 });
  const client = await getClient(database, pack.client_id);
  const events = (await creditLedger(database, { clientId: pack.client_id, limit: 500 })).filter((e) => e.client_product_id === pack.id);
  const paid = pack.paid_cents ?? pack.price_cents ?? 0;
  const suggested = Math.min(
    paid - pack.refunded_cents,
    suggestedRefundCents({
      paidCents: paid,
      sessionsTotal: pack.sessions_total,
      sessionsLeft: pack.sessions_left,
      startsAt: pack.starts_at,
      expiresAt: pack.expires_at,
      now: new Date().toISOString(),
    }),
  );
  return { pack, client: client!, events, suggested: Math.max(0, suggested) };
}

export async function action({ request, params }: Route.ActionArgs) {
  const database = db();
  const fd = await request.formData();
  const intent = fd.get("intent");
  const pack = await getClientProduct(database, params.id);
  if (!pack) throw data(t.common.notFound, { status: 404 });
  const back = `/admin/packs/${pack.id}`;
  const settings = await getSettings(database);
  try {
    if (intent === "edit") {
      const p = parseForm(editPackSchema, fd);
      if (!p.ok) return data({ form: "edit", errors: p.errors, error: null }, { status: 400 });
      if (p.data.last_day < p.data.start_date) return data({ form: "edit", errors: { last_day: t.errors.date }, error: null }, { status: 400 });
      await editClientProduct(database, pack.id, {
        starts_at: localToUtc(p.data.start_date, "00:00", settings.timezone),
        expires_at: localToUtc(addDays(p.data.last_day, 1), "00:00", settings.timezone),
        sessions_left: pack.sessions_left === null ? null : (p.data.sessions_left ?? pack.sessions_left),
        notes: p.data.notes,
      });
      return redirectOk(back, t.common.saved);
    }
    if (intent === "adjust") {
      const p = parseForm(adjustSchema, fd);
      if (!p.ok) return data({ form: "adjust", errors: p.errors, error: null }, { status: 400 });
      await adjustCredits(database, pack.id, p.data.delta, p.data.reason);
      return redirectOk(back, t.common.saved);
    }
    if (intent === "paid" || intent === "due") {
      await setPaymentStatus(database, pack.id, intent);
      if (fd.get("stay") === "1") return { form: null, errors: {}, error: null }; // one-tap from Today
      return redirectOk(back, t.common.saved);
    }
    if (intent === "auto_on" || intent === "auto_off") {
      await setAutoRenew(database, pack.id, intent === "auto_on");
      return redirectOk(back, t.common.saved);
    }
    if (intent === "renew_paid" || intent === "renew_due") {
      const id = await renewPack(database, pack.id, { paid: intent === "renew_paid", tz: settings.timezone });
      return redirectOk(`/admin/packs/${id}`, t.pack.renewed);
    }
    if (intent === "pause" || intent === "resume") {
      await setPackPaused(database, pack.id, intent === "pause");
      return redirectOk(back, t.common.saved);
    }
    if (intent === "refund") {
      const p = parseForm(refundSchema, fd);
      if (!p.ok) return data({ form: "refund", errors: p.errors, error: null }, { status: 400 });
      await cancelPack(database, pack.id, p.data.refund ?? 0, p.data.reason);
      return redirectOk(`/admin/clients/${pack.client_id}`, t.status.pack.cancelled);
    }
  } catch (e) {
    return data({ form: String(intent), errors: {}, error: (e as Error).message }, { status: 400 });
  }
  return data({ form: null, errors: {}, error: t.errors.invalid }, { status: 400 });
}

export default function PackPage({ loaderData: d, actionData }: Route.ComponentProps) {
  const p = d.pack;
  const errs = (form: string) => (actionData?.form === form ? (actionData.errors as Record<string, string>) : {});
  const err = (form: string) => (actionData?.form === form ? actionData.error : null);
  const lastDay = addDays(localDate(p.expires_at), -1);
  const paid = p.paid_cents ?? p.price_cents;
  const editable = p.status !== "cancelled";

  return (
    <>
      <PageHeader back={`/admin/clients/${p.client_id}`} kicker={d.client.full_name} title={p.product_name} />
      <div className="-mt-3 mb-6 flex flex-wrap gap-2">
        <Pill tone={p.status === "active" ? "good" : p.status === "paused" ? "warn" : "mute"}>{t.status.pack[p.status]}</Pill>
        {p.promotion_name && <Pill tone="chalk">{p.promotion_name}</Pill>}
      </div>

      <div className="mb-7 grid grid-cols-2 divide-x divide-line overflow-hidden rounded-md bg-panel sm:grid-cols-4">
        <Stat
          label={t.pack.sessionsLeft}
          value={p.sessions_left === null ? "∞" : p.sessions_left}
          sub={p.sessions_total !== null ? `${t.common.of} ${p.sessions_total}${p.reserved ? ` · ${p.reserved} res.` : ""}` : undefined}
        />
        <Stat label={t.pack.validThrough} value={formatLocalDate(lastDay)} sub={`${t.common.from} ${formatLocalDate(localDate(p.starts_at))}`} />
        <Stat label={t.pack.paid} value={formatMoney(paid)} sub={p.price_cents !== paid ? `${t.pack.listPrice} ${formatMoney(p.price_cents)}` : undefined} />
        <Stat label={t.pack.refunded} value={formatMoney(p.refunded_cents)} sub={p.refund_reason ?? undefined} />
      </div>

      <Section title={t.pack.paymentRenewal}>
        <FormError error={err("paid") || err("due") || err("auto_on") || err("auto_off") || err("renew_paid") || err("renew_due")} />
        <Panel>
          <Form method="post" className="flex min-h-[60px] items-center gap-3 px-4 py-2">
            <span className="min-w-0 flex-1">
              {p.payment_status === "due" ? (
                <Pill tone="bad">{t.pack.paymentDue}</Pill>
              ) : (
                <span className="text-sm text-soft">{p.paid_at ? t.pack.paidOn(formatDateTime(p.paid_at)) : t.pack.paid}</span>
              )}
            </span>
            {p.status !== "cancelled" &&
              (p.payment_status === "due" ? (
                <SubmitButton primary name="intent" value="paid">
                  {t.pack.markPaid}
                </SubmitButton>
              ) : (
                <SubmitButton quiet name="intent" value="due">
                  {t.pack.markDue}
                </SubmitButton>
              ))}
          </Form>
          {p.renewed_to_id ? (
            <Link to={`/admin/packs/${p.renewed_to_id}`} className="flex min-h-[56px] items-center px-4 text-sm font-medium text-chalk underline-offset-4 active:bg-raise">
              ↻ {t.pack.renewedTo} →
            </Link>
          ) : (
            p.status !== "cancelled" && (
              <>
                <Form method="post" className="flex min-h-[60px] items-center gap-3 px-4 py-2">
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm text-chalk">{p.auto_renew ? t.pack.autoRenewOn : t.pack.autoRenewOff}</span>
                    <span className="block text-xs text-mute">{t.pack.autoRenewHelp}</span>
                  </span>
                  <SubmitButton quiet name="intent" value={p.auto_renew ? "auto_off" : "auto_on"}>
                    {p.auto_renew ? t.pack.turnOff : t.pack.turnOn}
                  </SubmitButton>
                </Form>
                <Form method="post" className="space-y-3 px-4 py-3">
                  <p className="text-xs text-mute">{t.pack.renewHelp}</p>
                  <div className="grid grid-cols-2 gap-2">
                    <SubmitButton primary name="intent" value="renew_paid">
                      {t.pack.renewPaid}
                    </SubmitButton>
                    <SubmitButton name="intent" value="renew_due">
                      {t.pack.renewDue}
                    </SubmitButton>
                  </div>
                </Form>
              </>
            )
          )}
        </Panel>
      </Section>

      {editable && p.sessions_left !== null && (
        <Section title={t.pack.adjust}>
          <Form method="post" className="space-y-3 rounded-md bg-panel p-4">
            <FormError error={err("adjust")} />
            <input type="hidden" name="intent" value="adjust" />
            <div className="grid grid-cols-[7rem_1fr] gap-3">
              <Field label={t.pack.adjustDelta} error={errs("adjust").delta}>
                <input name="delta" className="field num" placeholder="+1 / -1" required pattern="[+\-]?[0-9]+" />
              </Field>
              <Field label={t.pack.adjustReason} error={errs("adjust").reason}>
                <input name="reason" className="field" required placeholder="bonus, correction…" />
              </Field>
            </div>
            <SubmitButton primary>{t.common.save}</SubmitButton>
          </Form>
        </Section>
      )}

      {editable && (
        <Section title={t.pack.edit}>
          <Form method="post" className="space-y-3 rounded-md bg-panel p-4">
            <FormError error={err("edit")} />
            <input type="hidden" name="intent" value="edit" />
            <div className="grid grid-cols-2 gap-3">
              <Field label={t.pack.startDate} error={errs("edit").start_date}>
                <input type="date" name="start_date" className="field" defaultValue={localDate(p.starts_at)} required />
              </Field>
              <Field label={t.pack.validThrough} error={errs("edit").last_day}>
                <input type="date" name="last_day" className="field" defaultValue={lastDay} required />
              </Field>
              {p.sessions_left !== null && (
                <Field label={t.pack.sessionsLeft} error={errs("edit").sessions_left}>
                  <input type="number" inputMode="numeric" name="sessions_left" className="field" defaultValue={p.sessions_left} min={0} />
                </Field>
              )}
            </div>
            <Field label={t.clients.notes} error={errs("edit").notes}>
              <input name="notes" className="field" defaultValue={p.notes ?? ""} />
            </Field>
            <div className="flex flex-wrap gap-2">
              <SubmitButton primary>{t.common.save}</SubmitButton>
              {p.status === "paused" ? (
                <SubmitButton name="intent" value="resume">
                  {t.pack.resume}
                </SubmitButton>
              ) : p.status === "active" ? (
                <SubmitButton name="intent" value="pause">
                  {t.pack.pause}
                </SubmitButton>
              ) : null}
            </div>
          </Form>
        </Section>
      )}

      {editable && (
        <Section title={t.pack.cancelRefund}>
          <Form method="post" className="space-y-3 rounded-md border border-line p-4">
            <FormError error={err("refund")} />
            <input type="hidden" name="intent" value="refund" />
            <Field label={t.pack.refundAmount} error={errs("refund").refund} help={`${t.pack.refundSuggested}: ${formatMoney(d.suggested)}`}>
              <input name="refund" inputMode="decimal" className="field" defaultValue={centsToInput(d.suggested)} />
            </Field>
            <Field label={t.pack.refundReason} error={errs("refund").reason}>
              <input name="reason" className="field" required />
            </Field>
            <SubmitButton danger confirm={t.common.confirm}>
              {t.pack.cancelRefund}
            </SubmitButton>
          </Form>
        </Section>
      )}

      <Section title={t.pack.history}>
        {d.events.length === 0 ? (
          <Empty>{t.ledger.empty}</Empty>
        ) : (
          <Panel>
            {d.events.map((e) => (
              <div key={e.id} className="flex min-h-[48px] items-center gap-3 px-4 py-2">
                <span className={`num w-12 text-lg font-semibold ${e.delta < 0 ? "text-bad" : "text-good"}`}>
                  {e.delta > 0 ? `+${e.delta}` : e.delta}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-chalk">{e.reason}</span>
                  <span className="text-xs text-mute">{formatDateTime(e.created_at)}</span>
                </span>
              </div>
            ))}
          </Panel>
        )}
      </Section>
    </>
  );
}
