/** CSV parsing for the client import (pure; unit-tested). */
import { normalizePhone } from "./format";

export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  const firstLine = src.split("\n", 1)[0] ?? "";
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"' && cell === "") quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c !== ""));
}

export interface ImportPreviewRow {
  line: number;
  full_name: string;
  phone: string | null;
  email: string | null;
  sessions_left: number | null;
  problems: string[];
}

const HEADER_ALIASES: Record<string, keyof Omit<ImportPreviewRow, "line" | "problems">> = {
  name: "full_name",
  full_name: "full_name",
  nombre: "full_name",
  phone: "phone",
  telefono: "phone",
  teléfono: "phone",
  celular: "phone",
  whatsapp: "phone",
  email: "email",
  mail: "email",
  "e-mail": "email",
  sessions_left: "sessions_left",
  sessions: "sessions_left",
  clases: "sessions_left",
  creditos: "sessions_left",
  créditos: "sessions_left",
};

export function previewImport(text: string): ImportPreviewRow[] {
  const rows = parseCsv(text);
  if (rows.length === 0) return [];
  let cols: (keyof Omit<ImportPreviewRow, "line" | "problems">)[] = ["full_name", "phone", "email", "sessions_left"];
  let start = 0;
  const head = rows[0].map((h) => h.toLowerCase().replace(/\s+/g, "_"));
  if (head.some((h) => HEADER_ALIASES[h])) {
    cols = head.map((h) => HEADER_ALIASES[h] ?? ("" as never));
    start = 1;
  }
  const out: ImportPreviewRow[] = [];
  const seen = new Set<string>();
  for (let i = start; i < rows.length; i++) {
    const r: Record<string, string> = {};
    cols.forEach((c, j) => {
      if (c) r[c] = rows[i][j] ?? "";
    });
    const problems: string[] = [];
    const full_name = (r.full_name ?? "").trim();
    if (!full_name) problems.push("name missing");
    let phone: string | null = null;
    if (r.phone) {
      phone = normalizePhone(r.phone);
      if (!phone) problems.push(`bad phone "${r.phone}"`);
      else if (seen.has(phone)) problems.push("phone repeated in file");
      else seen.add(phone);
    }
    let email: string | null = (r.email ?? "").trim().toLowerCase() || null;
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      problems.push(`bad email "${email}"`);
      email = null;
    }
    let sessions_left: number | null = null;
    if (r.sessions_left) {
      if (/^\d{1,3}$/.test(r.sessions_left)) sessions_left = Number(r.sessions_left);
      else problems.push(`bad sessions "${r.sessions_left}"`);
    }
    out.push({ line: i + 1, full_name, phone, email, sessions_left, problems });
  }
  return out;
}
