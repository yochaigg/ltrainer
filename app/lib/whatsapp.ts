/**
 * WhatsApp Business (Cloud) API sender. Only used when the secrets
 * WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID are set. Messages that start a
 * conversation must use a template approved by Meta; its body variables are
 * filled in this order: {{1}} nombre, {{2}} clase, {{3}} fecha, {{4}} hora, {{5}} lugar
 * (renewal template: {{1}} nombre, {{2}} clases_restantes).
 */
export interface WhatsAppConfig {
  token: string;
  phoneNumberId: string;
  apiVersion?: string;
}

export function whatsappConfig(env: { WHATSAPP_TOKEN?: string; WHATSAPP_PHONE_NUMBER_ID?: string }): WhatsAppConfig | null {
  if (!env.WHATSAPP_TOKEN || !env.WHATSAPP_PHONE_NUMBER_ID) return null;
  return { token: env.WHATSAPP_TOKEN, phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID };
}

export type SendResult = { ok: true; id: string } | { ok: false; error: string };

export async function sendTemplate(
  cfg: WhatsAppConfig,
  to: string,
  template: string,
  language: string,
  params: string[],
  fetchImpl: typeof fetch = fetch,
): Promise<SendResult> {
  const url = `https://graph.facebook.com/${cfg.apiVersion ?? "v21.0"}/${cfg.phoneNumberId}/messages`;
  const body = {
    messaging_product: "whatsapp",
    to: to.replace(/^\+/, ""),
    type: "template",
    template: {
      name: template,
      language: { code: language },
      components: params.length
        ? [{ type: "body", parameters: params.map((p) => ({ type: "text", text: p || "-" })) }]
        : [],
    },
  };
  try {
    const res = await fetchImpl(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as { messages?: { id: string }[]; error?: { message?: string } };
    if (!res.ok) return { ok: false, error: json.error?.message ?? `HTTP ${res.status}` };
    return { ok: true, id: json.messages?.[0]?.id ?? "" };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}
