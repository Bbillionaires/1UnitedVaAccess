import Link from "next/link";
import type { Row } from "@/lib/db";

export const money = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100);

export function Face({ va, big }: { va: Row; big?: boolean }) {
  const cls = `face${big ? " big" : ""}`;
  // eslint-disable-next-line @next/next/no-img-element
  if (va.photo_url) return <img className={cls} src={va.photo_url} alt="" referrerPolicy="no-referrer" />;
  return <span className={cls} aria-hidden="true">{va.name.split(/\s+/).map((w: string) => w[0]).slice(0, 2).join("").toUpperCase()}</span>;
}

export function VaCard({ va, reasons, children }: { va: Row; reasons?: string[]; children?: React.ReactNode }) {
  return (
    <article className="card">
      <div className="row" style={{ flexWrap: "nowrap" }}><Face va={va} /><div><h3><Link href={`/vas/${va.slug}`}>{va.name}</Link></h3><p className="soft">{va.headline}</p></div></div>
      <p>{va.bio}</p>
      {reasons?.length ? <ul className="plain small">{reasons.map((r) => <li key={r}>{r}</li>)}</ul> : <p className="small soft">{va.skills.join(", ")}</p>}
      {children}
    </article>
  );
}

const STOPS = [
  ["Tell us what you need", "Answer a few questions and pick a time."],
  ["Read their bios", "We match VAs to your answers and send you their bios."],
  ["Meet them on one call", "Talk to them on Google Meet."],
  ["Choose your VA", "Your shared Slack channel opens right away."],
  ["Start with tools ready", "Task board and phone line, set up by us or connected by you."],
];
/** `at` is the stop in progress. Without it, the track just explains the process. */
export function Track({ at, across }: { at?: number; across?: boolean }) {
  return (
    <ol className={`track${across ? " across" : ""}`}>
      {STOPS.map(([title, text], i) => (
        <li key={title} className={at === undefined ? "" : i < at ? "done" : i === at ? "now" : ""} aria-current={i === at ? "step" : undefined}>
          <strong>{title}</strong>{!across && <span className="soft">{text}</span>}
        </li>
      ))}
    </ol>
  );
}
