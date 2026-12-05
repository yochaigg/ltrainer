/**
 * Recurring weekly slots -> concrete sessions. Pure: the caller provides
 * rules, session types and "today" (Montevideo local date). Output rows are
 * inserted with INSERT OR IGNORE, so running it twice never duplicates
 * (UNIQUE(recurring_rule_id, starts_at)).
 */
import { addDays, addMinutes, localToUtc, TZ, weekdayMon0 } from "./time";

export interface RuleInput {
  id: string;
  session_type_id: string;
  weekday: number; // 0 = Monday
  start_time: string; // 'HH:MM' Montevideo
  location: string | null;
  capacity: number;
  client_id: string | null;
  valid_from: string; // 'YYYY-MM-DD'
  valid_until: string | null; // inclusive
  active: number | boolean;
}

export interface TypeInput {
  id: string;
  duration_min: number;
  active: number | boolean;
}

export interface GeneratedSession {
  recurring_rule_id: string;
  session_type_id: string;
  starts_at: string;
  ends_at: string;
  capacity: number;
  location: string | null;
  client_id: string | null;
  local_date: string;
}

export const DEFAULT_WEEKS = 8;

/**
 * Generate sessions for local dates [fromDate, fromDate + weeks*7).
 * Sessions whose start is before `notBefore` (UTC ISO) are skipped, so we
 * never create sessions in the past (e.g. "Generate now" in the afternoon).
 */
export function generateSessions(
  rules: RuleInput[],
  types: TypeInput[],
  fromDate: string,
  opts: { weeks?: number; notBefore?: string; tz?: string } = {},
): GeneratedSession[] {
  const weeks = opts.weeks ?? DEFAULT_WEEKS;
  const tz = opts.tz ?? TZ;
  const typeById = new Map(types.map((t) => [t.id, t]));
  const out: GeneratedSession[] = [];
  const days = weeks * 7;

  for (const rule of rules) {
    if (!rule.active) continue;
    const type = typeById.get(rule.session_type_id);
    if (!type || !type.active) continue;

    // First date >= fromDate on the rule's weekday.
    const shift = (rule.weekday - weekdayMon0(fromDate) + 7) % 7;
    for (let d = shift; d < days; d += 7) {
      const date = addDays(fromDate, d);
      if (date < rule.valid_from) continue;
      if (rule.valid_until && date > rule.valid_until) break;
      const starts_at = localToUtc(date, rule.start_time, tz);
      if (opts.notBefore && starts_at < opts.notBefore) continue;
      out.push({
        recurring_rule_id: rule.id,
        session_type_id: rule.session_type_id,
        starts_at,
        ends_at: addMinutes(starts_at, type.duration_min),
        capacity: rule.capacity,
        location: rule.location,
        client_id: rule.client_id,
        local_date: date,
      });
    }
  }
  out.sort((a, b) => (a.starts_at < b.starts_at ? -1 : a.starts_at > b.starts_at ? 1 : 0));
  return out;
}
