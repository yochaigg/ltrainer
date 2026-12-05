#!/usr/bin/env node
/**
 * Stores the Cloudflare Access settings as Worker secrets.
 * Usage (PowerShell):  npm run setup:secrets
 */
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline/promises";

const rl = createInterface({ input: process.stdin, output: process.stdout });
const ask = async (q, test, hint) => {
  for (;;) {
    const a = (await rl.question(q)).trim();
    if (test(a)) return a;
    console.log(`  ✗ ${hint}`);
  }
};

console.log("Values come from Zero Trust → Access → Applications (see README).\n");
const team = (await ask(
  "Team domain (e.g. mytrainer.cloudflareaccess.com): ",
  (a) => /^[a-z0-9-]+\.cloudflareaccess\.com$/i.test(a.replace(/^https?:\/\//, "").replace(/\/$/, "")),
  "Should look like something.cloudflareaccess.com",
)).replace(/^https?:\/\//, "").replace(/\/$/, "");
const aud = await ask("Application Audience (AUD) tag: ", (a) => /^[a-f0-9]{32,128}$/i.test(a), "A long hex string (letters a-f and digits)");
const email = await ask("Your admin email: ", (a) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a), "Not a valid email");
rl.close();

for (const [k, v] of [["ACCESS_TEAM_DOMAIN", team], ["ACCESS_AUD", aud], ["ADMIN_EMAIL", email.toLowerCase()]]) {
  const r = spawnSync("npx", ["wrangler", "secret", "put", k], { input: v, stdio: ["pipe", "inherit", "inherit"], shell: process.platform === "win32" });
  if (r.status !== 0) {
    console.error(`✗ Failed to set ${k}`);
    process.exit(1);
  }
}
console.log("\n✓ Secrets saved. Open https://<your-worker>.workers.dev/admin on your phone and log in with your email.");
