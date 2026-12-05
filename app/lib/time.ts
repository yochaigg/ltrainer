/**
 * Time helpers. Everything is STORED as UTC ISO strings and DISPLAYED /
 * CALCULATED in America/Montevideo. Weeks start on Monday.
 *
 * "Local date" strings are 'YYYY-MM-DD' in Montevideo; "local time" is 'HH:MM'.
 * We use Intl (not a hard-coded -03:00) so a future DST change still works.
 */
export const TZ = "America/Montevideo";

const partsFmtCache = new Map<string, Intl.DateTimeFormat>();
function partsFmt(tz: string) {
  let f = partsFmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    partsFmtCache.set(tz, f);
  }
  return f;
}

export interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

export function localParts(iso: string | Date, tz = TZ): LocalParts {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  const p: Record<string, number> = {};
  for (const { type, value } of partsFmt(tz).formatToParts(d)) {
    if (type !== "literal") p[type] = Number(value);
  }
  return {
    year: p.year,
    month: p.month,
    day: p.day,
    hour: p.hour === 24 ? 0 : p.hour,
    minute: p.minute,
    second: p.second,
  };
}

/** Offset of tz from UTC at a given instant, in minutes (Montevideo: -180). */
export function tzOffsetMinutes(at: Date, tz = TZ): number {
  const p = localParts(at, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - Math.floor(at.getTime() / 1000) * 1000) / 60000);
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

export function isLocalDate(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00Z"));
}
export function isLocalTime(s: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
}

/** Convert a Montevideo wall-clock date+time to a UTC ISO string. */
export function localToUtc(date: string, time = "00:00", tz = TZ): string {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  // Two passes handle offset changes around DST transitions.
  let off = tzOffsetMinutes(new Date(guess), tz);
  let ts = guess - off * 60000;
  const off2 = tzOffsetMinutes(new Date(ts), tz);
  if (off2 !== off) {
    off = off2;
    ts = guess - off * 60000;
  }
  return new Date(ts).toISOString();
}

/** Montevideo local date ('YYYY-MM-DD') of a UTC instant. */
export function localDate(iso: string | Date, tz = TZ): string {
  const p = localParts(iso, tz);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/** Montevideo local time ('HH:MM') of a UTC instant. */
export function localTime(iso: string | Date, tz = TZ): string {
  const p = localParts(iso, tz);
  return `${pad(p.hour)}:${pad(p.minute)}`;
}

export function todayLocal(now: Date = new Date(), tz = TZ): string {
  return localDate(now, tz);
}

/** Pure calendar arithmetic on 'YYYY-MM-DD'. */
export function addDays(date: string, n: number): string {
  const t = Date.parse(date + "T00:00:00Z") + n * 86400000;
  return new Date(t).toISOString().slice(0, 10);
}

/** 0 = Monday … 6 = Sunday. */
export function weekdayMon0(date: string): number {
  const js = new Date(date + "T00:00:00Z").getUTCDay(); // 0 = Sunday
  return (js + 6) % 7;
}

export function startOfWeek(date: string): string {
  return addDays(date, -weekdayMon0(date));
}

export function startOfMonth(date: string): string {
  return date.slice(0, 8) + "01";
}

export function addMinutes(iso: string, minutes: number): string {
  return new Date(Date.parse(iso) + minutes * 60000).toISOString();
}

export function daysBetween(fromDate: string, toDate: string): number {
  return Math.round(
    (Date.parse(toDate + "T00:00:00Z") - Date.parse(fromDate + "T00:00:00Z")) / 86400000,
  );
}

/** UTC range [start, end) covering whole Montevideo local days. */
export function localDayRangeUtc(fromDate: string, toDateExclusive: string, tz = TZ) {
  return { start: localToUtc(fromDate, "00:00", tz), end: localToUtc(toDateExclusive, "00:00", tz) };
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function weekdayName(i: number): string {
  return WEEKDAYS[i] ?? "";
}

/** "Mon 8 Dec" */
export function formatLocalDate(date: string): string {
  const [, m, d] = date.split("-").map(Number);
  return `${WEEKDAYS[weekdayMon0(date)]} ${d} ${MONTHS[m - 1]}`;
}

/** "Mon 8 Dec · 07:30" */
export function formatDateTime(iso: string): string {
  return `${formatLocalDate(localDate(iso))} · ${localTime(iso)}`;
}

/** Short "8 Dec" from an ISO instant (Montevideo). */
export function formatShortDate(iso: string): string {
  const [, m, d] = localDate(iso).split("-").map(Number);
  return `${d} ${MONTHS[m - 1]}`;
}

export function nowIso(now: Date = new Date()): string {
  return now.toISOString();
}
