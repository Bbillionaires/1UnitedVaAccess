import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { ProfileForm } from "@/components/ProfileForm";
import { requireUser } from "@/lib/auth";
import { db, one } from "@/lib/db";
import { formatWhen } from "@/lib/slots";
import { KIND_NAME, type Kind } from "@/lib/tools/types";
import { profileAction, respondAction } from "../actions";

export const metadata: Metadata = { title: "Your VA dashboard" };

export default async function VaHome() {
  const user = await requireUser("/va");
  const va = await one(db, `select * from vas where user_id = $1`, [user.id]);
  if (!va) return <main className="wrap narrow stack-lg"><h1>No VA profile yet</h1><div><Link className="btn" href="/apply">Apply to work as a VA</Link></div></main>;
  const calls = await db.query(
    `select r.id, r.business_name, r.answers, r.hours_per_week, m.starts_at, m.meet_url, c.status from candidates c join requests r on r.id = c.request_id join meetings m on m.request_id = r.id
     where c.va_id = $1 and c.status in ('invited','accepted') and r.stage = 'booked' and m.ends_at > now() order by m.starts_at`, [va.id]);
  const clients = await db.query(`select r.id, r.business_name, r.hours_per_week, r.answers from requests r where r.chosen_va_id = $1 and r.stage = 'hired' order by r.hired_at desc`, [va.id]);
  const tools = await db.query(`select t.* from tools t join requests r on r.id = t.request_id where r.chosen_va_id = $1 and r.stage = 'hired' and t.status = 'active' and t.url is not null order by t.id`, [va.id]);
  return (
    <main className="wrap stack-lg">
      <div className="stack"><h1>Hi {va.name}</h1>
        {va.status !== "active" && <p className="note turn">{{ pending: "Your profile is being reviewed. We'll email you when it's live.", paused: "Your profile is paused, so you won't be matched with new clients.", rejected: "Your application wasn't accepted this time." }[va.status as string]}</p>}</div>
      <section className="stack"><h2>Upcoming calls</h2>
        {!calls.length && <p className="soft">No calls yet. We'll email you when you're matched.</p>}
        <div className="two">{calls.map((c) => (
          <div className={`card${c.status === "invited" ? " turn" : ""}`} key={c.id}>
            <h3>{c.business_name}</h3><p><strong>{formatWhen(new Date(c.starts_at), va.timezone)}</strong></p>
            <dl className="facts"><dt>Business</dt><dd>{c.answers.business_about}</dd><dt>First tasks</dt><dd>{c.answers.first_tasks}</dd><dt>Hours</dt><dd>{c.hours_per_week} a week</dd></dl>
            {c.status === "accepted" && <p className="tag good" style={{ justifySelf: "start" }}>Confirmed</p>}
            {c.status === "accepted" && c.meet_url && <div><a className="btn" href={c.meet_url}>Join the call</a></div>}
            <div className="row">
              {c.status === "invited" && <ActionForm action={respondAction} fields={{ request_id: c.id, accept: "yes" }} label="Confirm" kind="sm" />}
              <ActionForm action={respondAction} fields={{ request_id: c.id, accept: "no" }} label="I can't make it" kind="quiet sm" confirm="Give up your place on this call? We'll offer it to someone else." />
            </div>
          </div>))}</div>
      </section>
      {clients.length > 0 && <section className="stack"><h2>Your clients</h2><div className="two">{clients.map((c) => (
        <div className="card" key={c.id}><h3>{c.business_name}</h3><p className="soft">{c.hours_per_week} hours a week</p><p style={{ whiteSpace: "pre-line" }}>{c.answers.first_tasks}</p>
          <div className="row">{tools.filter((t) => t.request_id === c.id).map((t) => <a key={t.id} href={t.url} target="_blank" rel="noopener">{KIND_NAME[t.kind as Kind]}</a>)}</div></div>))}</div></section>}
      <section className="narrow"><details><summary>Edit your profile</summary><ProfileForm action={profileAction} values={va} /></details></section>
    </main>
  );
}
