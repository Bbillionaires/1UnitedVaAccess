import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";

export const metadata: Metadata = { title: "Your account" };

export default async function Portal() {
  const user = await requireUser("/portal");
  const rows = await db.query(
    `select r.id, r.business_name, r.stage, r.created_at, v.name va_name from requests r left join vas v on v.id = r.chosen_va_id where r.client_user_id = $1 order by r.id desc`, [user.id]);
  const live = rows.filter((r) => r.stage !== "cancelled");
  if (rows.length === 1) redirect(`/portal/${rows[0].id}`);
  return (
    <main className="wrap narrow stack-lg">
      <h1>Your account</h1>
      {rows.map((r) => (
        <div className="card" key={r.id}><h2><Link href={`/portal/${r.id}`}>{r.va_name ?? `Intro call for ${r.business_name}`}</Link></h2><p className="soft">{{ booked: "Call booked", hired: "Working together", cancelled: "Ended" }[r.stage as string]}</p></div>
      ))}
      <div className="row">{!live.length && <p>Nothing is running right now.</p>}<Link className="btn" href="/book">{live.length ? "Book another call" : "Book a call"}</Link></div>
    </main>
  );
}
