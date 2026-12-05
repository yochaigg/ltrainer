/**
 * Cloudflare Access JWT verification.
 * Access sits in front of /admin and adds `Cf-Access-Jwt-Assertion`. We don't
 * trust it blindly: we verify the RS256 signature against the team's JWKS,
 * the audience (AUD tag), the issuer and expiry, and (optionally) the email.
 */

export interface AccessEnv {
  ACCESS_TEAM_DOMAIN?: string; // e.g. "mytrainer.cloudflareaccess.com"
  ACCESS_AUD?: string; // Application Audience (AUD) tag
  ADMIN_EMAIL?: string; // optional extra check
  ENVIRONMENT?: string; // "development" bypasses Access locally
}

export type AuthResult = { ok: true; email: string } | { ok: false; status: number; error: string };

interface Jwk extends JsonWebKey {
  kid: string;
}

let jwksCache: { url: string; keys: Jwk[]; fetchedAt: number } | null = null;

function b64urlDecode(s: string): Uint8Array<ArrayBuffer> {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function teamOrigin(domain: string): string {
  const d = domain.replace(/^https?:\/\//, "").replace(/\/+$/, "");
  return `https://${d}`;
}

async function getKeys(origin: string, fetchImpl: typeof fetch, force = false): Promise<Jwk[]> {
  const url = `${origin}/cdn-cgi/access/certs`;
  if (!force && jwksCache && jwksCache.url === url && Date.now() - jwksCache.fetchedAt < 3600_000) {
    return jwksCache.keys;
  }
  const res = await fetchImpl(url);
  if (!res.ok) throw new Error(`JWKS fetch failed: ${res.status}`);
  const body = (await res.json()) as { keys: Jwk[] };
  jwksCache = { url, keys: body.keys ?? [], fetchedAt: Date.now() };
  return jwksCache.keys;
}

export async function verifyAccessJwt(
  token: string,
  env: AccessEnv,
  opts: { now?: number; fetchImpl?: typeof fetch } = {},
): Promise<AuthResult> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) {
    return { ok: false, status: 500, error: "Access is not configured (ACCESS_TEAM_DOMAIN / ACCESS_AUD)" };
  }
  const parts = token.split(".");
  if (parts.length !== 3) return { ok: false, status: 403, error: "Malformed token" };
  let header: { alg?: string; kid?: string };
  let payload: { aud?: string | string[]; iss?: string; exp?: number; nbf?: number; email?: string };
  try {
    header = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[0])));
    payload = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[1])));
  } catch {
    return { ok: false, status: 403, error: "Malformed token" };
  }
  if (header.alg !== "RS256" || !header.kid) return { ok: false, status: 403, error: "Unsupported token" };

  const origin = teamOrigin(env.ACCESS_TEAM_DOMAIN);
  let keys = await getKeys(origin, fetchImpl);
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    keys = await getKeys(origin, fetchImpl, true); // keys rotate
    jwk = keys.find((k) => k.kid === header.kid);
  }
  if (!jwk) return { ok: false, status: 403, error: "Unknown signing key" };

  const key = await crypto.subtle.importKey(
    "jwk",
    { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const valid = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    key,
    b64urlDecode(parts[2]),
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
  );
  if (!valid) return { ok: false, status: 403, error: "Bad signature" };

  const now = Math.floor((opts.now ?? Date.now()) / 1000);
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!aud.includes(env.ACCESS_AUD)) return { ok: false, status: 403, error: "Wrong audience" };
  if (payload.iss !== origin) return { ok: false, status: 403, error: "Wrong issuer" };
  if (!payload.exp || payload.exp < now - 30) return { ok: false, status: 403, error: "Token expired" };
  if (payload.nbf && payload.nbf > now + 30) return { ok: false, status: 403, error: "Token not yet valid" };
  const email = (payload.email ?? "").toLowerCase();
  if (env.ADMIN_EMAIL && email !== env.ADMIN_EMAIL.toLowerCase()) {
    return { ok: false, status: 403, error: "Not the admin" };
  }
  return { ok: true, email };
}

/** Gate for every /admin request (pages, data requests and form posts). */
export async function requireAdmin(request: Request, env: AccessEnv): Promise<AuthResult> {
  if (env.ENVIRONMENT === "development") return { ok: true, email: "dev@localhost" };
  // Header set by Access; the CF_Authorization cookie carries the same signed JWT
  // (used e.g. for /admin.data requests). Both are fully verified below.
  const token = request.headers.get("Cf-Access-Jwt-Assertion") ?? readCookie(request, "CF_Authorization");
  if (!token) return { ok: false, status: 403, error: "Missing Access token" };
  try {
    return await verifyAccessJwt(token, env);
  } catch (e) {
    return { ok: false, status: 503, error: (e as Error).message };
  }
}

/**
 * Deny by default: everything needs the admin login EXCEPT these public paths.
 * (Never use a block-list here: the router matches paths case-insensitively and
 * decodes %xx, so "/ADMIN" or "/%61dmin" would slip past a "/admin" check.)
 */
export function isPublicPath(pathname: string): boolean {
  return (
    pathname === "/" ||
    pathname === "/_root.data" || // data request for "/"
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
  if (origin && origin !== new URL(request.url).origin) return true;
  const site = request.headers.get("Sec-Fetch-Site");
  if (site && site !== "same-origin" && site !== "none") return true;
  return false;
}

function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("Cookie") ?? "";
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}
