import { config } from "./config";

/** Offset of `tz` from UTC at `at`, in ms. */
export function tzOffset(at: Date, tz: string): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric",
      hour: "numeric", minute: "numeric", second: "numeric",
    }).formatToParts(at).map((x) => [x.type, Number(x.value)]),
  );
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(at.getTime() / 1000) * 1000;
}

/** Wall-clock time in `tz` to an instant, correct across daylight saving changes. */
export function zoned(y: number, m: number, d: number, h: number, min: number, tz: string): Date {
  const wall = Date.UTC(y, m, d, h, min);
  const first = wall - tzOffset(new Date(wall), tz);
  return new Date(wall - tzOffset(new Date(first), tz));
}

export type Busy = { start: Date; end: Date };

/** Open intro-call times: weekdays, inside opening hours, not busy. */
export function openSlots(now: Date, busy: Busy[]): Date[] {
  const { timezone, callMinutes, openHour, closeHour, noticeHours, horizonDays } = config;
  const earliest = now.getTime() + noticeHours * 3600_000;
  const local = new Date(now.getTime() + tzOffset(now, timezone));
  const out: Date[] = [];
  for (let i = 0; i <= horizonDays; i++) {
    const day = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + i));
    if (day.getUTCDay() === 0 || day.getUTCDay() === 6) continue;
    for (let m = openHour * 60; m + callMinutes <= closeHour * 60; m += callMinutes) {
      const start = zoned(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), 0, m, timezone);
      const end = start.getTime() + callMinutes * 60_000;
      if (start.getTime() < earliest) continue;
      if (busy.some((b) => b.start.getTime() < end && b.end.getTime() > start.getTime())) continue;
      out.push(start);
    }
  }
  return out;
}

export function isTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz.length > 0;
  } catch {
    return false;
  }
}

export function formatWhen(at: Date, tz: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: tz, weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
  }).format(at);
}
