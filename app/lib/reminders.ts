/**
 * When reminders and renewal nudges are due. Pure: the caller passes `now`.
 */
import { addDays, localDate, localTime, TZ } from "./time";

export interface ReminderSettings {
  dayBefore: boolean;
  dayBeforeTime: string; // 'HH:MM' Montevideo
  hoursBefore: number; // 0 = off
}

/**
 * "See you tomorrow" reminder: the class is tomorrow (local), it's already past
 * the send time today, and the class is not so close that the hours-before
 * reminder covers it.
 */
export function dayBeforeDue(sessionStart: string, now: Date, s: ReminderSettings, tz = TZ): boolean {
  if (!s.dayBefore) return false;
  const today = localDate(now, tz);
  if (localDate(sessionStart, tz) !== addDays(today, 1)) return false;
  if (localTime(now, tz) < s.dayBeforeTime) return false;
  const msLeft = Date.parse(sessionStart) - now.getTime();
  return msLeft > Math.max(s.hoursBefore, 1) * 3600_000;
}

/**
 * "In 2 hours" reminder: the class starts within `hoursBefore` hours and the
 * booking was made before that window opened (someone who booked 20 minutes
 * ago doesn't need a reminder).
 */
export function hoursBeforeDue(sessionStart: string, bookingCreated: string, now: Date, s: ReminderSettings): boolean {
  if (s.hoursBefore <= 0) return false;
  const start = Date.parse(sessionStart);
  const windowOpens = start - s.hoursBefore * 3600_000;
  return now.getTime() >= windowOpens && now.getTime() < start && Date.parse(bookingCreated) < windowOpens;
}

/** Renewal nudges only go out at a decent hour (10:00–20:59 local). */
export function isDaytime(now: Date, tz = TZ): boolean {
  const t = localTime(now, tz);
  return t >= "10:00" && t < "21:00";
}

export interface RenewalCandidate {
  sessions_left: number | null;
  expires_at: string;
  status: string;
  auto_renew: number;
  renewed_to_id: string | null;
  has_other_pack: number; // another active pack with credits for this client
}

/** Pack is running out (≤ 2 sessions or expiring within 3 days) and nothing replaces it. */
export function needsRenewalNudge(p: RenewalCandidate, now: Date): boolean {
  if (p.status !== "active" || p.auto_renew || p.renewed_to_id || p.has_other_pack) return false;
  const low = p.sessions_left !== null && p.sessions_left <= 2;
  const soon = Date.parse(p.expires_at) - now.getTime() <= 3 * 86400_000;
  return low || soon;
}

/**
 * Auto-renew is due when the pack is used up or expired and hasn't been renewed.
 * The new pack starts the day after the old one ends, or today if that's already past
 * or if it ran out of sessions early.
 */
export function autoRenewDue(
  p: { auto_renew: number; renewed_to_id: string | null; status: string; sessions_left: number | null; expires_at: string },
  now: Date,
): boolean {
  if (!p.auto_renew || p.renewed_to_id || p.status === "cancelled" || p.status === "paused") return false;
  const usedUp = p.sessions_left !== null && p.sessions_left <= 0;
  return usedUp || Date.parse(p.expires_at) <= now.getTime();
}

export function renewalStartDate(
  p: { sessions_left: number | null; expires_at: string },
  now: Date,
  tz = TZ,
): string {
  const today = localDate(now, tz);
  const usedUp = p.sessions_left !== null && p.sessions_left <= 0;
  const dayAfterEnd = localDate(p.expires_at, tz); // expires_at is local midnight after the last day
  if (usedUp) return today;
  return dayAfterEnd > today ? dayAfterEnd : today;
}
