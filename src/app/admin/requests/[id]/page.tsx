import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/ActionForm";
import { money } from "@/components/ui";
import { requireAdmin } from "@/lib/auth";
import { config } from "@/lib/config";
import { db, one } from "@/lib/db";
import { answerText, QUESTIONS } from "@/lib/intake";
import { formatWhen } from "@/lib/slots";
import { shouldLock, type Tool } from "@/lib/tools";
import { KIND_NAME } from "@/lib/tools/types";
import { completeTodoAction, meetLinkAction, retryToolAction, swapAction, teamBillingAction, teamCancelAction, teamChooseAction } from "../../../actions";

export const metadata: Metadata = { title: "Client" };

export default async function AdminRequest({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) notFound();
  const r = (await one(db, `select r.*, u.email, m.starts_at, m.meet_url, m.sync, m.sync_error, v.name va_name from requests r join users u on u.id = r.client_user_id join meetings m on m.request_id = r.id left join vas v on v.id = r.chosen_va_id where r.id = $1`, [id])) ?? notFound();
  const candidates = await db.query(`select v.id, v.name, c.status, c.score, c.reasons from candidates c join vas v on v.id = c.va_id where c.request_id = $1 order by c.created_at, c.score desc`, [id]);
  const live = candidates.filter((c) => ["invited", "accepted"].includes(c.status));
  const others = await db.query(`select id, name, headline from vas where status = 'active' and hourly_rate_cents is not null and not (id = any($1::bigint[])) order by name`, [live.map((c) => c.id)]);
  const tools = await db.query<Tool>(`select * from tools where request_id = $1 order by id`, [id]);
  const b = await one(db, `select * from billing where request_id = $1`, [id]);
  const events = await db.query(`select * from events where request_id = $1 order by id desc limit 100`, [id]);
  const f = { request_id: id };
  return (
    <>
      <div className="stack"><h1>{r.business_name}</h1><p className="soft"><a href={`mailto:${r.email}`}>{r.email}</a></p></div>
      <div className="two">
        <section className="card"><h2>Call</h2>
          <p>{formatWhen(new Date(r.starts_at), config.timezone)}</p>
          {r.meet_url && <p style={{ overflowWrap: "anywhere" }}><a href={r.meet_url}>{r.meet_url}</a></p>}
          {r.sync === "error" && <p className="note bad">Google Calendar didn't update: {r.sync_error}. We'll keep trying.</p>}
          {r.stage === "booked" && <>
            {(r.sync === "manual" || r.sync === "error") && <ActionForm className="inline-form" action={meetLinkAction} fields={f} label={r.meet_url ? "Change link" : "Add link"} kind="sm">
              <div className="field"><label className="q" htmlFor="url">Google Meet link</label><input id="url" name="url" type="url" required /></div></ActionForm>}
            <ActionForm action={teamCancelAction} fields={f} label="Cancel the call" kind="danger sm" confirm="Cancel this call and email everyone?" /></>}
        </section>
        <section className="card"><h2>{r.va_name ? `VA: ${r.va_name}` : "VAs on the call"}</h2>
          {candidates.map((c) => (
            <div key={c.id} className="stack" style={{ gap: "0.4rem", borderBottom: "1px solid var(--line)", paddingBottom: "0.75rem" }}>
              <div className="row between"><strong>{c.name}</strong><span className={`tag ${c.status === "accepted" ? "good" : c.status === "declined" ? "bad" : ""}`}>{{ invited: "Not confirmed", accepted: "Confirmed", declined: "Can't make it", passed: "Client passed", removed: "Removed" }[c.status as string]}</span></div>
              <p className="small soft">{c.reasons.join(". ")}{c.score > 0 && `. Match score ${c.score}`}</p>
              {r.stage === "booked" && live.includes(c) && <div className="row">
                <ActionForm action={teamChooseAction} fields={{ ...f, va_id: c.id }} label="Client chose them" kind="quiet sm" confirm={`Start service with ${c.name}?`} />
                <ActionForm action={swapAction} fields={{ ...f, remove: c.id }} label="Remove" kind="quiet sm" confirm={`Take ${c.name} off the call?`} /></div>}
            </div>))}
          {r.stage === "booked" && live.length < 2 && others.length > 0 && <ActionForm className="inline-form" action={swapAction} fields={f} label="Add" kind="sm">
            <div className="field"><label className="q" htmlFor="add">Add a VA</label><select id="add" name="add">{others.map((o) => <option key={o.id} value={o.id}>{o.name}: {o.headline}</option>)}</select></div></ActionForm>}
        </section>
      </div>
      {b && <section className="card"><div className="row between"><h2>Billing: {money(b.monthly_cents)} a month</h2><span className={`tag ${b.status === "active" ? "good" : "bad"}`}>{{ unpaid: "Not paid yet", active: "Paid up", past_due: "Overdue", cancelled: "Ended" }[b.status as string]}</span></div>
        <p>{shouldLock(b) ? "Managed tools should be locked." : b.grace_until ? `Managed tools lock on ${formatWhen(new Date(b.grace_until), config.timezone)} unless they pay.` : "Managed tools are open."}</p>
        {b.first_sent_at && <p className="note turn">Says they sent {money(b.monthly_cents)} by {b.first_method === "zelle" ? "Zelle" : "Cash App"}, note <strong>{b.pay_code}</strong>. Check that it arrived, then mark as paid.</p>}
        {b.status !== "cancelled" && <p className="soft">{b.paypal_id ? "Pays monthly with PayPal." : "Monthly PayPal payments aren't on."}{b.paid_until && ` Paid until ${formatWhen(new Date(b.paid_until), config.timezone)}.`}</p>}
        {b.status !== "cancelled" && <div className="row">
          {!b.paypal_id && b.status !== "active" && <ActionForm action={teamBillingAction} fields={{ ...f, do: "paid" }} label="Mark as paid" kind="sm" />}
          {!b.paypal_id && b.status === "active" && <ActionForm action={teamBillingAction} fields={{ ...f, do: "overdue" }} label="Mark as overdue" kind="quiet sm" />}
          {b.manual_lock ? <ActionForm action={teamBillingAction} fields={{ ...f, do: "release" }} label="Release the lock" kind="quiet sm" /> : <ActionForm action={teamBillingAction} fields={{ ...f, do: "lock" }} label="Lock tools now" kind="quiet sm" confirm="Lock this client out of the tools you manage?" />}
          <ActionForm action={teamBillingAction} fields={{ ...f, do: "end" }} label="End service" kind="danger sm" confirm="End service, stop billing and lock their managed tools? This can't be undone here." /></div>}
      </section>}
      {tools.length > 0 && <section className="stack"><h2>Tools</h2><div className="grid">{tools.map((t) => (
        <div className={`card${t.todo ? " turn" : ""}`} key={t.id}>
          <div className="row between"><h3>{KIND_NAME[t.kind]}</h3><span className={`tag ${t.status === "active" ? "good" : ["locked", "error"].includes(t.status) ? "bad" : ""}`}>{{ pending: "Not ready", awaiting_payment: "Waiting for payment", awaiting_client: "Waiting for client", working: "Being created", active: "Open", locked: "Locked", error: "Failed" }[t.status]}</span></div>
          <p className="small soft">{t.owner === "agency" ? "We own it" : "Client owns it, so it can't be locked from here"}</p>
          {t.url && <a href={t.url} style={{ overflowWrap: "anywhere" }}>{t.url.replace("tel:", "")}</a>}
          {t.detail && <p className="note turn small">{t.detail}</p>}
          {t.todo && <ActionForm action={completeTodoAction} fields={{ tool_id: t.id }} label="Mark as done" kind="sm">
            {(t.todo === "create" || (t.todo === "finish" && !t.url)) && <div className="field"><label className="q" htmlFor={`v${t.id}`}>{t.kind === "phone" ? "Phone number" : "Link"}</label><input id={`v${t.id}`} name="value" required /></div>}</ActionForm>}
          {(t.status === "error" || t.todo === "create") && <ActionForm action={retryToolAction} fields={{ tool_id: t.id }} label="Try automatic setup" kind="quiet sm" />}
        </div>))}</div></section>}
      <div className="two">
        <section className="stack"><h2>Intake answers</h2><dl className="facts">{QUESTIONS.map((q) => <div key={q.id} style={{ display: "contents" }}><dt style={{ maxWidth: "13rem" }}>{q.label}</dt><dd>{answerText(q, r.answers) || "No answer"}</dd></div>)}</dl></section>
        <section className="stack"><h2>History</h2><ul className="list">{events.map((e) => <li key={e.id} style={{ borderBottom: "1px solid var(--line)", padding: "0.5rem 0" }}>{e.message}<br /><span className="small soft">{formatWhen(new Date(e.created_at), config.timezone)}</span></li>)}</ul></section>
      </div>
    </>
  );
}
