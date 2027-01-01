import type { Metadata } from "next";
import Link from "next/link";
import { VaCard } from "@/components/ui";
import { db } from "@/lib/db";
import { SKILLS } from "@/lib/intake";

export const metadata: Metadata = { title: "Meet the VAs" };

export default async function Vas({ searchParams }: { searchParams: Promise<{ skill?: string }> }) {
  const { skill } = await searchParams;
  const picked = SKILLS.includes(skill ?? "") ? skill! : null;
  const vas = await db.query(`select * from vas where status = 'active' and ($1::text is null or $1 = any(skills)) order by name`, [picked]);
  return (
    <main className="wrap stack-lg">
      <div className="stack"><h1>Meet the VAs</h1><p className="soft">Browse who's here. When you book a call, we'll match you with the ones who fit what you need.</p></div>
      <form className="inline-form">
        <div className="field" style={{ maxWidth: "20rem" }}><label className="q" htmlFor="skill">Show VAs who do</label>
          <select id="skill" name="skill" defaultValue={picked ?? ""}><option value="">Anything</option>{SKILLS.map((s) => <option key={s}>{s}</option>)}</select></div>
        <button className="btn quiet">Show</button>
      </form>
      {vas.length ? <div className="grid">{vas.map((v) => <VaCard key={v.id} va={v} />)}</div>
        : <p className="note">No one is listed {picked ? `for ${picked.toLowerCase()} ` : ""}yet. <Link href="/book">Book a call</Link> and we'll find someone for you.</p>}
    </main>
  );
}
