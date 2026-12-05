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
  reminder_day_before: boolean;
  reminder_day_before_time: string;
  reminder_hours_before: number;
  renewal_nudge: boolean;
  wa_template_day_before: string;
  wa_template_hours_before: string;
  wa_template_renewal: string;
  wa_template_language: string;
  reminder_email: boolean;
  reminder_whatsapp: boolean;
  email_from: string;
  email_reply_to: string;
}

export const EDITABLE_SETTINGS = [
  "business_name",
  "late_cancel_hours",
  "no_show_uses_credit",
  "default_alert_days",
  "bank_details",
  "trial_enabled",
  "public_base_url",
  "reminder_day_before",
  "reminder_day_before_time",
  "reminder_hours_before",
  "renewal_nudge",
  "wa_template_day_before",
  "wa_template_hours_before",
  "wa_template_renewal",
  "wa_template_language",
  "reminder_email",
  "reminder_whatsapp",
  "email_from",
  "email_reply_to",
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
    reminder_day_before: (r.reminder_day_before ?? "1") === "1",
    reminder_day_before_time: /^\d{2}:\d{2}$/.test(r.reminder_day_before_time ?? "") ? r.reminder_day_before_time : "19:00",
    reminder_hours_before: int(r.reminder_hours_before, 2),
    renewal_nudge: (r.renewal_nudge ?? "1") === "1",
    wa_template_day_before: r.wa_template_day_before ?? "",
    wa_template_hours_before: r.wa_template_hours_before ?? "",
    wa_template_renewal: r.wa_template_renewal ?? "",
    wa_template_language: r.wa_template_language || "es",
    reminder_email: (r.reminder_email ?? "1") === "1",
    reminder_whatsapp: (r.reminder_whatsapp ?? "1") === "1",
    email_from: r.email_from ?? "",
    email_reply_to: r.email_reply_to ?? "",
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
