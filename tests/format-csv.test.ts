import { describe, expect, it } from "vitest";
import { formatMoney, normalizePhone, parseMoney, formatPhone, normalizeInstagram } from "~/lib/format";
import { parseCsv, previewImport } from "~/lib/csv";

describe("phone (E.164, +598 default)", () => {
  it("normalizes Uruguayan mobiles", () => {
    expect(normalizePhone("099 123 456")).toBe("+59899123456");
    expect(normalizePhone("99123456")).toBe("+59899123456");
    expect(normalizePhone("+598 99 123 456")).toBe("+59899123456");
    expect(normalizePhone("0059899123456")).toBe("+59899123456");
    expect(normalizePhone("59899123456")).toBe("+59899123456");
    expect(normalizePhone("2 600 1234")).toBe("+59826001234");
  });
  it("keeps foreign numbers, rejects junk", () => {
    expect(normalizePhone("+54 9 11 2345 6789")).toBe("+5491123456789");
    expect(normalizePhone("123")).toBeNull();
    expect(normalizePhone("abc")).toBeNull();
    expect(normalizePhone("099 12")).toBeNull();
  });
  it("formats", () => expect(formatPhone("+59899123456")).toBe("099 123 456"));
});

describe("money (integer cents)", () => {
  it("parses human input", () => {
    expect(parseMoney("1500")).toBe(150000);
    expect(parseMoney("1.500")).toBe(150000);
    expect(parseMoney("$ 1.500")).toBe(150000);
    expect(parseMoney("1500,50")).toBe(150050);
    expect(parseMoney("1,500.50")).toBe(150050);
    expect(parseMoney("1.234.567")).toBe(123456700);
    expect(parseMoney("abc")).toBeNull();
    expect(parseMoney("")).toBeNull();
  });
  it("formats", () => {
    expect(formatMoney(150000)).toBe("$ 1.500");
    expect(formatMoney(150050)).toBe("$ 1.500,50");
    expect(formatMoney(0)).toBe("$ 0");
  });
});

describe("instagram", () => {
  it("normalizes", () => {
    expect(normalizeInstagram("@ana.fit")).toBe("ana.fit");
    expect(normalizeInstagram("https://instagram.com/ana_fit/")).toBe("ana_fit");
    expect(normalizeInstagram("bad handle!")).toBeNull();
  });
});

describe("CSV import", () => {
  it("parses quotes and semicolons", () => {
    expect(parseCsv('a;"b;c";"d ""q"""\n1;2;3')).toEqual([["a", "b;c", 'd "q"'], ["1", "2", "3"]]);
  });
  it("previews with header + problems", () => {
    const rows = previewImport("nombre,telefono,email,clases\nAna Pérez,099123456,ana@mail.com,5\n,099,bad,x\nBea,099123456,,");
    expect(rows[0]).toMatchObject({ full_name: "Ana Pérez", phone: "+59899123456", email: "ana@mail.com", sessions_left: 5, problems: [] });
    expect(rows[1].problems.length).toBeGreaterThanOrEqual(3);
    expect(rows[2].problems).toContain("phone repeated in file");
  });
  it("works without header", () => {
    expect(previewImport("Ana,099123456,,3")[0]).toMatchObject({ full_name: "Ana", sessions_left: 3 });
  });
});
