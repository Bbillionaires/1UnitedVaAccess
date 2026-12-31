import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { phonesFor } from "@/lib/phones";

export const metadata: Metadata = { title: "Phone" };

export default async function Phones() {
  const phones = await phonesFor((await requireUser("/phone")).id);
  if (phones.length === 1) redirect(`/phone/${phones[0].id}`);
  return (
    <main className="wrap narrow stack-lg"><h1>Phone</h1>
      {phones.length ? <ul className="list stack">{phones.map((p) => <li key={p.id}><Link className="btn quiet" href={`/phone/${p.id}`}>{p.business_name}</Link></li>)}</ul> : <p>You don't have a phone line with us yet.</p>}
    </main>
  );
}
