import { describe, expect, it } from "vitest";
import { dailyDue, nextTick } from "~/lib/schedule";

describe("background clock", () => {
  it("ticks on quarter hours", () => {
    expect(new Date(nextTick(Date.parse("2026-12-05T10:07:12Z"))).toISOString()).toBe("2026-12-05T10:15:00.000Z");
    expect(new Date(nextTick(Date.parse("2026-12-05T10:15:00Z"))).toISOString()).toBe("2026-12-05T10:30:00.000Z");
  });
  it("runs the daily job once per Montevideo day, from 03:00", () => {
    const tz = "America/Montevideo";
    expect(dailyDue(new Date("2026-12-05T05:59:00Z"), "2026-12-04", tz)).toBe(false); // 02:59 local
    expect(dailyDue(new Date("2026-12-05T06:00:00Z"), "2026-12-04", tz)).toBe(true); // 03:00 local
    expect(dailyDue(new Date("2026-12-05T06:15:00Z"), "2026-12-05", tz)).toBe(false); // already ran
    expect(dailyDue(new Date("2026-12-05T14:00:00Z"), undefined, tz)).toBe(true); // first ever run
  });
});
