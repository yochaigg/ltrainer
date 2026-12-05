import { Link } from "react-router";
import { ProductsNav } from "~/components/products-nav";
import { Empty, PageHeader, Section } from "~/components/ui";
import { monthReport } from "~/lib/db/reports";
import { getSettings } from "~/lib/db/settings";
import { db } from "~/lib/env.server";
import { formatMoney } from "~/lib/format";
import { t } from "~/lib/i18n";
import { todayLocal, weekdayName } from "~/lib/time";
import type { Route } from "./+types/reports";

export const meta = () => [{ title: `${t.reports.title} · Ltrainer` }];

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const shift = (m: string, n: number) => {
  const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1));
  return d.toISOString().slice(0, 7);
};

export async function loader({ request }: Route.LoaderArgs) {
  const database = db();
  const s = await getSettings(database);
  const current = todayLocal(new Date(), s.timezone).slice(0, 7);
  const q = new URL(request.url).searchParams.get("month") ?? "";
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(q) && q <= current ? q : current;
  const now = new Date();
  const [r, prev] = await Promise.all([monthReport(database, month, now, s.timezone), monthReport(database, shift(month, -1), now, s.timezone)]);
  return { r, prev, month, current };
}

const pct = (x: number | null) => (x === null ? "—" : `${Math.round(x * 100)}%`);

export default function Reports({ loaderData: { r, prev, month, current } }: Route.ComponentProps) {
  const delta = r.money.net - prev.money.net;
  const maxProduct = Math.max(1, ...r.byProduct.map((p) => p.cents));
  const maxType = Math.max(1, ...r.byType.map((x) => x.attended));
  const isCurrent = month === current;

  return (
    <>
      <PageHeader title={t.products.title} />
      <ProductsNav />

      {/* Month switcher */}
      <div className="mb-6 flex items-center justify-between gap-2">
        <Link to={`?month=${shift(month, -1)}`} className="btn !px-3" aria-label="Previous month">
          ←
        </Link>
        <div className="text-center">
          <p className="font-display text-lg font-semibold text-chalk">{monthLabel(month)}</p>
          {isCurrent && <p className="text-xs text-mute">{t.reports.soFar}</p>}
        </div>
        {isCurrent ? (
          <span className="btn !px-3 opacity-30" aria-hidden>
            →
          </span>
        ) : (
          <Link to={`?month=${shift(month, 1)}`} className="btn !px-3" aria-label="Next month">
            →
          </Link>
        )}
      </div>

      {/* Hero: the one number */}
      <div className="mb-8">
        <p className="label">{t.reports.net}</p>
        <p className="mt-1 text-5xl leading-none font-semibold tracking-tight text-chalk">{formatMoney(r.money.net)}</p>
        <p className="mt-2 text-sm text-mute">
          <span className={delta > 0 ? "text-good" : delta < 0 ? "text-bad" : ""}>
            {delta > 0 ? "▲ +" : delta < 0 ? "▼ −" : ""}
            {formatMoney(Math.abs(delta))}
          </span>{" "}
          {t.reports.vsPrev("")}
        </p>
      </div>

      <Section title={t.reports.money}>
        <Tiles>
          <Tile label={t.reports.collected} value={formatMoney(r.money.collected)} sub={t.reports.packsSold(r.money.packsSold)} />
          <Tile label={t.reports.refunds} value={formatMoney(r.money.refunds)} />
          <Tile label={t.reports.discounts} value={formatMoney(r.money.discounts)} />
          <Tile label={t.reports.outstanding} value={formatMoney(r.money.due)} sub={t.reports.outstandingSub(r.money.dueCount)} warn={r.money.due > 0} />
        </Tiles>
        {r.byProduct.length > 0 && (
          <MeterList
            title={t.reports.byProduct}
            rows={r.byProduct.map((p) => ({ key: p.name, name: p.name, sub: `× ${p.count}`, value: formatMoney(p.cents), ratio: p.cents / maxProduct }))}
          />
        )}
      </Section>

      <Section title={t.reports.classes}>
        {r.classes.held === 0 ? (
          <Empty>{t.reports.nothing}</Empty>
        ) : (
          <>
            <Tiles>
              <Tile label={t.reports.held} value={r.classes.held} sub={t.reports.cancelledSub(r.classes.cancelled)} />
              <Tile
                label={t.reports.attendance}
                value={pct(r.classes.attendanceRate)}
                sub={t.reports.attendanceSub(r.classes.attended, r.classes.noShow)}
                delta={diffPts(r.classes.attendanceRate, prev.classes.attendanceRate)}
              />
              <Tile label={t.reports.fill} value={pct(r.classes.fillRate)} sub={t.reports.fillSub} delta={diffPts(r.classes.fillRate, prev.classes.fillRate)} />
              <Tile label={t.reports.lateCancels} value={r.classes.lateCancel} sub={t.reports.lateSub(r.classes.cancelledByClient)} />
            </Tiles>
            {r.bySlot.length > 0 && (
              <MeterList
                title={t.reports.bySlot}
                help={t.reports.bySlotHelp}
                rows={r.bySlot.map((x) => ({
                  key: x.key,
                  name: `${weekdayName(x.weekday).slice(0, 3)} ${x.time}`,
                  sub: t.reports.sessionsN(x.sessions),
                  value: pct(x.capacity ? x.taken / x.capacity : null),
                  ratio: x.capacity ? x.taken / x.capacity : 0,
                  title: `${x.taken} / ${x.capacity}`,
                }))}
              />
            )}
            {r.byType.length > 1 && (
              <MeterList
                title={t.reports.byType}
                rows={r.byType.map((x) => ({ key: x.name, name: x.name, sub: t.reports.sessionsN(x.sessions), value: String(x.attended), ratio: x.attended / maxType }))}
              />
            )}
          </>
        )}
      </Section>

      <Section title={t.reports.clients}>
        <Tiles>
          <Tile label={t.reports.trained} value={r.clients.trained} delta={diffCount(r.clients.trained, prev.clients.trained)} />
          <Tile label={t.reports.newClients} value={r.clients.newClients} />
          <Tile
            label={t.reports.trials}
            value={pct(r.clients.trials ? r.clients.trialsConverted / r.clients.trials : null)}
            sub={t.reports.trialsSub(r.clients.trialsConverted, r.clients.trials)}
          />
        </Tiles>
      </Section>
    </>
  );
}

function diffPts(a: number | null, b: number | null) {
  if (a === null || b === null) return undefined;
  const d = Math.round((a - b) * 100);
  return { text: `${d > 0 ? "+" : d < 0 ? "−" : "±"}${Math.abs(d)} pts`, dir: Math.sign(d) };
}
function diffCount(a: number, b: number) {
  const d = a - b;
  return { text: `${d > 0 ? "+" : d < 0 ? "−" : "±"}${Math.abs(d)}`, dir: Math.sign(d) };
}

function Tiles({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-2 gap-px overflow-hidden rounded-md bg-line [&>*:last-child:nth-child(odd)]:col-span-2">{children}</div>;
}

function Tile({
  label,
  value,
  sub,
  delta,
  warn,
}: {
  label: string;
  value: React.ReactNode;
  sub?: string;
  delta?: { text: string; dir: number };
  warn?: boolean;
}) {
  return (
    <div className="min-w-0 bg-panel px-4 py-3">
      <p className="label">{label}</p>
      <p className={`mt-1 truncate text-2xl font-semibold ${warn ? "text-warn" : "text-chalk"}`}>{value}</p>
      {delta && (
        <p className={`text-xs ${delta.dir > 0 ? "text-good" : delta.dir < 0 ? "text-bad" : "text-mute"}`}>
          {delta.dir > 0 ? "▲" : delta.dir < 0 ? "▼" : "•"} {delta.text} <span className="text-mute">{t.reports.vsPrev("").trim()}</span>
        </p>
      )}
      {sub && <p className="mt-0.5 truncate text-xs text-mute">{sub}</p>}
    </div>
  );
}

/** Name, bar and figure per row; one neutral hue on a same-hue track. Figures are text, so the bar is never the only carrier. */
function MeterList({
  title,
  help,
  rows,
}: {
  title: string;
  help?: string;
  rows: { key: string; name: string; sub?: string; value: string; ratio: number; title?: string }[];
}) {
  return (
    <div className="mt-5">
      <p className="label mb-1">{title}</p>
      {help && <p className="mb-2 text-xs text-mute">{help}</p>}
      <ul className="hair rounded-md bg-panel">
        {rows.map((x) => (
          <li key={x.key} className="px-4 py-2.5" title={x.title}>
            <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate text-sm text-chalk">
                {x.name} {x.sub && <span className="text-xs text-mute">{x.sub}</span>}
              </span>
              <span className="num text-sm font-semibold text-chalk">{x.value}</span>
            </div>
            <div className="mt-1.5 h-1.5 rounded-full bg-raise">
              <div className="h-full rounded-full bg-soft" style={{ width: `${Math.max(0, Math.min(1, x.ratio)) * 100}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
