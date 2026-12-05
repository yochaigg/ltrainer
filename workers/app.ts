import { createRequestHandler } from "react-router";
import { isAdminPath, requireAdmin } from "../app/lib/auth.server";
import { dailyJob } from "../app/lib/db/jobs";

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

  // Cron Trigger: "0 6 * * *" = 03:00 America/Montevideo.
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(
      dailyJob(env.DB).then((r) => console.log("daily job", JSON.stringify(r))),
    );
  },
} satisfies ExportedHandler<Env>;
