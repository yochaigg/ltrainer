/** Login throttling: max 5 wrong tries per IP and 30 overall per 15 minutes. */
import { first, run, uid, type Db } from "./index";

export const WINDOW_MIN = 15;
export const PER_IP = 5;
export const OVERALL = 30;

export async function loginBlocked(db: Db, ip: string, now = new Date()): Promise<boolean> {
  const since = new Date(now.getTime() - WINDOW_MIN * 60_000).toISOString();
  const r = await first<{ mine: number; total: number }>(
    db,
    `SELECT (SELECT COUNT(*) FROM login_failures WHERE ip = ? AND at >= ?) AS mine,
            (SELECT COUNT(*) FROM login_failures WHERE at >= ?) AS total`,
    ip,
    since,
    since,
  );
  return (r?.mine ?? 0) >= PER_IP || (r?.total ?? 0) >= OVERALL;
}

export async function recordLoginFailure(db: Db, ip: string, now = new Date()) {
  await run(db, "INSERT INTO login_failures (id, ip, at) VALUES (?, ?, ?)", uid(), ip, now.toISOString());
  await run(db, "DELETE FROM login_failures WHERE at < ?", new Date(now.getTime() - 86400_000).toISOString());
}

export async function clearLoginFailures(db: Db, ip: string) {
  await run(db, "DELETE FROM login_failures WHERE ip = ?", ip);
}
