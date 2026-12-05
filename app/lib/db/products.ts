import { all, first, run, stmt, tx, uid, type Db } from "./index";
import type { Product, ProductType, PromotionRow } from "./types";
import type { AppliesTo } from "../credits";

export interface ProductInput {
  type: ProductType;
  name: string;
  sessions_included: number | null;
  price_cents: number;
  valid_days: number;
  applies_to: AppliesTo;
  active: boolean;
}

export async function listProducts(db: Db, opts: { activeOnly?: boolean } = {}) {
  return all<Product & { sold: number }>(
    db,
    `SELECT p.*, (SELECT COUNT(*) FROM client_products cp WHERE cp.product_id = p.id) AS sold
     FROM products p ${opts.activeOnly ? "WHERE p.active = 1" : ""}
     ORDER BY p.active DESC, p.type, p.price_cents`,
  );
}

export async function getProduct(db: Db, id: string) {
  return first<Product>(db, "SELECT * FROM products WHERE id = ?", id);
}

export async function createProduct(db: Db, p: ProductInput) {
  const id = uid();
  await run(
    db,
    `INSERT INTO products (id, type, name, sessions_included, price_cents, valid_days, applies_to, active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    p.type,
    p.name,
    p.sessions_included,
    p.price_cents,
    p.valid_days,
    p.applies_to,
    p.active ? 1 : 0,
  );
  return id;
}

/** Updates a product. A price change is recorded in price_history. Existing packs keep the price they were sold at. */
export async function updateProduct(db: Db, id: string, p: ProductInput) {
  const cur = await getProduct(db, id);
  if (!cur) throw new Error("Product not found");
  const statements = [
    stmt(
      db,
      `UPDATE products SET type = ?, name = ?, sessions_included = ?, price_cents = ?, valid_days = ?,
         applies_to = ?, active = ? WHERE id = ?`,
      p.type,
      p.name,
      p.sessions_included,
      p.price_cents,
      p.valid_days,
      p.applies_to,
      p.active ? 1 : 0,
      id,
    ),
  ];
  if (cur.price_cents !== p.price_cents) {
    statements.push(
      stmt(
        db,
        "INSERT INTO price_history (id, product_id, old_cents, new_cents) VALUES (?, ?, ?, ?)",
        uid(),
        id,
        cur.price_cents,
        p.price_cents,
      ),
    );
  }
  await tx(db, statements);
}

export async function priceHistory(db: Db, productId: string) {
  return all<{ id: string; old_cents: number; new_cents: number; created_at: string }>(
    db,
    "SELECT * FROM price_history WHERE product_id = ? ORDER BY created_at DESC",
    productId,
  );
}

// -------------------------------------------------------------- promotions

export interface PromotionInput {
  name: string;
  code: string | null;
  kind: "percent" | "fixed";
  value: number;
  product_id: string | null;
  valid_from: string | null;
  valid_until: string | null;
  max_uses: number | null;
  active: boolean;
}

export async function listPromotions(db: Db, opts: { activeOnly?: boolean } = {}) {
  return all<PromotionRow & { product_name: string | null }>(
    db,
    `SELECT pr.*, p.name AS product_name FROM promotions pr
     LEFT JOIN products p ON p.id = pr.product_id
     ${opts.activeOnly ? "WHERE pr.active = 1" : ""}
     ORDER BY pr.active DESC, pr.created_at DESC`,
  );
}

export async function getPromotion(db: Db, id: string) {
  return first<PromotionRow>(db, "SELECT * FROM promotions WHERE id = ?", id);
}

export async function createPromotion(db: Db, p: PromotionInput) {
  const id = uid();
  await run(
    db,
    `INSERT INTO promotions (id, name, code, kind, value, product_id, valid_from, valid_until, max_uses, active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    p.name,
    p.code,
    p.kind,
    p.value,
    p.product_id,
    p.valid_from,
    p.valid_until,
    p.max_uses,
    p.active ? 1 : 0,
  );
  return id;
}

export async function updatePromotion(db: Db, id: string, p: PromotionInput) {
  await run(
    db,
    `UPDATE promotions SET name = ?, code = ?, kind = ?, value = ?, product_id = ?, valid_from = ?,
       valid_until = ?, max_uses = ?, active = ? WHERE id = ?`,
    p.name,
    p.code,
    p.kind,
    p.value,
    p.product_id,
    p.valid_from,
    p.valid_until,
    p.max_uses,
    p.active ? 1 : 0,
    id,
  );
}
