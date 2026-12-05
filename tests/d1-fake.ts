/** Minimal D1 stand-in backed by Node's built-in SQLite, for tests only. */
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

class Stmt {
  params: unknown[] = [];
  constructor(private db: DatabaseSync, public sql: string) {}
  bind(...p: unknown[]) {
    const s = new Stmt(this.db, this.sql);
    s.params = p.map((v) => (v === undefined ? null : typeof v === "boolean" ? (v ? 1 : 0) : v));
    return s;
  }
  async all() { return { results: this.db.prepare(this.sql).all(...(this.params as never[])), success: true, meta: {} }; }
  async first() { return this.db.prepare(this.sql).get(...(this.params as never[])) ?? null; }
  async run() { return this.runSync(); }
  runSync() {
    const r = this.db.prepare(this.sql).run(...(this.params as never[]));
    return { success: true, results: [], meta: { changes: Number(r.changes) } };
  }
}

export function makeDb() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  const dir = join(__dirname, "..", "migrations");
  for (const f of readdirSync(dir).sort()) db.exec(readFileSync(join(dir, f), "utf8"));
  const d1 = {
    prepare: (sql: string) => new Stmt(db, sql),
    async batch(stmts: Stmt[]) {
      db.exec("BEGIN");
      try {
        const out = stmts.map((s) => s.runSync());
        db.exec("COMMIT");
        return out;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
    raw: db,
  };
  return d1 as unknown as D1Database & { raw: DatabaseSync };
}
