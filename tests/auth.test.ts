import { describe, expect, it } from "vitest";
import { requireAdmin, verifyAccessJwt, isPublicPath, isCrossSiteWrite } from "~/lib/auth.server";

const b64url = (b: ArrayBuffer | Uint8Array) =>
  Buffer.from(b instanceof Uint8Array ? b : new Uint8Array(b)).toString("base64url");

async function setup() {
  const kp = (await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true, ["sign", "verify"],
  )) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey("jwk", kp.publicKey)) as JsonWebKey;
  const fetchImpl = (async () => new Response(JSON.stringify({ keys: [{ ...jwk, kid: "k1" }] }))) as unknown as typeof fetch;
  const sign = async (payload: object, kid = "k1", key = kp.privateKey) => {
    const h = b64url(new TextEncoder().encode(JSON.stringify({ alg: "RS256", kid })));
    const p = b64url(new TextEncoder().encode(JSON.stringify(payload)));
    const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(`${h}.${p}`));
    return `${h}.${p}.${b64url(sig)}`;
  };
  return { sign, fetchImpl, kp };
}
const env = { ACCESS_TEAM_DOMAIN: "team.cloudflareaccess.com", ACCESS_AUD: "aud123", ADMIN_EMAIL: "me@example.com" };
const now = Date.now();
const good = { aud: ["aud123"], iss: "https://team.cloudflareaccess.com", exp: Math.floor(now / 1000) + 600, email: "me@example.com" };

describe("Access JWT", () => {
  it("accepts a valid token", async () => {
    const { sign, fetchImpl } = await setup();
    expect(await verifyAccessJwt(await sign(good), env, { fetchImpl })).toEqual({ ok: true, email: "me@example.com" });
  });
  it("rejects wrong aud / iss / expired / other email", async () => {
    const { sign, fetchImpl } = await setup();
    for (const p of [
      { ...good, aud: ["nope"] },
      { ...good, iss: "https://evil.cloudflareaccess.com" },
      { ...good, exp: Math.floor(now / 1000) - 3600 },
      { ...good, email: "other@example.com" },
    ]) {
      expect((await verifyAccessJwt(await sign(p), env, { fetchImpl })).ok).toBe(false);
    }
  });
  it("rejects a token signed by another key", async () => {
    const { sign, fetchImpl } = await setup();
    const other = await setup();
    const forged = await sign(good, "k1", other.kp.privateKey);
    expect(await verifyAccessJwt(forged, env, { fetchImpl })).toMatchObject({ ok: false, error: "Bad signature" });
  });
  it("rejects garbage and missing header; dev bypass only in development", async () => {
    const { fetchImpl } = await setup();
    expect((await verifyAccessJwt("a.b", env, { fetchImpl })).ok).toBe(false);
    expect((await requireAdmin(new Request("https://x/admin"), env)).ok).toBe(false);
    expect((await requireAdmin(new Request("https://x/admin"), { ...env, ENVIRONMENT: "production" })).ok).toBe(false);
    expect((await requireAdmin(new Request("https://x/admin"), { ENVIRONMENT: "development" })).ok).toBe(true);
  });
  it("deny by default: only a short list of paths is public", () => {
    const tok = "AbCdEf0123456789_-AbCdEf01234567";
    for (const p of ["/", "/_root.data", `/salud/${tok}`, `/salud/${tok}.data`, "/favicon.svg", "/assets/root-AB12.js"]) {
      expect(isPublicPath(p), p).toBe(true);
    }
    for (const p of [
      "/admin", "/admin/clients", "/admin.data", "/ADMIN", "/Admin/clients", "/ADMIN/clients.data",
      "/%61dmin", "/%61dmin/clients", "//admin", "/admin%2Fclients", "/salud/short", "/salud/../admin",
      `/SALUD/${tok}`, "/assets/../admin", "/anything-else", "/_root.data/../admin",
    ]) {
      expect(isPublicPath(p), p).toBe(false);
    }
  });
  it("blocks cross-site form posts", () => {
    const post = (h: Record<string, string>) => new Request("https://app.example/admin/clients", { method: "POST", headers: h });
    expect(isCrossSiteWrite(post({ Origin: "https://evil.example" }))).toBe(true);
    expect(isCrossSiteWrite(post({ "Sec-Fetch-Site": "cross-site" }))).toBe(true);
    expect(isCrossSiteWrite(post({ Origin: "https://app.example", "Sec-Fetch-Site": "same-origin" }))).toBe(false);
    expect(isCrossSiteWrite(new Request("https://app.example/admin", { headers: { Origin: "https://evil.example" } }))).toBe(false); // GET
  });
});

describe("cookie fallback", () => {
  it("a forged CF_Authorization cookie is still rejected", async () => {
    const r = await requireAdmin(new Request("https://x/admin.data", { headers: { Cookie: "CF_Authorization=a.b.c" } }), {
      ...env, ENVIRONMENT: "production",
    });
    expect(r.ok).toBe(false);
  });
});
