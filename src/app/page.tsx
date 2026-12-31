import Link from "next/link";
import { Track, VaCard } from "@/components/ui";
import { db } from "@/lib/db";

export default async function Home() {
  const vas = await db.query(`select * from vas where status = 'active' order by random() limit 3`);
  return (
    <>
      <section className="hero">
        <div className="wrap">
          <div className="stack" style={{ gap: "1.5rem" }}>
            <h1>Meet two assistants. Choose the one who fits.</h1>
            <p className="lead">Tell us what you want off your plate. We'll put two matched virtual assistants on one call with you, and have your tools ready for whoever you choose.</p>
            <div className="row"><Link className="btn" href="/book">Book a call</Link><Link className="btn quiet" href="/vas">Meet the VAs</Link></div>
          </div>
          <Track />
        </div>
      </section>
      {vas.length > 0 && (
        <section className="band"><div className="wrap stack-lg">
          <div className="row between"><h2>Some of the people you could work with</h2><Link href="/vas">See everyone</Link></div>
          <div className="grid">{vas.map((v) => <VaCard key={v.id} va={v} />)}</div>
        </div></section>
      )}
      <section className="band"><div className="wrap stack-lg">
        <h2>You decide who sets up your tools</h2>
        <div className="two">
          <div className="panel"><h3>We set them up</h3><p>We create your Trello board and phone line and add you and your VA. They're ready on day one, and we look after the accounts. If a payment is missed, they pause until it's sorted.</p></div>
          <div className="panel"><h3>You bring your own</h3><p>Connect the board or phone system you already use. The accounts stay yours and you invite your VA yourself.</p></div>
        </div>
        <div><Link className="btn" href="/book">Book a call</Link></div>
      </div></section>
    </>
  );
}
