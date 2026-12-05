import { useEffect, useState } from "react";
import { Link, useFetcher } from "react-router";
import type { BookingActionData } from "~/routes/admin/actions.booking";
import { formatPhone, whatsappLink } from "~/lib/format";
import { es, t } from "~/lib/i18n";
import { localDate, localTime, weekdayMon0 } from "~/lib/time";
import { bookingTone, Pill } from "./ui";

const ACTION = "/admin/actions/booking";

export interface BookingLite {
  id: string;
  client_id: string;
  full_name: string;
  phone: string | null;
  status: string;
  unpaid: number;
  is_trial: number;
  product_name: string | null;
  sessions_left: number | null;
  health_status: "pending" | "signed" | null;
}

/** One booking with one-tap Here / No-show and a small menu. */
export function BookingLine({
  b,
  sessionStart,
  lateCancelHours,
  compact,
}: {
  b: BookingLite;
  sessionStart: string;
  lateCancelHours: number;
  compact?: boolean;
}) {
  const f = useFetcher<BookingActionData>();
  const pendingTo = f.formData?.get("to") as string | undefined;
  const status = pendingTo ?? b.status;
  const isLate = Date.parse(sessionStart) - Date.now() < lateCancelHours * 3600_000;
  const set = (to: string) =>
    f.submit({ intent: "status", booking_id: b.id, to: status === to ? "booked" : to }, { method: "post", action: ACTION });

  const inactive = status === "cancelled" || status === "late_cancel";

  return (
    <div className={`flex items-center gap-3 px-4 ${compact ? "py-2" : "py-3"}`}>
      <div className="min-w-0 flex-1">
        <Link to={`/admin/clients/${b.client_id}`} className={`block truncate font-medium ${inactive ? "text-mute line-through" : "text-chalk"}`}>
          {b.full_name}
        </Link>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1">
          {b.is_trial ? <Pill tone="warn">{t.session.trial}</Pill> : null}
          {b.is_trial && b.health_status !== "signed" ? <Pill tone="bad">{t.today.healthPending}</Pill> : null}
          {b.unpaid ? <Pill tone="bad">{t.session.unpaid}</Pill> : null}
          {status !== "booked" && <Pill tone={bookingTone(status)}>{t.status.booking[status as keyof typeof t.status.booking]}</Pill>}
          {!b.is_trial && !b.unpaid && b.product_name && (
            <span className="truncate text-xs text-mute">
              {b.product_name}
              {b.sessions_left !== null ? ` · ${b.sessions_left} ${t.common.left}` : ""}
            </span>
          )}
        </div>
        {f.data && !f.data.ok && <p className="mt-1 text-xs text-bad">{f.data.error}</p>}
      </div>
      {!inactive ? (
        <div className="flex shrink-0 gap-1.5">
          <button
            type="button"
            onClick={() => set("attended")}
            className={`btn !px-3 ${status === "attended" ? "btn-on" : ""}`}
            aria-pressed={status === "attended"}
          >
            ✓ <span className="sr-only sm:not-sr-only">{t.today.attended}</span>
          </button>
          <button
            type="button"
            onClick={() => set("no_show")}
            className={`btn !px-3 ${status === "no_show" ? "btn-on" : ""}`}
            aria-pressed={status === "no_show"}
          >
            ✗ <span className="sr-only sm:not-sr-only">{t.today.noShow}</span>
          </button>
          <details className="relative">
            <summary className="btn !px-3" aria-label={t.common.more}>
              ⋯
            </summary>
            <div className="absolute right-0 z-30 mt-1 w-60 rounded-md border border-line bg-panel p-1 shadow-xl">
              {isLate && !b.is_trial && <p className="px-3 py-2 text-xs text-warn">{t.session.lateWarning(lateCancelHours)}</p>}
              <f.Form method="post" action={ACTION}>
                <input type="hidden" name="intent" value="cancel" />
                <input type="hidden" name="booking_id" value={b.id} />
                <button className="btn btn-quiet w-full !justify-start">{t.session.cancelBooking}</button>
                {isLate && !b.is_trial && (
                  <button name="waive" value="1" className="btn btn-quiet w-full !justify-start">
                    {t.session.cancelBooking} · {t.session.waive}
                  </button>
                )}
              </f.Form>
              {b.phone && (
                <a className="btn btn-quiet w-full !justify-start" href={whatsappLink(b.phone)} target="_blank" rel="noreferrer">
                  {t.common.whatsapp} · {formatPhone(b.phone)}
                </a>
              )}
            </div>
          </details>
        </div>
      ) : (
        <div className="flex shrink-0 gap-1.5">
          {status === "late_cancel" && (
            <button
              type="button"
              className="btn !px-3 text-xs"
              onClick={() => f.submit({ intent: "status", booking_id: b.id, to: "cancelled" }, { method: "post", action: ACTION })}
            >
              {t.session.waive}
            </button>
          )}
          <button type="button" className="btn btn-quiet !px-3 text-xs" onClick={() => set("booked")}>
            {t.today.undo}
          </button>
        </div>
      )}
    </div>
  );
}

/** Choose a client and book; offers the waitlist when full; shows the health-form link for trials. */
export function AddBooking({
  sessionId,
  sessionStart,
  clients,
  isFull,
  businessName,
  publicBase,
}: {
  sessionId: string;
  sessionStart: string;
  clients: { id: string; full_name: string; phone: string | null }[];
  isFull: boolean;
  businessName: string;
  publicBase: string;
}) {
  const f = useFetcher<BookingActionData>();
  const [clientId, setClientId] = useState("");
  const [lastToken, setLastToken] = useState<{ token: string; clientId: string } | null>(null);
  useEffect(() => {
    if (f.state === "idle" && f.data?.ok && f.data.token) setLastToken({ token: f.data.token, clientId });
    if (f.state === "idle" && f.data?.ok) setClientId("");
  }, [f.state, f.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const err = f.data && !f.data.ok ? f.data.error : null;
  const errText = err ? (t.session.errors as Record<string, string>)[err] ?? err : null;
  const trialClient = lastToken ? clients.find((c) => c.id === lastToken.clientId) : null;

  return (
    <div>
      <f.Form method="post" action={ACTION} className="flex gap-2">
        <input type="hidden" name="session_id" value={sessionId} />
        <select
          name="client_id"
          className="field flex-1"
          value={clientId}
          onChange={(e) => setClientId(e.target.value)}
          required
          aria-label={t.session.chooseClient}
        >
          <option value="">{t.session.chooseClient}</option>
          {clients.map((c) => (
            <option key={c.id} value={c.id}>
              {c.full_name}
            </option>
          ))}
        </select>
        {isFull ? (
          <button name="intent" value="waitlist" className="btn" disabled={!clientId || f.state !== "idle"}>
            {t.session.addWaitlist}
          </button>
        ) : (
          <button name="intent" value="book" className="btn btn-primary" disabled={!clientId || f.state !== "idle"}>
            {t.session.book}
          </button>
        )}
      </f.Form>
      {isFull && <p className="mt-2 text-xs text-mute">{t.session.full}</p>}
      {errText && (
        <div className="mt-2 text-sm text-bad">
          {errText}{" "}
          {err === "no_credit" && clientId && (
            <Link className="underline" to={`/admin/clients/${clientId}#add-pack`}>
              {t.clients.addPack}
            </Link>
          )}
          {err === "session_full" && clientId && (
            <button
              type="button"
              className="underline"
              onClick={() => f.submit({ intent: "waitlist", session_id: sessionId, client_id: clientId }, { method: "post", action: ACTION })}
            >
              {t.session.addWaitlist}
            </button>
          )}
        </div>
      )}
      {lastToken && trialClient && (
        <HealthSend
          token={lastToken.token}
          name={trialClient.full_name}
          phone={trialClient.phone}
          sessionStart={sessionStart}
          businessName={businessName}
          publicBase={publicBase}
        />
      )}
    </div>
  );
}

export function healthUrl(base: string, token: string) {
  return `${base}/salud/${token}`;
}

/** One tap: opens WhatsApp with the health-form link prefilled (Spanish). */
export function HealthSend({
  token,
  name,
  phone,
  sessionStart,
  businessName,
  publicBase,
}: {
  token: string;
  name: string;
  phone: string | null;
  sessionStart: string | null;
  businessName: string;
  publicBase: string;
}) {
  const f = useFetcher();
  const url = healthUrl(publicBase, token);
  const first = name.split(" ")[0] ?? name;
  const when = sessionStart
    ? es.when(weekdayMon0(localDate(sessionStart)), localDate(sessionStart), localTime(sessionStart))
    : "";
  const msg = es.whatsapp.healthForm(first, businessName, url, when);
  return (
    <div className="mt-3 rounded-md border border-line p-3">
      <p className="text-sm text-chalk">{t.today.sendHealth}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {phone && (
          <a
            className="btn btn-primary"
            href={whatsappLink(phone, msg)}
            target="_blank"
            rel="noreferrer"
            onClick={() => f.submit({ intent: "health_sent", token }, { method: "post", action: ACTION })}
          >
            {t.common.whatsapp}
          </a>
        )}
        <CopyLink text={url} />
      </div>
    </div>
  );
}

function CopyLink({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {
          window.prompt("", text);
        }
      }}
    >
      {done ? t.common.copied : t.common.copy}
    </button>
  );
}
