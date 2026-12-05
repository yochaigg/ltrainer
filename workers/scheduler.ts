/**
 * The app's clock. The free Workers plan allows only 5 cron triggers per account
 * (shared with your other projects), so instead a Durable Object alarm wakes up
 * every 15 minutes, runs the jobs, and sets the next alarm. Alarms don't count
 * towards the cron limit.
 *
 *  - every tick: auto-renew, prepare reminders, send email / WhatsApp API
 *  - once a day, from 03:00 Montevideo: expire packs, generate 8 weeks of sessions
 */
import { DurableObject } from "cloudflare:workers";
import { dailyJob, reminderJob } from "../app/lib/db/jobs";
import { getSettings } from "../app/lib/db/settings";
import { senders } from "../app/lib/senders.server";
import { dailyDue, nextTick } from "../app/lib/schedule";
import { localDate } from "../app/lib/time";

export class Scheduler extends DurableObject<Env> {
  /** Called from the Worker on its first request: make sure the clock is running. */
  async ensure(): Promise<void> {
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(nextTick(Date.now()));
  }

  async alarm(): Promise<void> {
    try {
      await this.tick(new Date());
    } catch (e) {
      console.error("scheduler tick failed", e);
    } finally {
      await this.ctx.storage.setAlarm(nextTick(Date.now()));
    }
  }

  async tick(now: Date) {
    const db = this.env.DB;
    const settings = await getSettings(db);
    const last = await this.ctx.storage.get<string>("lastDaily");
    if (dailyDue(now, last, settings.timezone)) {
      const r = await dailyJob(db, now);
      await this.ctx.storage.put("lastDaily", localDate(now, settings.timezone));
      console.log("daily job", JSON.stringify(r));
    }
    const r = await reminderJob(db, senders(this.env, settings), now);
    console.log("reminders", JSON.stringify(r));
    await this.ctx.storage.put("lastTick", now.toISOString());
  }

  async status() {
    const alarm = await this.ctx.storage.getAlarm();
    return {
      nextRun: alarm ? new Date(alarm).toISOString() : null,
      lastRun: (await this.ctx.storage.get<string>("lastTick")) ?? null,
      lastDaily: (await this.ctx.storage.get<string>("lastDaily")) ?? null,
    };
  }
}
