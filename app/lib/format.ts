/** Formatting / parsing helpers shared by server and client. */

/** 150000 -> "$ 1.500" (UYU, Uruguayan grouping). Shows decimals only when needed. */
export function formatMoney(cents: number | null | undefined, currency = "UYU"): string {
  if (cents === null || cents === undefined) return "—";
  const neg = cents < 0;
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100);
  const dec = abs % 100;
  const grouped = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const sym = currency === "UYU" ? "$" : currency + " ";
  return `${neg ? "-" : ""}${sym} ${grouped}${dec ? "," + String(dec).padStart(2, "0") : ""}`;
}

/**
 * Parse a peso amount typed by a human into cents.
 * "1500" "1.500" "1500,50" "$ 1.500" "1,500.50" -> cents. Returns null if invalid.
 */
export function parseMoney(input: string): number | null {
  let s = input.trim().replace(/[$\sUYU]/gi, "");
  if (!s) return null;
  if (!/^[\d.,]+$/.test(s)) return null;
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  let decSep: string | null = null;
  if (lastComma > -1 && lastDot > -1) decSep = lastComma > lastDot ? "," : ".";
  else if (lastComma > -1) decSep = s.length - lastComma - 1 <= 2 ? "," : null;
  else if (lastDot > -1) decSep = s.length - lastDot - 1 <= 2 && s.split(".").length === 2 ? "." : null;
  let intPart = s;
  let decPart = "";
  if (decSep) {
    const i = s.lastIndexOf(decSep);
    intPart = s.slice(0, i);
    decPart = s.slice(i + 1);
  }
  intPart = intPart.replace(/[.,]/g, "");
  if (!/^\d*$/.test(intPart) || !/^\d{0,2}$/.test(decPart)) return null;
  const cents = Number(intPart || "0") * 100 + Number((decPart + "00").slice(0, 2));
  return Number.isSafeInteger(cents) ? cents : null;
}

/** For form inputs: cents -> "1500" or "1500,50". */
export function centsToInput(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return "";
  const whole = Math.floor(cents / 100);
  const dec = cents % 100;
  return dec ? `${whole},${String(dec).padStart(2, "0")}` : String(whole);
}

/**
 * Normalize a phone number to E.164, defaulting to Uruguay (+598).
 * "099 123 456" -> "+59899123456", "+54 9 11 ..." kept. Returns null if invalid.
 */
export function normalizePhone(input: string, defaultCountry = "598"): string | null {
  let s = input.trim();
  if (!s) return null;
  s = s.replace(/[\s\-().]/g, "");
  if (s.startsWith("00")) s = "+" + s.slice(2);
  if (!s.startsWith("+")) {
    if (!/^\d+$/.test(s)) return null;
    if (s.startsWith(defaultCountry) && s.length >= defaultCountry.length + 8) s = "+" + s;
    else s = "+" + defaultCountry + s.replace(/^0+/, "");
  }
  if (!/^\+[1-9]\d{7,14}$/.test(s)) return null;
  // Uruguay: mobile 9 digits starting with 9 after +598 (e.g. +59899123456), landline 8 digits.
  if (s.startsWith("+598")) {
    const n = s.slice(4);
    if (!/^(9\d{7}|[24]\d{7})$/.test(n)) return null;
  }
  return s;
}

/** "+59899123456" -> "099 123 456" for Uruguayan numbers, otherwise as stored. */
export function formatPhone(e164: string | null | undefined): string {
  if (!e164) return "";
  const m = /^\+598(9\d)(\d{3})(\d{3})$/.exec(e164);
  if (m) return `0${m[1]} ${m[2]} ${m[3]}`;
  return e164;
}

/** wa.me link with an optional prefilled message. */
export function whatsappLink(e164: string, text?: string): string {
  const n = e164.replace(/^\+/, "");
  return `https://wa.me/${n}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}

export function normalizeInstagram(input: string): string | null {
  const s = input.trim().replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/^@/, "").replace(/\/.*$/, "");
  if (!s) return null;
  return /^[A-Za-z0-9._]{1,30}$/.test(s) ? s : null;
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
}
