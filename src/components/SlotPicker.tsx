"use client";
import { useSyncExternalStore } from "react";

const never = () => () => {};
/** False until the page can handle clicks. Submitting before then would put the answers in the address bar. */
export const useReady = () => useSyncExternalStore(never, () => true, () => false);
export const useTimezone = (fallback: string) =>
  useSyncExternalStore(never, () => Intl.DateTimeFormat().resolvedOptions().timeZone || fallback, () => fallback);

export function SlotPicker({ slots, fallbackTz, error }: { slots: string[]; fallbackTz: string; error?: string }) {
  const tz = useTimezone(fallbackTz);
  const day = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "long", month: "long", day: "numeric" });
  const time = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" });
  const days = new Map<string, string[]>();
  for (const s of slots) days.set(day.format(new Date(s)), [...(days.get(day.format(new Date(s))) ?? []), s]);
  return (
    <fieldset>
      <legend>Pick a time</legend>
      <input type="hidden" name="timezone" value={tz} />
      <p className="hint">Times are in {tz.replace(/_/g, " ")}.</p>
      {error && <p className="err">{error}</p>}
      {!slots.length && <p className="note">Every time is taken for now. Please check back tomorrow.</p>}
      <div className="days">
        {[...days].map(([d, list]) => (
          <div key={d}>
            <h4>{d}</h4>
            <div className="picks">
              {list.map((s) => <label className="pick" key={s}><input type="radio" name="slot" value={s} aria-label={`${d}, ${time.format(new Date(s))}`} /><span>{time.format(new Date(s))}</span></label>)}
            </div>
          </div>
        ))}
      </div>
    </fieldset>
  );
}
