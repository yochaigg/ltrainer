#!/usr/bin/env node
/**
 * One-time (and safe to re-run) Cloudflare setup:
 *   1. log in to Cloudflare (browser opens)
 *   2. create the D1 database "ltrainer-db" if it doesn't exist
 *   3. write its id into wrangler.jsonc
 *   4. apply all migrations to the remote database
 *   5. build and deploy the Worker
 * Usage (PowerShell):  npm run setup:cloud
 */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const DB_NAME = "ltrainer-db";
const isWin = process.platform === "win32";

function run(cmd, args, { capture = false } = {}) {
  const r = spawnSync(cmd, args, { stdio: capture ? ["inherit", "pipe", "inherit"] : "inherit", shell: isWin, encoding: "utf8" });
  if (r.status !== 0 && !capture) {
    console.error(`\n✗ Command failed: ${cmd} ${args.join(" ")}`);
    process.exit(r.status ?? 1);
  }
  return r;
}
const step = (n, s) => console.log(`\n── ${n}. ${s}`);

step(1, "Checking Cloudflare login");
const who = run("npx", ["wrangler", "whoami"], { capture: true });
if (who.status !== 0 || /not authenticated/i.test(who.stdout ?? "")) run("npx", ["wrangler", "login"]);

step(2, `Finding or creating D1 database "${DB_NAME}"`);
const listDbs = () => {
  const r = run("npx", ["wrangler", "d1", "list", "--json"], { capture: true });
  const txt = r.stdout ?? "[]";
  const json = JSON.parse(txt.slice(txt.indexOf("[")));
  return json.find((d) => d.name === DB_NAME);
};
let db = listDbs();
if (!db) {
  run("npx", ["wrangler", "d1", "create", DB_NAME, "--location", "enam"]);
  db = listDbs();
}
if (!db) {
  console.error("✗ Could not find the database after creating it.");
  process.exit(1);
}
const id = db.uuid ?? db.id;
console.log(`✓ Database id: ${id}`);

step(3, "Writing the database id into wrangler.jsonc");
const cfg = readFileSync("wrangler.jsonc", "utf8");
const next = cfg.replace(/("database_id":\s*")[^"]*(")/, `$1${id}$2`);
if (next !== cfg) writeFileSync("wrangler.jsonc", next);
console.log("✓ wrangler.jsonc updated");

step(4, "Applying migrations to the remote database (answer y if asked)");
run("npx", ["wrangler", "d1", "migrations", "apply", DB_NAME, "--remote"]);

step(5, "Building and deploying");
run("npm", ["run", "deploy"]);

console.log(`
✓ Done. Your app is live at the workers.dev URL printed above (…/admin).
  /admin stays locked ("Forbidden") until you finish the Cloudflare Access
  steps in the README and run:  npm run setup:secrets
  Then save the database id to git:
    git add wrangler.jsonc; git commit -m "Set D1 database id"; git push
`);
