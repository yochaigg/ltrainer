import { createRequestHandler } from "react-router";
import { isAdminPath, requireAdmin } from "../app/lib/auth.server";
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
    // Single choke point: every /admin page, data request (.data) and form post.
    if (isAdminPath(url.pathname)) {
      const auth = await requireAdmin(request, env);
      if (!auth.ok) {
        return new Response(`Forbidden: ${auth.error}`, {
          status: auth.status,
          headers: { "content-type": "text/plain; charset=utf-8" },
        });
      }
    }
    const res = await requestHandler(request);
    // Admin and health-form pages are private: never cache, never index.
    if (isAdminPath(url.pathname) || url.pathname.startsWith("/salud")) {
      const h = new Headers(res.headers);
      h.set("Cache-Control", "private, no-store");
      h.set("X-Robots-Tag", "noindex, nofollow");
      h.set("Referrer-Policy", "same-origin");
      return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
    }
    return res;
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
