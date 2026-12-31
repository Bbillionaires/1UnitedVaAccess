"use client";
import { startTransition, useActionState } from "react";
import type { State } from "@/app/actions";

/** A form for one server action. Keeps what was typed when something goes wrong. */
export function ActionForm({ action, fields = {}, label, busy = "Working…", kind = "", confirm, className = "stack", children }: {
  action: (s: State, f: FormData) => Promise<State>; fields?: Record<string, string | number>; label: string; busy?: string;
  kind?: string; confirm?: string; className?: string; children?: React.ReactNode;
}) {
  const [state, run, pending] = useActionState(action, {} as State);
  // "action" covers a click made before the page has finished loading; after that, onSubmit takes over.
  return (
    <form className={className} action={confirm ? undefined : run} onSubmit={(e) => {
      e.preventDefault();
      if (confirm && !window.confirm(confirm)) return;
      const data = new FormData(e.currentTarget);
      startTransition(() => run(data));
    }}>
      {Object.entries(fields).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      {children}
      <div><button className={`btn ${kind}`} disabled={pending}>{pending ? busy : label}</button></div>
      <div role="status">
        {state.error && <p className="err">{state.error}</p>}
        {state.ok && !pending && <p className="small">{state.ok}</p>}
      </div>
    </form>
  );
}
