/** Server-side validation (zod) for every form. */
import { z } from "zod";
import { normalizeInstagram, normalizePhone, parseMoney } from "./format";
import { t } from "./i18n";
import { isLocalDate, isLocalTime } from "./time";

export type FieldErrors = Record<string, string>;

export function formToObject(fd: FormData): Record<string, string> {
  const o: Record<string, string> = {};
  for (const [k, v] of fd.entries()) if (typeof v === "string") o[k] = v;
  return o;
}

export function parseForm<S extends z.ZodType>(
  schema: S,
  fd: FormData,
): { ok: true; data: z.output<S> } | { ok: false; errors: FieldErrors; values: Record<string, string> } {
  const values = formToObject(fd);
  const r = schema.safeParse(values);
  if (r.success) return { ok: true, data: r.data };
  const errors: FieldErrors = {};
  for (const issue of r.error.issues) {
    const key = String(issue.path[0] ?? "_");
    if (!errors[key]) errors[key] = issue.message;
  }
  return { ok: false, errors, values };
}

// ------------------------------------------------------------------ pieces

const trimmed = z.string().transform((s) => s.trim());
const optText = (max = 2000) =>
  z
    .string()
    .optional()
    .transform((s) => (s ?? "").trim())
    .refine((s) => s.length <= max, t.errors.invalid)
    .transform((s) => (s === "" ? null : s));
const reqText = (max = 200) =>
  trimmed.pipe(z.string().min(1, t.errors.required).max(max, t.errors.invalid));

const intIn = (min: number, max: number) =>
  z
    .string()
    .transform((s) => s.trim())
    .refine((s) => /^[+-]?\d+$/.test(s), t.errors.invalid)
    .transform(Number)
    .refine((n) => n >= min && n <= max, t.errors.invalid);

const optIntIn = (min: number, max: number) =>
  z
    .string()
    .optional()
    .transform((s) => (s ?? "").trim())
    .refine((s) => s === "" || /^\d+$/.test(s), t.errors.invalid)
    .transform((s) => (s === "" ? null : Number(s)))
    .refine((n) => n === null || (n >= min && n <= max), t.errors.invalid);

const checkbox = z
  .string()
  .optional()
  .transform((v) => v === "on" || v === "1" || v === "true");

const localDate = trimmed.refine(isLocalDate, t.errors.date);
const optLocalDate = z
  .string()
  .optional()
  .transform((s) => (s ?? "").trim())
  .refine((s) => s === "" || isLocalDate(s), t.errors.date)
  .transform((s) => (s === "" ? null : s));
const localTime = trimmed.refine(isLocalTime, t.errors.time);

const money = trimmed
  .refine((s) => parseMoney(s) !== null, t.errors.money)
  .transform((s) => parseMoney(s) as number);
const optMoney = z
  .string()
  .optional()
  .transform((s) => (s ?? "").trim())
  .refine((s) => s === "" || parseMoney(s) !== null, t.errors.money)
  .transform((s) => (s === "" ? null : parseMoney(s)));

const id = z.string().trim().min(1).max(64);
const optId = z
  .string()
  .optional()
  .transform((s) => (s ?? "").trim())
  .transform((s) => (s === "" ? null : s));

// ------------------------------------------------------------------ schemas

export const clientSchema = z.object({
  full_name: reqText(120),
  phone: z
    .string()
    .optional()
    .transform((s) => (s ?? "").trim())
    .refine((s) => s === "" || normalizePhone(s) !== null, t.errors.phone)
    .transform((s) => (s === "" ? null : normalizePhone(s))),
  email: z
    .string()
    .optional()
    .transform((s) => (s ?? "").trim().toLowerCase())
    .refine((s) => s === "" || z.email().safeParse(s).success, t.errors.email)
    .transform((s) => (s === "" ? null : s)),
  instagram_handle: z
    .string()
    .optional()
    .transform((s) => (s ?? "").trim())
    .refine((s) => s === "" || normalizeInstagram(s) !== null, t.errors.invalid)
    .transform((s) => (s === "" ? null : normalizeInstagram(s))),
  goals: optText(),
  injuries: optText(),
  notes: optText(4000),
  status: z.enum(["active", "paused", "lead", "archived"]),
  alert_days: intIn(1, 365),
});

export const productSchema = z.object({
  name: reqText(80),
  type: z.enum(["pack", "monthly", "drop_in"]),
  sessions_included: optIntIn(1, 1000),
  price: money,
  valid_days: intIn(1, 3650),
  applies_to: z.enum(["any", "one_on_one", "group"]),
  active: checkbox,
});

export const promotionSchema = z
  .object({
    name: reqText(80),
    code: z
      .string()
      .optional()
      .transform((s) => (s ?? "").trim().toUpperCase())
      .refine((s) => s === "" || /^[A-Z0-9_-]{2,30}$/.test(s), t.errors.invalid)
      .transform((s) => (s === "" ? null : s)),
    kind: z.enum(["percent", "fixed"]),
    value: trimmed,
    product_id: optId,
    valid_from: optLocalDate,
    valid_until: optLocalDate,
    max_uses: optIntIn(1, 100000),
    active: checkbox,
  })
  .transform((p, ctx) => {
    let value: number | null = null;
    if (p.kind === "percent") {
      value = /^\d{1,3}$/.test(p.value) ? Number(p.value) : null;
      if (value === null || value < 1 || value > 100) value = null;
    } else {
      value = parseMoney(p.value);
    }
    if (value === null) {
      ctx.addIssue({ code: "custom", path: ["value"], message: t.errors.invalid });
      return z.NEVER;
    }
    if (p.valid_from && p.valid_until && p.valid_until < p.valid_from) {
      ctx.addIssue({ code: "custom", path: ["valid_until"], message: t.errors.date });
      return z.NEVER;
    }
    return { ...p, value };
  });

export const assignSchema = z.object({
  product_id: id,
  start_date: localDate,
  expires_date: optLocalDate, // last valid day (inclusive); empty = computed
  sessions_total: optIntIn(0, 1000),
  promotion_id: optId,
  price: optMoney,
  notes: optText(500),
  paid: checkbox,
  auto_renew: checkbox,
});

export const editPackSchema = z.object({
  start_date: localDate,
  last_day: localDate,
  sessions_left: optIntIn(0, 1000),
  notes: optText(500),
});

export const adjustSchema = z.object({
  delta: intIn(-100, 100).refine((n) => n !== 0, t.errors.invalid),
  reason: reqText(200),
});

export const refundSchema = z.object({
  refund: optMoney,
  reason: reqText(200),
});

export const sessionTypeSchema = z.object({
  name: reqText(60),
  kind: z.enum(["one_on_one", "group"]),
  duration_min: intIn(5, 600),
  default_capacity: intIn(1, 200),
  color: z
    .string()
    .optional()
    .transform((s) => (s ?? "").trim())
    .refine((s) => s === "" || /^#[0-9a-fA-F]{6}$/.test(s), t.errors.invalid)
    .transform((s) => (s === "" ? null : s)),
  active: checkbox,
});

export const ruleSchema = z
  .object({
    session_type_id: id,
    weekday: intIn(0, 6),
    start_time: localTime,
    location: optText(120),
    capacity: intIn(1, 200),
    client_id: optId,
    valid_from: localDate,
    valid_until: optLocalDate,
    active: checkbox,
  })
  .refine((r) => !r.valid_until || r.valid_until >= r.valid_from, {
    path: ["valid_until"],
    message: t.errors.date,
  });

export const sessionSchema = z.object({
  session_type_id: id,
  date: localDate,
  time: localTime,
  duration_min: optIntIn(5, 600),
  capacity: intIn(1, 200),
  location: optText(120),
  notes: optText(1000),
});

const optEmailText = z
  .string()
  .optional()
  .transform((s) => (s ?? "").trim().toLowerCase())
  .refine((s) => s === "" || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s), t.errors.invalid);
/** WhatsApp template name as created in Meta: lowercase, digits, underscores. Empty = not used. */
const waTemplate = z
  .string()
  .optional()
  .transform((s) => (s ?? "").trim())
  .refine((s) => s === "" || /^[a-z0-9_]{1,512}$/.test(s), t.errors.invalid);

export const settingsSchema = z.object({
  business_name: reqText(80),
  late_cancel_hours: intIn(0, 168),
  no_show_uses_credit: checkbox,
  default_alert_days: intIn(1, 365),
  trial_enabled: checkbox,
  bank_details: optText(2000),
  public_base_url: z
    .string()
    .optional()
    .transform((s) => (s ?? "").trim().replace(/\/+$/, ""))
    .refine((s) => s === "" || /^https:\/\/[^\s/]+$/.test(s), t.errors.invalid),
  reminder_day_before: checkbox,
  reminder_day_before_time: trimmed.refine((s) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s), t.errors.invalid),
  reminder_hours_before: intIn(0, 12),
  renewal_nudge: checkbox,
  reminder_email: checkbox,
  reminder_whatsapp: checkbox,
  email_from: optEmailText,
  email_reply_to: optEmailText,
  wa_template_day_before: waTemplate,
  wa_template_hours_before: waTemplate,
  wa_template_renewal: waTemplate,
  wa_template_language: trimmed.refine((s) => /^[a-z]{2}(_[A-Z]{2})?$/.test(s), t.errors.invalid),
});

export const healthSchema = z.object({
  signer_name: z.string().trim().min(3).max(120),
  signer_document: z.string().trim().min(5).max(20),
  emergency_name: z.string().trim().min(2).max(120),
  emergency_phone: z.string().trim().min(6).max(30),
  details: z.string().trim().max(2000).optional(),
  consent: z.literal("on"),
  signature: z
    .string()
    .max(400_000)
    .regex(/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/),
});
