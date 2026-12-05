/**
 * Email via Cloudflare Email Service (Workers `send_email` binding named EMAIL).
 * Optional: if the binding or a sender address is missing, email is skipped.
 */
export interface EmailBinding {
  send(m: {
    from: string | { name: string; email: string };
    to: string | { name: string; email: string };
    subject: string;
    replyTo?: string;
    text?: string;
    html?: string;
  }): Promise<{ messageId: string }>;
}

export function emailBinding(env: unknown): EmailBinding | null {
  const b = (env as { EMAIL?: EmailBinding } | undefined)?.EMAIL;
  return b && typeof b.send === "function" ? b : null;
}

export interface EmailSender {
  binding: EmailBinding;
  from: string;
  fromName: string;
  replyTo?: string;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Plain, readable HTML: the message text, links clickable, business name as signature. */
export function emailHtml(text: string, businessName: string): string {
  const body = esc(text)
    .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#111214">$1</a>')
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px">${p.replace(/\n/g, "<br>")}</p>`)
    .join("");
  return `<!doctype html><html lang="es"><body style="margin:0;padding:24px;background:#f3f3f0;font-family:Inter,Arial,sans-serif;color:#111214;font-size:16px;line-height:1.5">
<div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:8px;padding:24px">${body}
<p style="margin:24px 0 0;font-size:13px;color:#6b6e75">— ${esc(businessName)}</p></div></body></html>`;
}

export type EmailResult = { ok: true; id: string } | { ok: false; error: string };

export async function sendEmail(s: EmailSender, to: string, toName: string, subject: string, text: string, businessName: string): Promise<EmailResult> {
  try {
    const r = await s.binding.send({
      from: { name: s.fromName, email: s.from },
      to: { name: toName, email: to },
      subject,
      replyTo: s.replyTo || undefined,
      text,
      html: emailHtml(text, businessName),
    });
    return { ok: true, id: r.messageId };
  } catch (e) {
    return { ok: false, error: (e as Error).message || "send failed" };
  }
}
