import { all, first, run, token, uid, type Db } from "./index";
import type { HealthDeclaration } from "./types";

/**
 * Make sure the client has a health declaration (pending or signed).
 * Returns the token of the pending one, or null if already signed.
 */
export async function ensureDeclaration(db: Db, clientId: string): Promise<string | null> {
  const signed = await first<{ id: string }>(
    db,
    "SELECT id FROM health_declarations WHERE client_id = ? AND status = 'signed' LIMIT 1",
    clientId,
  );
  if (signed) return null;
  const pending = await first<{ token: string }>(
    db,
    "SELECT token FROM health_declarations WHERE client_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1",
    clientId,
  );
  if (pending) return pending.token;
  const t = token();
  await run(db, "INSERT INTO health_declarations (id, client_id, token) VALUES (?, ?, ?)", uid(), clientId, t);
  return t;
}

export async function getDeclarationByToken(db: Db, t: string) {
  return first<HealthDeclaration & { full_name: string }>(
    db,
    `SELECT h.*, c.full_name FROM health_declarations h JOIN clients c ON c.id = h.client_id WHERE h.token = ?`,
    t,
  );
}

export async function getDeclaration(db: Db, id: string) {
  return first<HealthDeclaration & { full_name: string }>(
    db,
    `SELECT h.*, c.full_name FROM health_declarations h JOIN clients c ON c.id = h.client_id WHERE h.id = ?`,
    id,
  );
}

export async function clientDeclarations(db: Db, clientId: string) {
  return all<Omit<HealthDeclaration, "signature_png">>(
    db,
    `SELECT id, client_id, token, status, answers_json, signer_name, signer_document, signed_at, sent_at, created_at
     FROM health_declarations WHERE client_id = ? ORDER BY created_at DESC`,
    clientId,
  );
}

export async function markDeclarationSent(db: Db, t: string) {
  await run(db, "UPDATE health_declarations SET sent_at = ? WHERE token = ?", new Date().toISOString(), t);
}

export async function signDeclaration(
  db: Db,
  t: string,
  d: { answers: Record<string, unknown>; signer_name: string; signer_document: string; signature_png: string },
) {
  const r = await run(
    db,
    `UPDATE health_declarations SET status = 'signed', answers_json = ?, signer_name = ?, signer_document = ?,
       signature_png = ?, signed_at = ? WHERE token = ? AND status = 'pending'`,
    JSON.stringify(d.answers),
    d.signer_name,
    d.signer_document,
    d.signature_png,
    new Date().toISOString(),
    t,
  );
  return (r.meta.changes ?? 0) > 0;
}
