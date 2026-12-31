import { afterEach, expect, test } from "vitest";
import { openSlots, zoned } from "@/lib/slots";
import { safeNext } from "@/lib/auth";
import { scoreVa } from "@/lib/matching";
import { billingStatus } from "@/lib/stripe";
import { PROVIDERS, shouldLock } from "@/lib/tools";

afterEach(() => { delete process.env.AGENCY_TIMEZONE; });

test("wall-clock times survive daylight saving changes", () => {
  expect(zoned(2027, 2, 12, 9, 0, "America/New_York").toISOString()).toBe("2027-03-12T14:00:00.000Z");
  expect(zoned(2027, 2, 15, 9, 0, "America/New_York").toISOString()).toBe("2027-03-15T13:00:00.000Z");
});

test("slots are weekdays in opening hours, after the notice period, and skip busy times", () => {
  const now = new Date("2027-01-01T15:00:00Z"); // Friday, 10am in New York
  const slots = openSlots(now, [{ start: new Date("2027-01-04T14:10:00Z"), end: new Date("2027-01-04T14:20:00Z") }]);
  expect(slots[0].toISOString()).toBe("2027-01-04T14:30:00.000Z"); // Monday 9:30, because 9:00 clashes
  expect(slots.every((s) => ![0, 6].includes(s.getUTCDay()))).toBe(true);
  expect(slots.filter((s) => s.toISOString().startsWith("2027-01-05"))).toHaveLength(16);
});

const va = { skills: ["Cold calling"], tools: ["HubSpot"], languages: ["English"], timezone: "Asia/Manila", hours_per_week: 40, years_experience: 2 };
const answers = { skills: ["Cold calling", "Data entry"], software: ["HubSpot"], languages: ["English"], hours: "20", overlap: "full" };
test("matching rules out VAs without the hours, language or any of the skills", () => {
  const at = new Date("2027-01-04T14:00:00Z");
  expect(scoreVa(va, 0, answers, "America/New_York", at)!.score).toBe(30 + 20 - 10 + 2);
  expect(scoreVa(va, 30, answers, "America/New_York", at)).toBeNull();
  expect(scoreVa(va, 0, { ...answers, languages: ["Spanish"] }, "America/New_York", at)).toBeNull();
  expect(scoreVa(va, 0, { ...answers, skills: ["Bookkeeping"] }, "America/New_York", at)).toBeNull();
});

test("tools lock only after the grace period, by hand, or when service ends", () => {
  const past = new Date(Date.now() - 1000), future = new Date(Date.now() + 1e6);
  expect(shouldLock({ status: "past_due", grace_until: future })).toBe(false);
  expect(shouldLock({ status: "past_due", grace_until: past })).toBe(true);
  expect(shouldLock({ status: "unpaid", grace_until: past })).toBe(true);
  expect(shouldLock({ status: "active", grace_until: past })).toBe(false);
  expect(shouldLock({ status: "active", manual_lock: true })).toBe(true);
  expect(shouldLock({ status: "cancelled" })).toBe(true);
});

test("sign-in only ever returns to this site", () => {
  expect(safeNext("/portal/3")).toBe("/portal/3");
  for (const bad of ["//evil.com", "/\\evil.com", "https://evil.com", "javascript:alert(1)", undefined]) expect(safeNext(bad)).toBe("/account");
});

test("Stripe statuses", () => {
  expect(billingStatus("trialing")).toBe("active");
  expect(billingStatus("unpaid")).toBe("past_due");
  expect(billingStatus("incomplete")).toBeNull();
});

test("ids are read from pasted links so hand-made tools can still be locked", () => {
  expect(PROVIDERS.trello.idFromUrl("https://trello.com/b/AbCd1234/acme-board")).toBe("AbCd1234");
  expect(PROVIDERS.slack.idFromUrl("https://acme.slack.com/archives/C0123ABCDEF")).toBe("C0123ABCDEF");
  expect(PROVIDERS.slack.idFromUrl("https://slack.com/app_redirect?channel=G0123ABCDEF&team=T1")).toBe("G0123ABCDEF");
});
