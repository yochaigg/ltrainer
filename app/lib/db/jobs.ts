import { DEFAULT_WEEKS, generateSessions, type RuleInput, type TypeInput } from "../generator";
import { todayLocal } from "../time";
import { bookClient } from "./bookings";
import { expirePacks, processAutoRenewals } from "./clientProducts";
import { deliverPending, type Senders } from "./delivery";
import { prepareReminders } from "./reminders";
import { capabilities } from "../senders.server";
import { all, stmt, tx, uid, type Db } from "./index";
import { creditSettings, getSettings } from "./settings";

export interface GenerateResult {
  created: number;
  autoBooked: number;
  notBooked: number;
}

/**
 * Create concrete sessions for the next `weeks` weeks from active rules.
 * Idempotent: UNIQUE(recurring_rule_id, starts_at) + INSERT OR IGNORE.
 * Newly created sessions with a fixed client get that client booked if they
 * have a usable credit (otherwise it shows up as an alert on Today).
 */
export async function generateUpcoming(db: Db, now = new Date(), weeks = DEFAULT_WEEKS): Promise<GenerateResult> {
  const settings = await getSettings(db);
  const rules = await all<RuleInput>(db, "SELECT * FROM recurring_rules WHERE active = 1");
  const types = await all<TypeInput>(db, "SELECT id, duration_min, active FROM session_types");
  const gen = generateSessions(rules, types, todayLocal(now, settings.timezone), {
    weeks,
    notBefore: now.toISOString(),
    tz: settings.timezone,
  });
  const ids = gen.map(() => uid());
  const results = await tx(
    db,
    gen.map((g, i) =>
      stmt(
        db,
        `INSERT OR IGNORE INTO sessions (id, session_type_id, starts_at, ends_at, capacity, location, recurring_rule_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ids[i],
        g.session_type_id,
        g.starts_at,
        g.ends_at,
        g.capacity,
        g.location,
        g.recurring_rule_id,
      ),
    ),
  );
  let created = 0;
  let autoBooked = 0;
  let notBooked = 0;
  for (let i = 0; i < gen.length; i++) {
    if ((results[i]?.meta?.changes ?? 0) === 0) continue;
    created++;
    const clientId = gen[i].client_id;
    if (!clientId) continue;
    const r = await bookClient(db, {
      sessionId: ids[i],
      clientId,
      settings: creditSettings(settings),
      trialEnabled: false, // fixed slots never use the free trial automatically
    });
    if (r.ok) autoBooked++;
    else notBooked++;
  }
  return { created, autoBooked, notBooked };
}

/** Daily job (03:00 Montevideo): auto-renew, expire packs, then generate sessions. */
export async function dailyJob(db: Db, now = new Date()) {
  const settings = await getSettings(db);
  const renewed = await processAutoRenewals(db, now, settings.timezone);
  const expired = await expirePacks(db, now.toISOString());
  const gen = await generateUpcoming(db, now);
  return { renewed, expired, ...gen };
}

/**
 * Every 15 minutes: auto-renew packs that just ran out (so the next class can
 * be booked), prepare due reminders, then send whatever can go automatically.
 */
export async function reminderJob(db: Db, x: Senders, now = new Date()) {
  const settings = await getSettings(db);
  const renewed = await processAutoRenewals(db, now, settings.timezone);
  const prepared = await prepareReminders(db, now, capabilities(x));
  const delivered = await deliverPending(db, x);
  return { renewed, ...prepared, ...delivered };
}
