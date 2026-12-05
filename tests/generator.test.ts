import { describe, expect, it } from "vitest";
import { generateSessions, type RuleInput } from "~/lib/generator";

const types = [{ id: "t1", duration_min: 60, active: 1 }, { id: "t2", duration_min: 45, active: 0 }];
const rule = (o: Partial<RuleInput> = {}): RuleInput => ({
  id: "r1", session_type_id: "t1", weekday: 0, start_time: "07:00", location: "Parque Rodó",
  capacity: 6, client_id: null, valid_from: "2026-01-01", valid_until: null, active: 1, ...o,
});

describe("generateSessions", () => {
  it("creates 8 weekly sessions by default", () => {
    const s = generateSessions([rule()], types, "2026-12-07");
    expect(s).toHaveLength(8);
    expect(s[0].starts_at).toBe("2026-12-07T10:00:00.000Z");
    expect(s[0].ends_at).toBe("2026-12-07T11:00:00.000Z");
    expect(s[7].local_date).toBe("2027-01-25");
  });
  it("finds the first matching weekday when starting mid-week", () => {
    const s = generateSessions([rule({ weekday: 2 })], types, "2026-12-11"); // Fri -> next Wed
    expect(s[0].local_date).toBe("2026-12-16");
  });
  it("same weekday as today is included", () => {
    const s = generateSessions([rule({ weekday: 4 })], types, "2026-12-11");
    expect(s[0].local_date).toBe("2026-12-11");
  });
  it("late-night local slot lands on next UTC day but keeps local date", () => {
    const s = generateSessions([rule({ weekday: 6, start_time: "21:30" })], types, "2026-12-07");
    expect(s[0].local_date).toBe("2026-12-13");
    expect(s[0].starts_at).toBe("2026-12-14T00:30:00.000Z");
  });
  it("respects valid_from and valid_until (inclusive)", () => {
    const s = generateSessions([rule({ valid_from: "2026-12-14", valid_until: "2026-12-28" })], types, "2026-12-07");
    expect(s.map((x) => x.local_date)).toEqual(["2026-12-14", "2026-12-21", "2026-12-28"]);
  });
  it("skips inactive rules and inactive types", () => {
    expect(generateSessions([rule({ active: 0 })], types, "2026-12-07")).toHaveLength(0);
    expect(generateSessions([rule({ session_type_id: "t2" })], types, "2026-12-07")).toHaveLength(0);
  });
  it("skips sessions already in the past (notBefore)", () => {
    const s = generateSessions([rule()], types, "2026-12-07", { notBefore: "2026-12-07T12:00:00.000Z" });
    expect(s[0].local_date).toBe("2026-12-14");
  });
  it("is deterministic (idempotent input for INSERT OR IGNORE)", () => {
    const a = generateSessions([rule(), rule({ id: "r2", weekday: 3 })], types, "2026-12-07");
    const b = generateSessions([rule(), rule({ id: "r2", weekday: 3 })], types, "2026-12-07");
    expect(a).toEqual(b);
    const keys = new Set(a.map((x) => x.recurring_rule_id + x.starts_at));
    expect(keys.size).toBe(a.length);
  });
  it("crosses year boundary", () => {
    const s = generateSessions([rule({ weekday: 3 })], types, "2026-12-28", { weeks: 2 });
    expect(s.map((x) => x.local_date)).toEqual(["2026-12-31", "2027-01-07"]);
  });
  it("custom weeks and carries fixed client", () => {
    const s = generateSessions([rule({ client_id: "c1" })], types, "2026-12-07", { weeks: 1 });
    expect(s).toHaveLength(1);
    expect(s[0].client_id).toBe("c1");
  });
});
