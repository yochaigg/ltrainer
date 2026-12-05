import { emailBinding, type EmailSender } from "./email";
import type { Settings } from "./db/settings";
import { whatsappConfig } from "./whatsapp";
import type { Senders } from "./db/delivery";
import type { ReminderCapabilities } from "./db/reminders";

type SenderEnv = object & { EMAIL?: unknown; WHATSAPP_TOKEN?: string; WHATSAPP_PHONE_NUMBER_ID?: string };

/** What can be sent automatically, given the Worker's bindings/secrets and the settings. */
export function senders(env: object, s: Settings): Senders {
  const binding = emailBinding(env);
  const email: EmailSender | null =
    binding && s.email_from
      ? { binding, from: s.email_from, fromName: s.business_name, replyTo: s.email_reply_to || undefined }
      : null;
  return { email, whatsapp: whatsappConfig(env as SenderEnv) };
}

export function capabilities(x: Senders): ReminderCapabilities {
  return { emailReady: !!x.email, whatsappApi: !!x.whatsapp };
}

/** For Settings: what's connected, without revealing secrets. */
export function connectionStatus(env: object, s: Settings) {
  return {
    emailBinding: !!emailBinding(env),
    emailFrom: !!s.email_from,
    whatsappApi: !!whatsappConfig(env as SenderEnv),
  };
}
