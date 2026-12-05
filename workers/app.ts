import { createRequestHandler } from "react-router";
import { isCrossSiteWrite, isPublicPath, requireAdmin } from "../app/lib/auth.server";
import { dailyJob, reminderJob } from "../app/lib/db/jobs";
import { getSettings } from "../app/lib/db/settings";
import { senders } from "../app/lib/senders.server";

const requestHandler = createRequestHandler(
  () => import("virtual:react-router/server-build"),
  import.meta.env.MODE,
);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const isPublic = isPublicPath(url.pathname);

    // Forms and data changes must come from this site's own pages.
    if (isCrossSiteWrite(request)) return plain("Forbidden", 403);

    // Single choke point, deny by default: every path except the public list needs
    // a valid Cloudflare Access login (pages, .data requests and form posts alike).
    if (!isPublic) {
      const auth = await requireAdmin(request, env);
      if (!auth.ok) {
        console.warn("admin gate", auth.status, auth.error, url.pathname); // no token / PII logged
        return plain(auth.status === 503 ? "Temporarily unavailable" : "Forbidden", auth.status);
      }
    }

    const res = await requestHandler(request);
    const h = new Headers(res.headers);
    secure(h);
    if (!isPublic || url.pathname.startsWith("/salud")) {
      // Private pages: never cache, never index, never leak the URL (health-form token) to other sites.
      h.set("Cache-Control", "private, no-store");
      h.set("X-Robots-Tag", "noindex, nofollow");
      h.set("Referrer-Policy", "no-referrer");
    }
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
  },

  // Cron Triggers: "0 6 * * *" = 03:00 Montevideo (daily job); "*/15 * * * *" = reminders.
  async scheduled(controller, env, ctx) {
    const work =
      controller.cron === "0 6 * * *"
        ? dailyJob(env.DB).then((r) => console.log("daily job", JSON.stringify(r)))
        : getSettings(env.DB)
            .then((s) => reminderJob(env.DB, senders(env, s)))
            .then((r) => console.log("reminders", JSON.stringify(r)));
    ctx.waitUntil(work.catch((e) => console.error("cron failed", controller.cron, e)));
  },
} satisfies ExportedHandler<Env>;

function plain(text: string, status: number) {
  const h = new Headers({ "content-type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
  secure(h);
  return new Response(text, { status, headers: h });
}

/** Browser hardening headers for every response. */
function secure(h: Headers) {
  h.set("X-Content-Type-Options", "nosniff");
  h.set("X-Frame-Options", "DENY");
  h.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  h.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  h.set("Cross-Origin-Opener-Policy", "same-origin");
  if (!h.has("Referrer-Policy")) h.set("Referrer-Policy", "same-origin");
  h.set("Content-Security-Policy", "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'");
}
