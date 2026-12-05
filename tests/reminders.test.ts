import { describe, expect, it } from "vitest";
import { autoRenewDue, dayBeforeDue, hoursBeforeDue, isDaytime, needsRenewalNudge, renewalStartDate } from "~/lib/reminders";

const S = { dayBefore: true, dayBeforeTime: "19:00", hoursBefore: 2 };
// Montevideo = UTC-3. 8 Dec 19:00 local = 22:00Z. Class 9 Dec 08:00 local = 11:00Z.
const cls = "2026-12-09T11:00:00.000Z";

describe("day-before reminder", () => {
  it("due after 19:00 the evening before", () => {
    expect(dayBeforeDue(cls, new Date("2026-12-08T21:59:00Z"), S)).toBe(false); // 18:59
    expect(dayBeforeDue(cls, new Date("2026-12-08T22:00:00Z"), S)).toBe(true); // 19:00
    expect(dayBeforeDue(cls, new Date("2026-12-09T02:30:00Z"), S)).toBe(true); // 23:30 local, still 8 Dec
  });
  it("not after local midnight (class is now 'today')", () => {
    expect(dayBeforeDue(cls, new Date("2026-12-09T03:01:00Z"), S)).toBe(false);
  });
  it("late-evening class: tomorrow 22:00 local is next day UTC", () => {
    const late = "2026-12-10T01:00:00.000Z"; // 9 Dec 22:00 local
    expect(dayBeforeDue(late, new Date("2026-12-08T22:30:00Z"), S)).toBe(true);
  });
  it("off switch", () => expect(dayBeforeDue(cls, new Date("2026-12-08T22:00:00Z"), { ...S, dayBefore: false })).toBe(false));
});

describe("hours-before reminder", () => {
  const booked = "2026-12-01T10:00:00Z";
  it("due inside the 2h window", () => {
    expect(hoursBeforeDue(cls, booked, new Date("2026-12-09T08:59:00Z"), S)).toBe(false);
    expect(hoursBeforeDue(cls, booked, new Date("2026-12-09T09:00:00Z"), S)).toBe(true);
    expect(hoursBeforeDue(cls, booked, new Date("2026-12-09T10:59:00Z"), S)).toBe(true);
    expect(hoursBeforeDue(cls, booked, new Date("2026-12-09T11:00:00Z"), S)).toBe(false);
  });
  it("skips people who booked inside the window", () => {
    expect(hoursBeforeDue(cls, "2026-12-09T10:00:00Z", new Date("2026-12-09T10:15:00Z"), S)).toBe(false);
  });
  it("0 = off", () => expect(hoursBeforeDue(cls, booked, new Date("2026-12-09T10:00:00Z"), { ...S, hoursBefore: 0 })).toBe(false));
});

describe("renewals", () => {
  const now = new Date("2026-12-10T15:00:00Z");
  const p = { sessions_left: 5, expires_at: "2026-12-30T03:00:00Z", status: "active", auto_renew: 0, renewed_to_id: null, has_other_pack: 0 };
  it("nudge when low or expiring", () => {
    expect(needsRenewalNudge(p, now)).toBe(false);
    expect(needsRenewalNudge({ ...p, sessions_left: 2 }, now)).toBe(true);
    expect(needsRenewalNudge({ ...p, expires_at: "2026-12-12T03:00:00Z" }, now)).toBe(true);
    expect(needsRenewalNudge({ ...p, sessions_left: null }, now)).toBe(false);
  });
  it("no nudge if auto-renew, already renewed, or another pack exists", () => {
    expect(needsRenewalNudge({ ...p, sessions_left: 1, auto_renew: 1 }, now)).toBe(false);
    expect(needsRenewalNudge({ ...p, sessions_left: 1, renewed_to_id: "x" }, now)).toBe(false);
    expect(needsRenewalNudge({ ...p, sessions_left: 1, has_other_pack: 1 }, now)).toBe(false);
  });
  it("auto-renew when used up or expired", () => {
    const a = { ...p, auto_renew: 1 };
    expect(autoRenewDue(a, now)).toBe(false);
    expect(autoRenewDue({ ...a, sessions_left: 0 }, now)).toBe(true);
    expect(autoRenewDue({ ...a, expires_at: "2026-12-10T03:00:00Z" }, now)).toBe(true);
    expect(autoRenewDue({ ...a, sessions_left: 0, renewed_to_id: "x" }, now)).toBe(false);
    expect(autoRenewDue({ ...a, sessions_left: 0, status: "cancelled" }, now)).toBe(false);
  });
  it("renewal start date", () => {
    expect(renewalStartDate({ sessions_left: 0, expires_at: "2026-12-30T03:00:00Z" }, now)).toBe("2026-12-10"); // used up -> today
    expect(renewalStartDate({ sessions_left: 3, expires_at: "2026-12-08T03:00:00Z" }, now)).toBe("2026-12-10"); // expired -> today
    expect(renewalStartDate({ sessions_left: null, expires_at: "2026-12-12T03:00:00Z" }, now)).toBe("2026-12-12"); // future -> day after end
  });
  it("daytime", () => {
    expect(isDaytime(new Date("2026-12-10T12:59:00Z"))).toBe(false); // 09:59
    expect(isDaytime(new Date("2026-12-10T13:00:00Z"))).toBe(true);
    expect(isDaytime(new Date("2026-12-11T00:00:00Z"))).toBe(false); // 21:00
  });
});
