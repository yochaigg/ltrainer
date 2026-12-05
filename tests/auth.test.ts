import { describe, expect, it } from "vitest";
import { pbkdf2Sync, randomBytes } from "node:crypto";
import {
  checkLogin,
  createSession,
  hashPassword,
  isCrossSiteWrite,
  isPublicPath,
  requireAdmin,
  safeNext,
  SESSION_COOKIE,
  verifyPassword,
  verifySession,
} from "~/lib/auth.server";

const DAY = 86400_000;
async function env() {
  return {
    ADMIN_EMAIL: "Me@Example.com",
    ADMIN_PASSWORD_HASH: await hashPassword("correct horse battery", 2000),
    SESSION_SECRET: "x".repeat(40),
    ENVIRONMENT: "production",
  };
}
const withCookie = (v: string) => new Request("https://app.example/admin", { headers: { Cookie: `a=b; ${SESSION_COOKIE}=${v}` } });

describe("password", () => {
  it("hash + verify", async () => {
    const h = await hashPassword("s3cret-pass", 2000);
    expect(h.startsWith("pbkdf2$2000$")).toBe(true);
    expect(await verifyPassword("s3cret-pass", h)).toBe(true);
    expect(await verifyPassword("s3cret-pasS", h)).toBe(false);
    expect(await verifyPassword("x", "garbage")).toBe(false);
  });
  it("accepts hashes made by the setup script (node:crypto)", async () => {
    const salt = randomBytes(16);
    const hash = pbkdf2Sync("from-the-script", salt, 3000, 32, "sha256");
    const stored = `pbkdf2$3000$${salt.toString("base64url")}$${hash.toString("base64url")}`;
    expect(await verifyPassword("from-the-script", stored)).toBe(true);
  });
  it("login needs both the email (any case) and the password", async () => {
    const e = await env();
    expect(await checkLogin(e, " me@example.COM ", "correct horse battery")).toBe(true);
    expect(await checkLogin(e, "other@example.com", "correct horse battery")).toBe(false);
    expect(await checkLogin(e, "me@example.com", "wrong")).toBe(false);
    expect(await checkLogin({}, "me@example.com", "correct horse battery")).toBe(false);
  });
});

describe("session", () => {
  it("valid cookie passes, tampered / extended / expired / other secret fail", async () => {
    const e = await env();
    const now = Date.now();
    const v = await createSession(e, now);
    expect(await requireAdmin(withCookie(v), e, now)).toMatchObject({ ok: true, email: "me@example.com", renew: false });
    const last = v.slice(-1) === "A" ? "B" : "A";
    expect((await requireAdmin(withCookie(v.slice(0, -1) + last), e, now)).ok).toBe(false);
    const [, exp, sig] = v.split(".");
    expect((await requireAdmin(withCookie(`v1.${Number(exp) + DAY}.${sig}`), e, now)).ok).toBe(false);
    expect((await requireAdmin(withCookie(v), e, now + 31 * DAY)).ok).toBe(false);
    expect((await requireAdmin(withCookie(v), { ...e, SESSION_SECRET: "y".repeat(40) }, now)).ok).toBe(false);
    expect((await requireAdmin(new Request("https://app.example/admin"), e, now)).ok).toBe(false);
  });
  it("changing the password signs everyone out", async () => {
    const e = await env();
    const v = await createSession(e);
    expect((await verifySession(v, { ...e, ADMIN_PASSWORD_HASH: await hashPassword("new password!!", 2000) })).ok).toBe(false);
  });
  it("asks to renew in the second half of the 30 days", async () => {
    const e = await env();
    const now = Date.now();
    const v = await createSession(e, now);
    expect(await verifySession(v, e, now + 20 * DAY)).toMatchObject({ ok: true, renew: true });
  });
  it("not set up = refused; development = no login", async () => {
    expect(await requireAdmin(new Request("https://x/admin"), { ENVIRONMENT: "production" })).toMatchObject({ ok: false, status: 503 });
    expect((await requireAdmin(new Request("https://x/admin"), { ENVIRONMENT: "development" })).ok).toBe(true);
  });
  it("after login only goes back to admin pages", () => {
    expect(safeNext("/admin/clients/abc?tab=1")).toBe("/admin/clients/abc?tab=1");
    for (const bad of ["https://evil.example", "//evil.example", "/admin@evil", "/login", null]) expect(safeNext(bad)).toBe("/admin");
  });
});

describe("paths", () => {
  it("deny by default: only a short list of paths is public", () => {
    const tok = "AbCdEf0123456789_-AbCdEf01234567";
    for (const p of ["/", "/_root.data", "/login", "/login.data", "/logout", "/__manifest", `/salud/${tok}`, `/salud/${tok}.data`, "/favicon.svg", "/assets/root-AB12.js"]) {
      expect(isPublicPath(p), p).toBe(true);
    }
    for (const p of [
      "/admin", "/admin/clients", "/admin.data", "/ADMIN", "/Admin/clients", "/ADMIN/clients.data",
      "/%61dmin", "/%61dmin/clients", "//admin", "/admin%2Fclients", "/salud/short", "/salud/../admin", "/LOGIN", "/login/x",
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
    expect(isCrossSiteWrite(post({ Origin: "null", "Sec-Fetch-Site": "same-origin" }))).toBe(false); // no-referrer page
    expect(isCrossSiteWrite(post({ Origin: "null", "Sec-Fetch-Site": "cross-site" }))).toBe(true);
    expect(isCrossSiteWrite(post({ Origin: "null" }))).toBe(true); // can't tell: refuse
    expect(isCrossSiteWrite(new Request("https://app.example/admin", { headers: { Origin: "https://evil.example" } }))).toBe(false); // GET
  });
});
