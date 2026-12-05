import { describe, expect, it } from "vitest";
import {
  addDays, localDate, localTime, localToUtc, startOfWeek, weekdayMon0, tzOffsetMinutes, localDayRangeUtc,
} from "~/lib/time";

describe("time (America/Montevideo)", () => {
  it("Montevideo is UTC-3 (no DST since 2015)", () => {
    expect(tzOffsetMinutes(new Date("2026-01-15T12:00:00Z"))).toBe(-180);
    expect(tzOffsetMinutes(new Date("2026-07-15T12:00:00Z"))).toBe(-180);
  });
  it("local -> UTC", () => {
    expect(localToUtc("2026-12-07", "07:30")).toBe("2026-12-07T10:30:00.000Z");
  });
  it("late evening local is next day in UTC", () => {
    expect(localToUtc("2026-12-07", "22:00")).toBe("2026-12-08T01:00:00.000Z");
    expect(localDate("2026-12-08T01:00:00.000Z")).toBe("2026-12-07");
    expect(localTime("2026-12-08T01:00:00.000Z")).toBe("22:00");
  });
  it("just after midnight UTC is still yesterday locally", () => {
    expect(localDate("2027-01-01T02:59:00Z")).toBe("2026-12-31");
    expect(localDate("2027-01-01T03:00:00Z")).toBe("2027-01-01");
  });
  it("historic DST (Oct 2014, Montevideo was UTC-2 in summer)", () => {
    // Summer 2014-15 Uruguay used -02:00.
    expect(localToUtc("2015-01-10", "10:00")).toBe("2015-01-10T12:00:00.000Z");
  });
  it("weeks start Monday", () => {
    expect(weekdayMon0("2026-12-07")).toBe(0); // Monday
    expect(weekdayMon0("2026-12-13")).toBe(6); // Sunday
    expect(startOfWeek("2026-12-13")).toBe("2026-12-07");
    expect(startOfWeek("2027-01-01")).toBe("2026-12-28"); // crosses year
  });
  it("addDays across month/leap", () => {
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
  it("local day range", () => {
    expect(localDayRangeUtc("2026-12-07", "2026-12-08")).toEqual({
      start: "2026-12-07T03:00:00.000Z",
      end: "2026-12-08T03:00:00.000Z",
    });
  });
});
