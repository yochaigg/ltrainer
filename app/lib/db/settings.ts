import type { CreditSettings } from "../credits";
import { all, run, type Db } from "./index";

export interface Settings {
  timezone: string;
  business_name: string;
  late_cancel_hours: number;
  no_show_uses_credit: boolean;
  default_alert_days: number;
  bank_details: string;
  trial_enabled: boolean;
  public_base_url: string;
}

export const EDITABLE_SETTINGS = [
  "business_name",
  "late_cancel_hours",
  "no_show_uses_credit",
  "default_alert_days",
  "bank_details",
  "trial_enabled",
  "public_base_url",
] as const;

export async function getRawSettings(db: Db): Promise<Record<string, string>> {
  const rows = await all<{ key: string; value: string }>(db, "SELECT key, value FROM settings");
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

export async function getSettings(db: Db): Promise<Settings> {
  const r = await getRawSettings(db);
  const int = (v: string | undefined, d: number) => {
    const n = Number.parseInt(v ?? "", 10);
    return Number.isFinite(n) ? n : d;
  };
  return {
    timezone: r.timezone || "America/Montevideo",
    business_name: r.business_name || "Ltrainer",
    late_cancel_hours: int(r.late_cancel_hours, 24),
    no_show_uses_credit: (r.no_show_uses_credit ?? "1") === "1",
    default_alert_days: int(r.default_alert_days, 7),
    bank_details: r.bank_details ?? "",
    trial_enabled: (r.trial_enabled ?? "1") === "1",
    public_base_url: r.public_base_url ?? "",
  };
}

export function creditSettings(s: Settings): CreditSettings {
  return { lateCancelHours: s.late_cancel_hours, noShowUsesCredit: s.no_show_uses_credit };
}

export async function setSetting(db: Db, key: string, value: string) {
  await run(
    db,
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    key,
    value,
  );
}
