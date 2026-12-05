/** Timing of the background jobs (pure, tested). */
import { localDate, localTime } from "./time";

export const TICK_MS = 15 * 60_000;
export const DAILY_AT = "03:00"; // local time

/** Next quarter-hour boundary strictly after `t`. */
export function nextTick(t: number): number {
  return Math.floor(t / TICK_MS) * TICK_MS + TICK_MS;
}

/** The daily job is due once per local day, from DAILY_AT on. */
export function dailyDue(now: Date, lastDaily: string | undefined, tz: string): boolean {
  return localTime(now, tz) >= DAILY_AT && lastDaily !== localDate(now, tz);
}
