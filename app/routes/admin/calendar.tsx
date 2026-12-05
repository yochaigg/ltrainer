import { Form, Link } from "react-router";
import { Empty, PageHeader, Pill, SubmitButton } from "~/components/ui";
import { listSessionsBetween, type SessionRow } from "~/lib/db/sessions";
import { getSettings } from "~/lib/db/settings";
import { db } from "~/lib/env.server";
import { t } from "~/lib/i18n";
import {
  addDays,
  formatLocalDate,
  isLocalDate,
  localDate,
  localDayRangeUtc,
  localTime,
  startOfWeek,
  todayLocal,
  weekdayName,
} from "~/lib/time";
import type { Route } from "./+types/calendar";

export const meta = () => [{ title: `${t.calendar.title} · Ltrainer` }];

export async function loader({ request }: Route.LoaderArgs) {
  const database = db();
  const settings = await getSettings(database);
  const url = new URL(request.url);
  const today = todayLocal(new Date(), settings.timezone);
  const w = url.searchParams.get("week");
  const weekStart = startOfWeek(w && isLocalDate(w) ? w : today);
  const { start, end } = localDayRangeUtc(weekStart, addDays(weekStart, 7), settings.timezone);
  const sessions = await listSessionsBetween(database, start, end);
  return { weekStart, today, sessions };
}

export default function Calendar({ loaderData: d }: Route.ComponentProps) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(d.weekStart, i));
  const byDay = new Map<string, SessionRow[]>(days.map((day) => [day, []]));
  for (const s of d.sessions) byDay.get(localDate(s.starts_at))?.push(s);
  const endLabel = formatLocalDate(addDays(d.weekStart, 6));
  const isThisWeek = d.weekStart === startOfWeek(d.today);

  return (
    <>
      <PageHeader
        kicker={`${formatLocalDate(d.weekStart)} – ${endLabel}`}
        title={t.calendar.title}
        actions={
          <Link to="/admin/sessions/new" className="btn btn-primary">
            + <span className="hidden sm:inline">{t.calendar.newSession}</span>
          </Link>
        }
      />

      <div className="mb-5 flex items-center gap-2">
        <Link to={`?week=${addDays(d.weekStart, -7)}`} className="btn !px-3" aria-label={t.calendar.prev}>
          ←
        </Link>
        <Link to={`?week=${d.today}`} className={`btn ${isThisWeek ? "btn-on" : ""}`}>
          {t.calendar.thisWeek}
        </Link>
        <Link to={`?week=${addDays(d.weekStart, 7)}`} className="btn !px-3" aria-label={t.calendar.next}>
          →
        </Link>
        <div className="ml-auto flex gap-2">
          <Link to="/admin/schedule" className="btn">
            {t.calendar.schedule}
          </Link>
        </div>
      </div>

      {/* Mobile: day-by-day list */}
      <div className="space-y-6 lg:hidden">
        {days.map((day) => {
          const list = byDay.get(day)!;
          const isToday = day === d.today;
          return (
            <section key={day}>
              <h2 className={`mb-2 flex items-baseline gap-2 text-sm font-semibold ${isToday ? "text-chalk" : "text-mute"}`}>
                <span className="display text-lg">{formatLocalDate(day)}</span>
                {isToday && <Pill tone="chalk">{t.common.today}</Pill>}
              </h2>
              {list.length === 0 ? (
                <p className="border-l border-line pl-4 text-sm text-[#5d6068]">—</p>
              ) : (
                <div className="hair overflow-hidden rounded-md bg-panel">
                  {list.map((s) => (
                    <SessionLine key={s.id} s={s} />
                  ))}
                </div>
              )}
            </section>
          );
        })}
      </div>

      {/* Desktop: grid */}
      <div className="hidden grid-cols-7 gap-px overflow-hidden rounded-md border border-line bg-line lg:grid">
        {days.map((day, i) => (
          <div key={day} className={`min-h-[22rem] bg-ink p-2 ${day === d.today ? "bg-panel" : ""}`}>
            <p className="label mb-2">
              {weekdayName(i)} <span className="num text-sm text-chalk">{Number(day.slice(8))}</span>
            </p>
            <div className="space-y-1.5">
              {byDay.get(day)!.map((s) => (
                <Link
                  key={s.id}
                  to={`/admin/sessions/${s.id}`}
                  className={`block rounded border-l-[3px] bg-panel px-2 py-1.5 text-xs hover:bg-raise ${s.status === "cancelled" ? "line-through opacity-50" : ""}`}
                  style={{ borderLeftColor: s.color ?? "#4a4d55" }}
                >
                  <span className="num block text-sm font-semibold text-chalk">{localTime(s.starts_at)}</span>
                  <span className="block truncate text-soft">{s.type_name}</span>
                  <span className="num text-mute">
                    {s.booked}/{s.capacity}
                  </span>
                </Link>
              ))}
            </div>
          </div>
        ))}
      </div>

      {d.sessions.length === 0 && (
        <div className="mt-6">
          <Empty>{t.calendar.empty}</Empty>
        </div>
      )}

      <Form method="post" action="/admin/actions/generate" className="mt-8">
        <input type="hidden" name="back" value={`/admin/calendar?week=${d.weekStart}`} />
        <SubmitButton className="w-full sm:w-auto">{t.calendar.generate}</SubmitButton>
        <p className="mt-2 text-xs text-mute">{t.schedule.help}</p>
      </Form>
    </>
  );
}

function SessionLine({ s }: { s: SessionRow }) {
  const full = s.booked >= s.capacity;
  return (
    <Link to={`/admin/sessions/${s.id}`} className={`flex min-h-[60px] items-center gap-3 px-4 py-3 active:bg-raise ${s.status === "cancelled" ? "opacity-50" : ""}`}>
      <span className="w-[3px] self-stretch rounded-full" style={{ background: s.color ?? "#4a4d55" }} />
      <span className="num w-14 text-xl font-semibold text-chalk">{localTime(s.starts_at)}</span>
      <span className="min-w-0 flex-1">
        <span className={`block truncate font-medium text-chalk ${s.status === "cancelled" ? "line-through" : ""}`}>{s.type_name}</span>
        <span className="block truncate text-xs text-mute">{[s.location, t.kind[s.kind]].filter(Boolean).join(" · ")}</span>
      </span>
      <span className="text-right">
        <span className="num block text-lg text-chalk">
          {s.booked}/{s.capacity}
        </span>
        {s.status === "cancelled" ? (
          <Pill tone="bad">{t.status.session.cancelled}</Pill>
        ) : full ? (
          <Pill tone="warn">{t.calendar.full}</Pill>
        ) : null}
      </span>
    </Link>
  );
}
