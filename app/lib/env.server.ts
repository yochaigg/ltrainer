import { env } from "cloudflare:workers";
import { redirect } from "react-router";
import type { Db } from "./db";

/** The D1 database binding. */
export function db(): Db {
  return env.DB;
}

export function isDev(): boolean {
  return env.ENVIRONMENT === "development";
}

/** Redirect back with a one-line success message (?ok=…). */
export function redirectOk(to: string, msg: string) {
  const url = new URL(to, "http://x");
  url.searchParams.set("ok", msg);
  return redirect(url.pathname + url.search);
}

/** Base URL for public links (health form): setting, or the current request's origin. */
export function publicBase(request: Request, setting: string): string {
  return setting || new URL(request.url).origin;
}
