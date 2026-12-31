"use client";
import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import { bookAction, type State } from "@/app/actions";
import { INTAKE } from "@/lib/intake";
import { Field, Trap } from "./fields";
import { SlotPicker, useReady } from "./SlotPicker";

export function BookForm({ slots, fallbackTz }: { slots: string[]; fallbackTz: string }) {
  const [state, run, pending] = useActionState(bookAction, {} as State);
  const ready = useReady();
  const [step, setStep] = useState(0);
  const [missing, setMissing] = useState<Record<string, string>>({});
  const form = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const last = INTAKE.length;
  const errors = { ...state.errors, ...missing };

  const go = (n: number) => {
    setStep(n);
    requestAnimationFrame(() => { heading.current?.focus(); window.scrollTo({ top: 0 }); });
  };
  useEffect(() => {
    const first = INTAKE.findIndex((s) => s.questions.some((q) => state.errors?.[q.id]));
    if (first >= 0) go(first);
  }, [state]);

  const stepOk = () => {
    const box = form.current!.querySelector<HTMLElement>(`[data-step="${step}"]`)!;
    const bad: Record<string, string> = {};
    for (const g of box.querySelectorAll<HTMLElement>("[data-group]")) {
      if (!g.querySelector("input:checked")) bad[g.dataset.group!] = "Pick at least one.";
    }
    setMissing(bad);
    const invalid = [...box.querySelectorAll<HTMLInputElement>("input, textarea")].find((i) => !i.checkValidity());
    if (invalid) return invalid.reportValidity(), false;
    const group = Object.keys(bad)[0];
    if (group) box.querySelector<HTMLElement>(`[data-group="${group}"] input`)?.focus();
    return !group;
  };

  if (state.ok) {
    return (
      <div className="card" role="status">
        <h1>Your call is booked</h1>
        <p>We've emailed you the details and a sign-in link. Your VAs' bios are in there too, so you can read them before the call.</p>
        {state.devUrl && <p className="note turn">Local development: <a href={state.devUrl}>open the sign-in link from the email</a></p>}
      </div>
    );
  }
  return (
    <form ref={form} className="stack-lg" noValidate onSubmit={(e) => {
      e.preventDefault();
      if (step < last) return void (stepOk() && go(step + 1));
      const data = new FormData(e.currentTarget);
      if (!data.get("slot")) return setMissing({ slot: "Pick a time for your call." });
      setMissing({});
      startTransition(() => run(data));
    }}>
      <div className="stack">
        <p className="soft">Step {step + 1} of {last + 1}</p>
        <h1 ref={heading} tabIndex={-1} style={{ outline: "none", boxShadow: "none" }}>{step < last ? INTAKE[step].title : "Your call"}</h1>
        <p className="soft">{step < last ? INTAKE[step].intro : "You'll meet two VAs matched to your answers, over Google Meet."}</p>
      </div>
      {INTAKE.map((s, i) => (
        <div key={s.title} data-step={i} className="stack-lg" hidden={i !== step}>
          {s.questions.map((q) => <Field key={q.id} q={q} error={errors[q.id]} />)}
        </div>
      ))}
      <div hidden={step !== last}><SlotPicker slots={slots} fallbackTz={fallbackTz} error={errors.slot} /></div>
      <Trap />
      {state.error && <p className="note bad" role="alert">{state.error}</p>}
      <div className="row">
        {step > 0 && <button type="button" className="btn quiet" onClick={() => go(step - 1)}>Back</button>}
        <button className="btn" disabled={pending || !ready}>{step < last ? "Continue" : pending ? "Booking…" : "Book the call"}</button>
      </div>
    </form>
  );
}
