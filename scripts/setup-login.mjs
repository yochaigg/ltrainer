#!/usr/bin/env node
/**
 * Sets up (or changes) the admin login: your email + a password.
 * Stores three Worker secrets on Cloudflare; nothing is written to the project:
 *   ADMIN_EMAIL, ADMIN_PASSWORD_HASH (never the password itself), SESSION_SECRET.
 * Changing the password signs out every device.
 * Usage (PowerShell):  npm run setup:login
 */
import { spawnSync } from "node:child_process";
import { pbkdf2Sync, randomBytes } from "node:crypto";
import { createInterface } from "node:readline/promises";

const ITERATIONS = 60_000; // must match app/lib/auth.server.ts (any value 1000..1000000 is accepted)

async function askVisible(q) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const a = (await rl.question(q)).trim();
  rl.close();
  return a;
}

/** Read a line without showing what's typed. */
function askHidden(q) {
  return new Promise((resolve) => {
    process.stdout.write(q);
    const stdin = process.stdin;
    let value = "";
    stdin.setRawMode?.(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") {
          stdin.setRawMode?.(false);
          stdin.pause();
          stdin.off("data", onData);
          process.stdout.write("\n");
          return resolve(value);
        }
        if (ch === "\u0003") process.exit(1); // Ctrl+C
        if (ch === "\u007f" || ch === "\b") {
          if (value.length) {
            value = value.slice(0, -1);
            process.stdout.write("\b \b");
          }
          continue;
        }
        value += ch;
        process.stdout.write("*");
      }
    };
    stdin.on("data", onData);
  });
}

console.log("Ltrainer login setup. Your password is never stored, only a scrambled hash of it.\n");

let email;
for (;;) {
  email = (await askVisible("Your email (you'll sign in with it): ")).toLowerCase();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) break;
  console.log("  x Not a valid email");
}

let password;
for (;;) {
  password = await askHidden("Choose a password (at least 10 characters): ");
  if (password.length < 10) {
    console.log("  x Too short");
    continue;
  }
  const again = await askHidden("Type it again: ");
  if (again === password) break;
  console.log("  x They don't match, try again");
}

const salt = randomBytes(16);
const hash = pbkdf2Sync(password, salt, ITERATIONS, 32, "sha256");
const secrets = [
  ["ADMIN_EMAIL", email],
  ["ADMIN_PASSWORD_HASH", `pbkdf2$${ITERATIONS}$${salt.toString("base64url")}$${hash.toString("base64url")}`],
  ["SESSION_SECRET", randomBytes(32).toString("base64url")],
];

console.log("\nSaving to Cloudflare (Worker secrets)...");
for (const [k, v] of secrets) {
  const r = spawnSync("npx", ["wrangler", "secret", "put", k], {
    input: v,
    stdio: ["pipe", "inherit", "inherit"],
    shell: process.platform === "win32",
  });
  if (r.status !== 0) {
    console.error(`x Failed to save ${k}. Are you logged in to Cloudflare? Try: npx wrangler login`);
    process.exit(1);
  }
}
console.log("\nDone. Open https://ltrainer.yochaigg.workers.dev/admin and sign in with your email and password.");
