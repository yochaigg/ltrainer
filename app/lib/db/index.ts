/**
 * Tiny typed query layer over D1. Every query is parameterized (`?`).
 * Functions take the database as their first argument so they can be unit
 * tested against a local SQLite.
 */
export type Db = D1Database;

export function uid(): string {
  return crypto.randomUUID();
}

export function token(bytes = 24): string {
  const b = new Uint8Array(bytes);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function all<T>(db: Db, sql: string, ...params: unknown[]): Promise<T[]> {
  const r = await db.prepare(sql).bind(...params).all<T>();
  return r.results ?? [];
}

export async function first<T>(db: Db, sql: string, ...params: unknown[]): Promise<T | null> {
  return (await db.prepare(sql).bind(...params).first<T>()) ?? null;
}

export async function run(db: Db, sql: string, ...params: unknown[]) {
  return db.prepare(sql).bind(...params).run();
}

export function stmt(db: Db, sql: string, ...params: unknown[]): D1PreparedStatement {
  return db.prepare(sql).bind(...params);
}

/** Run statements atomically (D1 batch = one transaction). */
export async function tx(db: Db, statements: D1PreparedStatement[]) {
  if (statements.length === 0) return [];
  return db.batch(statements);
}

export const nowIso = () => new Date().toISOString();
