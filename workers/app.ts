import { createRequestHandler } from "react-router";
import {
  createSession,
  isCrossSiteWrite,
  isPublicPath,
  requireAdmin,
  sessionCookie,
  type AuthEnv,
} from "../app/lib/auth.server";

export { Scheduler } from "./scheduler";

let clockChecked = false; // once per Worker instance

const requestHandler = createRequestHandler(
  () => import("virtual:react-router/server-build"),
  import.meta.env.MODE,
);

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!clockChecked) {
      clockChecked = true;
      ctx.waitUntil(env.SCHEDULER.get(env.SCHEDULER.idFromName("main")).ensure().catch((e) => console.error("scheduler", e)));
    }
    const isPublic = isPublicPath(url.pathname);

    // Forms and data changes must come from this site's own pages.
    if (isCrossSiteWrite(request)) return plain("Forbidden", 403);

    // Single choke point, deny by default: every path except the public list needs
    // the admin login (pages, .data requests and form posts alike).
    let renew = false;
    if (!isPublic) {
      const auth = await requireAdmin(request, env as unknown as AuthEnv);
      if (!auth.ok) {
        // A page visit goes to the login form; data requests and posts just get refused.
        if (request.method === "GET" && !url.pathname.endsWith(".data")) {
          const next = encodeURIComponent(url.pathname + url.search);
          return new Response(null, { status: 302, headers: { Location: `/login?next=${next}`, "Cache-Control": "no-store" } });
        }
        return plain(auth.status === 503 ? "Login not set up" : "Signed out. Reload the page to sign in again.", 401);
      }
      renew = auth.renew;
    }

    const res = await requestHandler(request);
    const h = new Headers(res.headers);
    secure(h);
    // Keep you signed in while you use the app (sliding 30 days).
    if (renew && !h.has("Set-Cookie")) h.append("Set-Cookie", sessionCookie(await createSession(env as unknown as AuthEnv)));
    if (!isPublic || url.pathname.startsWith("/salud") || url.pathname.startsWith("/log")) {
      // Private pages: never cache, never index.
      h.set("Cache-Control", "private, no-store");
      h.set("X-Robots-Tag", "noindex, nofollow");
      // Health-form links carry a private token: never send the URL anywhere.
      h.set("Referrer-Policy", url.pathname.startsWith("/salud") ? "no-referrer" : "same-origin");
    }
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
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
