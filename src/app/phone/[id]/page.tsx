import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db, one } from "@/lib/db";
import { onPlatform, phoneLink } from "@/lib/tools/phone-platform";

export const metadata: Metadata = { title: "Phone" };

export default async function PhonePage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) notFound();
  const user = await requireUser(`/phone/${id}`);
  // Only the client and the VA they chose, and only while they're working together.
  const r = (await one(db,
    `select r.business_name, r.client_user_id = $2 is_client, u.name client_name, v.name va_name, t.external_id
     from requests r join users u on u.id = r.client_user_id join vas v on v.id = r.chosen_va_id
     join tools t on t.request_id = r.id and t.kind = 'phone' and t.owner = 'agency'
     where r.id = $1 and r.stage = 'hired' and $2 in (r.client_user_id, v.user_id)`, [id, user.id])) ?? notFound();
  if (!onPlatform(r.external_id)) notFound();
  let url: string | undefined;
  try {
    url = await phoneLink(r.external_id, r.is_client ? { email: user.email, name: r.client_name, role: "owner" } : { email: user.email, name: r.va_name, role: "agent" });
  } catch (e) {
    console.error((e as Error).message);
  }
  return (
    <main className="wrap stack">
      <h1>{r.is_client ? "Your phone" : `${r.business_name}'s phone`}</h1>
      {url ? <iframe className="phone" src={url} title="Phone" allow="microphone; autoplay" /> : <><p>The phone can't open right now. Try again in a few minutes.</p><div><Link className="btn quiet" href={`/phone/${id}`}>Try again</Link></div></>}
    </main>
  );
}
