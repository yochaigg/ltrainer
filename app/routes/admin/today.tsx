import { Link, useFetcher } from "react-router";
import { BookingLine, HealthSend } from "~/components/booking";
import { Empty, PageHeader, Panel, Pill, Section, TypeBar } from "~/components/ui";
import { getSettings } from "~/lib/db/settings";
import { pendingAutoMessages } from "~/lib/db/reminders";
import { todayData } from "~/lib/db/today";
import { db, publicBase } from "~/lib/env.server";
import { formatMoney, formatPhone, whatsappLink } from "~/lib/format";
import { es, t } from "~/lib/i18n";
import { formatDateTime, formatLocalDate, formatShortDate, localDate, localTime } from "~/lib/time";
import type { Route } from "./+types/today";

export const meta = () => [{ title: `${t.today.title} · Ltrainer` }];

export async function loader({ request }: Route.LoaderArgs) {
  const database = db();
  const settings = await getSettings(database);
  const d = await todayData(database, new Date(), settings.timezone);
  return {
    ...d,
    reminders: await pendingAutoMessages(database),
    lateCancelHours: settings.late_cancel_hours,
    businessName: settings.business_name,
    publicBase: publicBase(request, settings.public_base_url),
    now: new Date().toISOString(),
  };
}

export default function Today({ loaderData: d }: Route.ComponentProps) {
  const a = d.alerts;
  const alertCount =
    a.unpaid.length + a.paymentDue.length + a.lowPacks.length + a.expiring.length + a.inactive.length + a.fixedNoCredit.length;

  return (
    <>
      <PageHeader
        kicker={formatLocalDate(d.today)}
        title={t.today.title}
        actions={
          <Link to={`/admin/messages/new?type=day&ref=${d.today}`} className="btn">
            {t.nav.messages}
          </Link>
        }
      />

      {d.reminders.length > 0 && (
        <Section title={t.today.remindersReady}>
          <p className="-mt-1 mb-2 text-xs text-mute">{t.today.remindersHelp}</p>
          <Panel>
            {d.reminders.map((r) => (
              <Link key={r.id} to={`/admin/messages/${r.id}`} className="flex min-h-[56px] items-center gap-3 px-4 py-2 active:bg-raise">
                <span className="min-w-0 flex-1 truncate text-sm text-chalk">{r.audience_label}</span>
                <span className="pill text-warn">{t.today.toSend(r.pending)}</span>
              </Link>
            ))}
          </Panel>
        </Section>
      )}

      {d.followups.length > 0 && (
        <Section title={t.today.followups}>
          <Panel>
            {d.followups.map((f) => (
              <FollowupRow key={f.booking_id} f={f} />
            ))}
          </Panel>
        </Section>
      )}

      <Section>
        {d.sessions.length === 0 ? (
          <Empty>{t.today.noSessions}</Empty>
        ) : (
          <div className="space-y-4">
            {d.sessions.map((s) => {
              const past = s.ends_at < d.now;
              return (
                <article key={s.id} className={`overflow-hidden rounded-md bg-panel ${s.status === "cancelled" ? "opacity-50" : ""}`}>
                  <Link to={`/admin/sessions/${s.id}`} className="flex items-stretch gap-3 px-4 pt-3 pb-2">
                    <TypeBar color={s.color} />
                    <div className="num w-[4.2rem] shrink-0 text-[1.65rem] leading-none font-semibold text-chalk">
                      {localTime(s.starts_at)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold text-chalk">{s.type_name}</p>
                      <p className="truncate text-xs text-mute">
                        {[s.location, t.kind[s.kind]].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="num text-lg text-chalk">{t.today.spots(s.booked, s.capacity)}</p>
                      {s.status === "cancelled" ? (
                        <Pill tone="bad">{t.status.session.cancelled}</Pill>
                      ) : past ? (
                        <Pill>{t.status.session.completed}</Pill>
                      ) : s.waitlisted ? (
                        <span className="text-xs text-mute">+{s.waitlisted} {t.session.waitlist.toLowerCase()}</span>
                      ) : null}
                    </div>
                  </Link>
                  <div className="hair border-t border-line">
                    {s.bookings.length === 0 ? (
                      <p className="px-4 py-3 text-sm text-mute">
                        {t.today.nobody} ·{" "}
                        <Link to={`/admin/sessions/${s.id}`} className="text-chalk underline">
                          {t.today.addClient}
                        </Link>
                      </p>
                    ) : (
                      s.bookings.map((b) => (
                        <BookingLine key={b.id} b={b} sessionStart={s.starts_at} lateCancelHours={d.lateCancelHours} />
                      ))
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </Section>

      {d.trialsUpcoming.length > 0 && (
        <Section title={t.today.trials}>
          <Panel>
            {d.trialsUpcoming.map((tr) => (
              <div key={tr.booking_id} className="px-4 py-3">
                <div className="flex items-center justify-between gap-3">
                  <Link to={`/admin/clients/${tr.client_id}`} className="min-w-0">
                    <p className="truncate font-medium text-chalk">{tr.full_name}</p>
                    <p className="text-xs text-mute">{formatDateTime(tr.starts_at)}</p>
                  </Link>
                  {tr.health_status === "signed" ? (
                    <Pill tone="good">{t.today.healthSigned}</Pill>
                  ) : (
                    <Pill tone="bad">{t.today.healthPending}</Pill>
                  )}
                </div>
                {tr.health_status !== "signed" && tr.health_token && (
                  <HealthSend
                    token={tr.health_token}
                    name={tr.full_name}
                    phone={tr.phone}
                    sessionStart={tr.starts_at}
                    businessName={d.businessName}
                    publicBase={d.publicBase}
                  />
                )}
              </div>
            ))}
          </Panel>
        </Section>
      )}

      <Section title={t.today.alerts} aside={<span className="num text-sm text-mute">{alertCount || ""}</span>}>
        {alertCount === 0 ? (
          <Empty>{t.today.noAlerts}</Empty>
        ) : (
          <div className="space-y-5">
            {a.unpaid.length > 0 && (
              <AlertGroup title={t.today.unpaid} tone="bad">
                {a.unpaid.map((u) => (
                  <AlertRow key={u.booking_id} to={`/admin/clients/${u.client_id}`} name={u.full_name} detail={`${u.type_name} · ${formatDateTime(u.starts_at)}`} />
                ))}
              </AlertGroup>
            )}
            {a.paymentDue.length > 0 && (
              <AlertGroup title={t.today.paymentDue} tone="bad">
                {a.paymentDue.map((p) => (
                  <AlertRow
                    key={p.id}
                    to={`/admin/packs/${p.id}`}
                    name={p.full_name}
                    detail={`${p.product_name} · ${formatMoney(p.amount)}`}
                    action={<PackButton id={p.id} intent="paid" label={t.today.markPaid} primary />}
                  />
                ))}
              </AlertGroup>
            )}
            {a.fixedNoCredit.length > 0 && (
              <AlertGroup title={t.today.fixedNoCredit} tone="bad">
                {a.fixedNoCredit.map((f) => (
                  <AlertRow key={f.session_id} to={`/admin/clients/${f.client_id}`} name={f.full_name} detail={formatDateTime(f.starts_at)} />
                ))}
              </AlertGroup>
            )}
            {a.lowPacks.length > 0 && (
              <AlertGroup title={t.today.lowPacks} tone="warn">
                {a.lowPacks.map((p) => (
                  <AlertRow
                    key={p.id}
                    to={`/admin/clients/${p.client_id}`}
                    name={p.full_name}
                    detail={p.product_name}
                    value={String(p.sessions_left)}
                    wa={p.phone ? whatsappLink(p.phone, es.whatsapp.lowCredits(p.full_name.split(" ")[0], p.sessions_left ?? 0)) : undefined}
                    action={<PackButton id={p.id} intent="renew_due" label={t.today.renew} />}
                  />
                ))}
              </AlertGroup>
            )}
            {a.expiring.length > 0 && (
              <AlertGroup title={t.today.expiring} tone="warn">
                {a.expiring.map((p) => (
                  <AlertRow
                    key={p.id}
                    to={`/admin/clients/${p.client_id}`}
                    name={p.full_name}
                    detail={`${p.product_name} · ${t.common.until} ${formatShortDate(new Date(Date.parse(p.expires_at) - 1).toISOString())}`}
                    action={<PackButton id={p.id} intent="renew_due" label={t.today.renew} />}
                  />
                ))}
              </AlertGroup>
            )}
            {a.inactive.length > 0 && (
              <AlertGroup title={t.today.inactive} tone="mute">
                {a.inactive.map((c) => (
                  <AlertRow
                    key={c.client_id}
                    to={`/admin/clients/${c.client_id}`}
                    name={c.full_name}
                    detail={`${t.today.lastTrained} ${c.last_attended ? t.today.daysAgo(Math.floor((Date.parse(d.now) - Date.parse(c.last_attended)) / 86400000)) : t.today.never}`}
                    wa={c.phone ? whatsappLink(c.phone, es.whatsapp.missYou(c.full_name.split(" ")[0])) : undefined}
                  />
                ))}
              </AlertGroup>
            )}
          </div>
        )}
      </Section>
    </>
  );
}

function AlertGroup({ title, tone, children }: { title: string; tone: "bad" | "warn" | "mute"; children: React.ReactNode }) {
  return (
    <div>
      <p className="mb-1.5">
        <Pill tone={tone}>{title}</Pill>
      </p>
      <Panel>{children}</Panel>
    </div>
  );
}

/** One-tap pack action (mark paid / renew) that posts to the pack page. */
function PackButton({ id, intent, label, primary }: { id: string; intent: string; label: string; primary?: boolean }) {
  const fx = useFetcher();
  return (
    <fx.Form method="post" action={`/admin/packs/${id}`}>
      {intent === "paid" && <input type="hidden" name="stay" value="1" />}
      <button name="intent" value={intent} disabled={fx.state !== "idle"} className={`btn !px-3 text-xs ${primary ? "btn-primary" : ""}`}>
        {fx.state !== "idle" ? "…" : label}
      </button>
    </fx.Form>
  );
}

function AlertRow({
  to,
  name,
  detail,
  value,
  wa,
  action,
}: {
  to: string;
  name: string;
  detail: string;
  value?: string;
  wa?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex min-h-[52px] items-center gap-3 px-4 py-2">
      <Link to={to} className="min-w-0 flex-1">
        <p className="truncate font-medium text-chalk">{name}</p>
        <p className="truncate text-xs text-mute">{detail}</p>
      </Link>
      {value && <span className="num text-2xl font-semibold text-chalk">{value}</span>}
      {wa && (
        <a href={wa} target="_blank" rel="noreferrer" className="btn !px-3 text-xs">
          {t.common.whatsapp}
        </a>
      )}
      {action}
    </div>
  );
}

function FollowupRow({ f }: { f: { booking_id: string; client_id: string; full_name: string; phone: string | null; starts_at: string; status: string } }) {
  const fx = useFetcher();
  if (fx.formData) return null; // optimistic: disappears on tap
  return (
    <div className="px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <Link to={`/admin/clients/${f.client_id}`} className="min-w-0">
          <p className="truncate font-medium text-chalk">{f.full_name}</p>
          <p className="text-xs text-mute">
            {t.session.trial} · {formatShortDate(f.starts_at)} {localTime(f.starts_at)} ·{" "}
            {t.status.booking[f.status as keyof typeof t.status.booking]}
          </p>
        </Link>
      </div>
      <fx.Form method="post" action="/admin/actions/booking" className="mt-2 flex flex-wrap gap-2">
        <input type="hidden" name="intent" value="followup" />
        <input type="hidden" name="booking_id" value={f.booking_id} />
        {f.phone && (
          <>
            <a href={`tel:${f.phone}`} className="btn">
              {t.common.call} {formatPhone(f.phone)}
            </a>
            <a href={whatsappLink(f.phone, es.whatsapp.followup(f.full_name.split(" ")[0]))} target="_blank" rel="noreferrer" className="btn">
              {t.common.whatsapp}
            </a>
          </>
        )}
        <button className="btn btn-primary">{t.today.followupDone}</button>
      </fx.Form>
    </div>
  );
}
