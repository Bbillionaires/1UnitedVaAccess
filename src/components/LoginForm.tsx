"use client";
import { startTransition, useActionState } from "react";
import { loginAction, type State } from "@/app/actions";

export function LoginForm({ next }: { next: string }) {
  const [state, run, pending] = useActionState(loginAction, {} as State);
  if (state.ok) {
    return <div className="card" role="status"><h2>Check your email</h2><p>If that address has an account, a sign-in link is on its way. It works once and lasts an hour.</p>
      {state.devUrl && <p className="note turn">Local development: <a href={state.devUrl}>open the sign-in link</a></p>}</div>;
  }
  return (
    <form className="stack" action={run} onSubmit={(e) => { e.preventDefault(); const d = new FormData(e.currentTarget); startTransition(() => run(d)); }}>
      <input type="hidden" name="next" value={next} />
      <div className="field"><label className="q" htmlFor="email">Email</label><input id="email" name="email" type="email" autoComplete="email" required /></div>
      {state.error && <p className="err" role="alert">{state.error}</p>}
      <div><button className="btn" disabled={pending}>{pending ? "Sending…" : "Email me a link"}</button></div>
    </form>
  );
}
