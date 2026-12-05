/**
 * Admin login: your email + a password, checked by the app itself.
 *
 * Worker secrets (set with `npm run setup:login`, never committed):
 *   ADMIN_EMAIL          the only account
 *   ADMIN_PASSWORD_HASH  "pbkdf2$<iterations>$<salt b64url>$<hash b64url>" (the password itself is never stored)
 *   SESSION_SECRET       random key that signs the login cookie
 *
 * The session is a signed cookie (HMAC-SHA256), valid 30 days and renewed while you use the app.
 * Changing the password signs out every device (the signing key includes the password hash).
 */

export interface AuthEnv {
  ADMIN_EMAIL?: string;
  ADMIN_PASSWORD_HASH?: string;
  SESSION_SECRET?: string;
  ENVIRONMENT?: string; // "development" skips the login locally
}

export type AuthResult = { ok: true; email: string; renew: boolean } | { ok: false; status: number; error: string };

export const SESSION_COOKIE = "__Host-lt_session";
export const SESSION_DAYS = 30;
const DAY = 86400_000;
const enc = new TextEncoder();

function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
/** Constant-time string comparison. */
function same(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

// -- Password --

export const PBKDF2_ITERATIONS = 60_000; // kept modest for the Workers CPU budget; logins are also rate-limited

async function pbkdf2(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
  return new Uint8Array(bits);
}

export async function hashPassword(password: string, iterations = PBKDF2_ITERATIONS): Promise<string> {
  const salt = new Uint8Array(new ArrayBuffer(16));
  crypto.getRandomValues(salt);
  return `pbkdf2$${iterations}$${b64url(salt)}$${b64url(await pbkdf2(password, salt, iterations))}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [alg, iter, salt, hash] = stored.split("$");
  const n = Number(iter);
  if (alg !== "pbkdf2" || !Number.isInteger(n) || n < 1000 || n > 1_000_000 || !salt || !hash) return false;
  const got = b64url(await pbkdf2(password, fromB64url(salt), n));
  return same(got, hash);
}

// -- Session cookie --

function configured(env: AuthEnv): env is Required<Pick<AuthEnv, "ADMIN_EMAIL" | "ADMIN_PASSWORD_HASH" | "SESSION_SECRET">> & AuthEnv {
  return !!(env.ADMIN_EMAIL && env.ADMIN_PASSWORD_HASH && env.SESSION_SECRET && env.SESSION_SECRET.length >= 32);
}
export const loginConfigured = (env: AuthEnv) => configured(env);

async function sign(env: AuthEnv, data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(`${env.SESSION_SECRET}|${env.ADMIN_PASSWORD_HASH}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return b64url(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}

/** Cookie value "v1.<expires ms>.<signature>". */
export async function createSession(env: AuthEnv, now = Date.now()): Promise<string> {
  const data = `v1.${now + SESSION_DAYS * DAY}`;
  return `${data}.${await sign(env, data)}`;
}

export async function verifySession(value: string | null, env: AuthEnv, now = Date.now()): Promise<AuthResult> {
  if (!configured(env)) return { ok: false, status: 503, error: "Login is not set up yet" };
  if (!value) return { ok: false, status: 401, error: "Not signed in" };
  const parts = value.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return { ok: false, status: 401, error: "Bad session" };
  const exp = Number(parts[1]);
  if (!Number.isFinite(exp) || exp <= now || exp > now + (SESSION_DAYS + 1) * DAY) return { ok: false, status: 401, error: "Session expired" };
  if (!same(parts[2], await sign(env, `${parts[0]}.${parts[1]}`))) return { ok: false, status: 401, error: "Bad session" };
  return { ok: true, email: env.ADMIN_EMAIL.toLowerCase(), renew: exp - now < (SESSION_DAYS / 2) * DAY };
}

export function sessionCookie(value: string): string {
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
}
export function clearSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("Cookie") ?? "";
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

/** Gate for every private request (pages, data requests and form posts). */
export async function requireAdmin(request: Request, env: AuthEnv, now = Date.now()): Promise<AuthResult> {
  if (env.ENVIRONMENT === "development") return { ok: true, email: "dev@localhost", renew: false };
  return verifySession(readCookie(request, SESSION_COOKIE), env, now);
}

/** Check the login form. Same answer for a wrong email or a wrong password. */
export async function checkLogin(env: AuthEnv, email: string, password: string): Promise<boolean> {
  if (!configured(env)) return false;
  const passOk = await verifyPassword(password, env.ADMIN_PASSWORD_HASH); // always run: same timing either way
  return passOk && same(email.trim().toLowerCase(), env.ADMIN_EMAIL.trim().toLowerCase());
}

/** Only send people back to pages of this app after login (no open redirects). */
export function safeNext(next: string | null): string {
  return next && /^\/admin(\/[A-Za-z0-9/_-]*)?(\?[A-Za-z0-9=&%_.-]*)?$/.test(next) ? next : "/admin";
}

// -- Paths --

/**
 * Deny by default: everything needs the admin login EXCEPT these public paths.
 * (Never use a block-list here: the router matches paths case-insensitively and
 * decodes %xx, so "/ADMIN" or "/%61dmin" would slip past a "/admin" check.)
 */
export function isPublicPath(pathname: string): boolean {
  return (
    pathname === "/" ||
    pathname === "/_root.data" || // data request for "/"
    pathname === "/login" ||
    pathname === "/login.data" ||
    pathname === "/logout" ||
    pathname === "/__manifest" || // React Router's route list (page names only, no data)
    /^\/salud\/[A-Za-z0-9_-]{16,64}(\.data)?$/.test(pathname) || // health form (private token link)
    pathname === "/favicon.svg" ||
    pathname === "/favicon.ico" ||
    pathname === "/robots.txt" ||
    /^\/assets\/[A-Za-z0-9._-]+$/.test(pathname) // built JS/CSS (normally served before the Worker)
  );
}

/**
 * Cross-site request forgery guard for anything that changes data.
 * Browsers send Origin (and Sec-Fetch-Site) on form posts and fetches.
 */
export function isCrossSiteWrite(request: Request): boolean {
  if (request.method === "GET" || request.method === "HEAD" || request.method === "OPTIONS") return false;
  const origin = request.headers.get("Origin");
  const site = request.headers.get("Sec-Fetch-Site");
  if (site && site !== "same-origin" && site !== "none") return true;
  // "null" is sent by privacy settings (e.g. no-referrer pages); then Sec-Fetch-Site decides.
  if (origin === "null") return site !== "same-origin";
  if (origin && origin !== new URL(request.url).origin) return true;
  return false;
}
