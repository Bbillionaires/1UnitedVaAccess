import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Face, money } from "@/components/ui";
import { db, one } from "@/lib/db";

type Props = { params: Promise<{ slug: string }> };
const find = async (p: Props["params"]) => one(db, `select * from vas where slug = $1 and status = 'active'`, [(await p).slug]);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const va = await find(params);
  return va ? { title: va.name, description: va.headline } : {};
}

export default async function Profile({ params }: Props) {
  const va = (await find(params)) ?? notFound();
  return (
    <main className="wrap narrow stack-lg">
      <div className="row"><Face va={va} big /><div className="stack" style={{ gap: "0.3rem" }}><h1>{va.name}</h1><p className="soft">{va.headline}</p></div></div>
      <p style={{ whiteSpace: "pre-line" }}>{va.bio}</p>
      <dl className="facts">
        <dt>Does</dt><dd>{va.skills.join(", ")}</dd>
        <dt>Works in</dt><dd>{va.tools.join(", ")}</dd>
        <dt>Speaks</dt><dd>{va.languages.join(", ")}</dd>
        <dt>Time zone</dt><dd>{va.timezone.replace(/_/g, " ")}</dd>
        <dt>Experience</dt><dd>{va.years_experience} {va.years_experience === 1 ? "year" : "years"}</dd>
        {va.hourly_rate_cents && <><dt>Rate</dt><dd>{money(va.hourly_rate_cents)} an hour</dd></>}
        {va.video_url && <><dt>Video</dt><dd><a href={va.video_url} rel="noopener nofollow">Watch the intro</a></dd></>}
      </dl>
      <div><Link className="btn" href="/book">Book a call</Link></div>
    </main>
  );
}
