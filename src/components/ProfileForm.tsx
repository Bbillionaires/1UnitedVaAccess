"use client";
import { startTransition, useActionState } from "react";
import type { State } from "@/app/actions";
import { LANGUAGES, SKILLS, SOFTWARE, type Question } from "@/lib/intake";
import { Field, Trap } from "./fields";
import { useReady, useTimezone } from "./SlotPicker";

const ABOUT: Question[] = [
  { id: "name", label: "Name clients will see", type: "text", required: true, max: 80 },
  { id: "headline", label: "What you do, in one line", type: "text", required: true, max: 100, hint: "For example: Appointment setter for home services" },
  { id: "bio", label: "Bio", type: "long", required: true, max: 1500, hint: "Clients read this before they meet you. Say what you've done and how you work." },
];
const WORK: Question[] = [
  { id: "skills", label: "What do you do well?", type: "many", required: true, options: SKILLS },
  { id: "tools", label: "Which software do you know?", type: "many", required: true, options: SOFTWARE },
  { id: "languages", label: "Languages you work in", type: "many", required: true, options: LANGUAGES },
];
const LINKS: Question[] = [
  { id: "photo_url", label: "Link to your photo", type: "url", hint: "A direct image link starting with https://" },
  { id: "video_url", label: "Link to an intro video", type: "url" },
];

export function ProfileForm({ action, apply, values = {} }: { action: (s: State, f: FormData) => Promise<State>; apply?: boolean; values?: Record<string, any> }) {
  const [state, run, pending] = useActionState(action, {} as State);
  const ready = useReady();
  const detected = useTimezone("UTC");
  const err = state.errors ?? {};
  const tz = values.timezone ?? detected;
  if (apply && state.ok) return <div className="card" role="status"><h2>Application sent</h2><p>We'll review your profile and email you when it's live.</p></div>;
  const show = (q: Question) => <Field key={q.id} q={q} error={err[q.id]} value={values[q.id]} />;
  return (
    <form className="stack-lg" onSubmit={(e) => {
      e.preventDefault();
      const data = new FormData(e.currentTarget);
      startTransition(() => run(data));
    }}>
      {apply && show({ id: "email", label: "Email", type: "email", required: true, hint: "For sign-in and call invites. Clients don't see it." })}
      {ABOUT.map(show)}
      {WORK.map(show)}
      <div className="two">
        <div className="field"><label className="q" htmlFor="hours">Hours a week you can work</label><input id="hours" name="hours" type="number" min={5} max={60} required defaultValue={values.hours_per_week ?? 40} />{err.hours && <p className="err">{err.hours}</p>}</div>
        <div className="field"><label className="q" htmlFor="years">Years of experience</label><input id="years" name="years" type="number" min={0} max={50} required defaultValue={values.years_experience ?? ""} />{err.years && <p className="err">{err.years}</p>}</div>
        <div className="field">
          <label className="q" htmlFor="timezone">Your time zone</label>
          <select key={tz} id="timezone" name="timezone" defaultValue={tz}>{[...new Set([tz, "UTC", ...Intl.supportedValuesOf("timeZone")])].map((z) => <option key={z}>{z}</option>)}</select>
          {err.timezone && <p className="err">{err.timezone}</p>}
        </div>
      </div>
      {LINKS.map(show)}
      {apply && <Trap />}
      <div role="status">
        {(state.error || state.errors) && <p className="note bad">{state.error ?? "Some answers need another look. They're marked above."}</p>}
        {state.ok && <p className="note good">{state.ok}</p>}
      </div>
      <div><button className="btn" disabled={pending || !ready}>{pending ? "Saving…" : apply ? "Send application" : "Save profile"}</button></div>
    </form>
  );
}
