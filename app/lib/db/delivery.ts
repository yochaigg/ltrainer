/**
 * Delivers queued messages that can go out automatically:
 *  - email (Cloudflare Email Service binding) for recipients with email_status = 'pending'
 *  - WhatsApp Cloud API for notifications with channel 'whatsapp_api'
 * Tap-to-send WhatsApp recipients are left for the trainer.
 * A cap per run keeps the Worker under its subrequest limit; the rest go next run.
 */
import { sendEmail, type EmailSender } from "../email";
import { renderTemplate } from "../messages";
import { sendTemplate, type WhatsAppConfig } from "../whatsapp";
import { all, run, type Db } from "./index";
import { getSettings } from "./settings";

export interface Senders {
  email: EmailSender | null;
  whatsapp: WhatsAppConfig | null;
  fetchImpl?: typeof fetch;
}

export interface DeliveryResult {
  emailed: number;
  emailFailed: number;
  whatsapped: number;
  whatsappFailed: number;
}

export async function deliverPending(
  db: Db,
  senders: Senders,
  opts: { limit?: number; notificationId?: string } = {},
): Promise<DeliveryResult> {
  const limit = opts.limit ?? 40;
  const out: DeliveryResult = { emailed: 0, emailFailed: 0, whatsapped: 0, whatsappFailed: 0 };
  const s = await getSettings(db);
  const only = opts.notificationId ? "AND n.id = ?" : "";
  const onlyArgs = opts.notificationId ? [opts.notificationId] : [];

  if (senders.email) {
    const rows = await all<{ id: string; email: string; full_name: string; body: string; subject: string | null }>(
      db,
      `SELECT r.id, r.email, c.full_name, r.body, n.subject
       FROM notification_recipients r
       JOIN notifications n ON n.id = r.notification_id JOIN clients c ON c.id = r.client_id
       WHERE r.email_status = 'pending' AND r.email IS NOT NULL ${only}
       ORDER BY n.created_at LIMIT ?`,
      ...onlyArgs,
      limit,
    );
    for (const r of rows) {
      const subject = r.subject || renderTemplate("Mensaje de {negocio}", { negocio: s.business_name });
      const res = await sendEmail(senders.email, r.email, r.full_name, subject, r.body, s.business_name);
      await run(
        db,
        "UPDATE notification_recipients SET email_status = ?, email_error = ? WHERE id = ?",
        res.ok ? "sent" : "failed",
        res.ok ? null : res.error.slice(0, 300),
        r.id,
      );
      res.ok ? out.emailed++ : out.emailFailed++;
    }
  }

  if (senders.whatsapp) {
    const rows = await all<{ id: string; phone: string; wa_params: string | null; wa_template: string }>(
      db,
      `SELECT r.id, r.phone, r.wa_params, n.wa_template
       FROM notification_recipients r JOIN notifications n ON n.id = r.notification_id
       WHERE n.channel = 'whatsapp_api' AND n.wa_template IS NOT NULL AND n.wa_template != ''
         AND r.status = 'pending' AND r.phone IS NOT NULL ${only}
       ORDER BY n.created_at LIMIT ?`,
      ...onlyArgs,
      limit,
    );
    for (const r of rows) {
      const params = r.wa_params ? (JSON.parse(r.wa_params) as string[]) : [];
      const res = await sendTemplate(senders.whatsapp, r.phone, r.wa_template, s.wa_template_language, params, senders.fetchImpl);
      await run(
        db,
        "UPDATE notification_recipients SET status = ?, sent_at = ?, error = ? WHERE id = ?",
        res.ok ? "sent" : "failed",
        res.ok ? new Date().toISOString() : null,
        res.ok ? null : res.error.slice(0, 300),
        r.id,
      );
      res.ok ? out.whatsapped++ : out.whatsappFailed++;
    }
  }
  return out;
}
