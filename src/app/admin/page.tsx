import type { Metadata } from "next";
import Link from "next/link";
import { money } from "@/components/ui";
import { requireAdmin } from "@/lib/auth";
import { config } from "@/lib/config";
import { db } from "@/lib/db";
import { formatWhen } from "@/lib/slots";
import { shouldLock } from "@/lib/tools";
import { KIND_NAME, type Kind } from "@/lib/tools/types";

export const metadata: Metadata = { title: "Clients" };

export default async function Admin() {
  await requireAdmin();
  const rows = await db.query(
    `select r.*, u.name client_name, m.starts_at, m.ends_at, m.sync, m.meet_url, v.name va_name, b.status billing_status, b.monthly_cents, b.grace_until, b.manual_lock, b.first_sent_at,
       (select count(*) from candidates c where c.request_id = r.id and c.status in ('invited','accepted')) picks
     from requests r join users u on u.id = r.client_user_id join meetings m on m.request_id = r.id left join vas v on v.id = r.chosen_va_id left join billing b on b.request_id = r.id
     order by r.id desc limit 200`);
  const tools = await db.query(`select t.*, r.business_name from tools t join requests r on r.id = t.request_id where t.todo is not null or t.status = 'error' order by t.updated_at`);
  const [{ n: applicants }] = await db.query(`select count(*) n from vas where status = 'pending'`);
  const now = new Date();
  const todo: { id: number | string; href: string; text: string }[] = tools.map((t) => ({
    id: `t${t.id}`, href: `/admin/requests/${t.request_id}`,
    text: `${t.business_name}: ${KIND_NAME[t.kind as Kind]} ${t.status === "error" && !t.todo ? "setup failed" : { create: "needs creating", finish: "needs one last step", lock: "needs locking", unlock: "needs unlocking" }[t.todo as string]}`,
  }));
  for (const r of rows) {
    const href = `/admin/requests/${r.id}`;
    if (r.first_sent_at && r.stage === "hired") todo.push({ id: `b${r.id}`, href, text: `${r.business_name}: check that their first payment arrived` });
    if (r.stage !== "booked") continue;
    if (new Date(r.ends_at) < now) todo.push({ id: `p${r.id}`, href, text: `${r.business_name}: call is over, no VA chosen yet` });
    else {
      if (r.picks < 2) todo.push({ id: `c${r.id}`, href, text: `${r.business_name}: needs ${2 - r.picks} more VA${r.picks ? "" : "s"} for the call` });
      if (!r.meet_url) todo.push({ id: `m${r.id}`, href, text: `${r.business_name}: call has no link yet` });
    }
  }
  if (applicants) todo.push({ id: "a", href: "/admin/vas", text: `${applicants} VA application${applicants === 1 ? "" : "s"} to review` });
  return (
    <>
      <section className="stack"><h1>Needs you</h1>
        {todo.length ? <ul className="list">{todo.map((t) => <li key={t.id} style={{ borderBottom: "1px solid var(--line)", padding: "0.6rem 0" }}><Link href={t.href}>{t.text}</Link></li>)}</ul> : <p className="soft">Nothing right now. Everything is running by itself.</p>}</section>
      <section className="stack"><h2>Clients</h2>
        {rows.length ? <div className="scroll"><table><thead><tr><th>Business</th><th>Where they are</th><th>VA</th><th>Billing</th></tr></thead><tbody>
          {rows.map((r) => <tr key={r.id}>
            <td><Link href={`/admin/requests/${r.id}`}>{r.business_name}</Link><br /><span className="soft small">{r.client_name}</span></td>
            <td>{r.stage === "cancelled" ? "Ended" : r.stage === "hired" ? "Working together" : new Date(r.ends_at) < now ? "Choosing" : `Call ${formatWhen(new Date(r.starts_at), config.timezone)}`}</td>
            <td>{r.va_name ?? (r.stage === "booked" ? `${r.picks} matched` : "None")}</td>
            <td className="num">{r.billing_status ? <>{money(r.monthly_cents)} a month<br /><span className={`tag ${shouldLock(r.billing_status ? { ...r, status: r.billing_status } : undefined) ? "bad" : r.billing_status === "active" ? "good" : ""}`}>{{ unpaid: "Not paid yet", active: "Paid up", past_due: "Overdue", cancelled: "Ended" }[r.billing_status as string]}</span></> : "Not started"}</td>
          </tr>)}</tbody></table></div> : <p className="soft">No bookings yet. Share your <Link href="/book">booking page</Link> to get the first one.</p>}
      </section>
    </>
  );
}
