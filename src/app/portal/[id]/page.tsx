import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { after } from "next/server";
import { ActionForm } from "@/components/ActionForm";
import { SlotPicker } from "@/components/SlotPicker";
import { money, Track, VaCard } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { config } from "@/lib/config";
import { db, one, type Row } from "@/lib/db";
import { availableSlots, monthlyCents, settle } from "@/lib/flow";
import { firstMethods, syncPaypal } from "@/lib/paypal";
import { formatWhen } from "@/lib/slots";
import { shouldLock, type Tool } from "@/lib/tools";
import { onPlatform } from "@/lib/tools/phone-platform";
import { KIND_NAME } from "@/lib/tools/types";
import { cancelAction, chooseAction, connectToolAction, payAction, rescheduleAction, sentAction, toolOwnerAction } from "../../actions";

export const metadata: Metadata = { title: "Your account" };

export default async function PortalRequest({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ paid?: string }> }) {
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) notFound();
  const user = await requireUser(`/portal/${id}`);
  const r = (await one(db,
    `select r.*, m.starts_at, m.ends_at, m.meet_url, v.name va_name, v.slug va_slug, v.photo_url from requests r join meetings m on m.request_id = r.id left join vas v on v.id = r.chosen_va_id
     where r.id = $1 and r.client_user_id = $2`, [id, user.id])) ?? notFound();
  if (r.stage === "booked") return <Booked r={r} />;
  if (r.stage === "hired") return <Hired r={r} paid={(await searchParams).paid === "1"} />;
  return <main className="wrap narrow stack-lg"><h1>This has ended</h1><p>If you had tools with us and need a copy of your work, reply to any of our emails.</p><div><Link className="btn" href="/book">Book a new call</Link></div></main>;
}

async function Booked({ r }: { r: Row }) {
  const vas = await db.query(`select v.*, c.reasons from candidates c join vas v on v.id = c.va_id where c.request_id = $1 and c.status in ('invited','accepted') order by c.score desc, v.id`, [r.id]);
  const slots = (await availableSlots()).map((s) => s.toISOString());
  const started = new Date(r.starts_at) <= new Date();
  const picker = <SlotPicker slots={slots} fallbackTz={config.timezone} />;
  return (
    <main className="wrap stack-lg">
      <div className="stack"><h1>{started ? "Who would you like to work with?" : "Your call is booked"}</h1>
        {!started && <p className="soft">{vas.length ? "Read both bios before the call. You'll choose here afterwards." : "We're choosing your VAs now. We'll email you their bios before the call."}</p>}</div>
      <Track at={started ? 3 : vas.length ? 2 : 1} across />
      {(!started || new Date(r.ends_at) > new Date()) && (
        <section className="card">
          <h2>{formatWhen(new Date(r.starts_at), r.client_timezone)}</h2>
          {r.meet_url ? <div><a className="btn" href={r.meet_url}>Join the call</a></div> : <p className="soft">Your call link will appear here and in a reminder before the call.</p>}
        </section>
      )}
      <section className="two">
        {vas.map((v) => (
          <VaCard key={v.id} va={v} reasons={v.reasons}>
            <p><strong>{money(monthlyCents(v.hourly_rate_cents, r.hours_per_week))} a month</strong> <span className="soft">for {r.hours_per_week} hours a week at {money(v.hourly_rate_cents)} an hour</span></p>
            {started && (
              <ActionForm action={chooseAction} fields={{ request_id: r.id, va_id: v.id }} label={`Choose ${v.name}`} busy="Setting things up…">
                <label className="check"><input type="checkbox" name="terms" value="yes" required /><span>I accept the <Link href="/terms" target="_blank">service rules</Link>, including that tools you manage pause if I don't pay on time.</span></label>
              </ActionForm>
            )}
          </VaCard>
        ))}
      </section>
      <section className="stack">
        {started ? (
          <details><summary>Neither is right. I'd like to meet two others.</summary>
            <ActionForm action={rescheduleAction} fields={{ request_id: r.id, new_vas: 1 }} label="Book a call with two others">{picker}</ActionForm></details>
        ) : (
          <>
            <details><summary>Change the time</summary><ActionForm action={rescheduleAction} fields={{ request_id: r.id }} label="Move the call">{picker}</ActionForm></details>
            <ActionForm action={cancelAction} fields={{ request_id: r.id }} label="Cancel the call" kind="danger sm" confirm="Cancel this call?" />
          </>
        )}
      </section>
    </main>
  );
}

async function Hired({ r, paid }: { r: Row; paid: boolean }) {
  const load = async () => (await one(db, `select * from billing where request_id = $1`, [r.id]))!;
  let billing = await load();
  if (billing.paypal_pending_id || (paid && billing.status !== "active")) {
    const before = billing.status;
    try { await syncPaypal(r.id); } catch (e) { console.error((e as Error).message); }
    billing = await load();
    if (billing.status !== before) after(() => settle(r.id).catch((e) => console.error(e)));
  }
  const tools = await db.query<Tool>(`select * from tools where request_id = $1`, [r.id]);
  const partners = await db.query(`select * from partners order by name`);
  const extras = partners.filter((p) => ["slack", "email"].includes(p.category));
  const locked = shouldLock(billing);
  const day = (d: string | null) => d && new Intl.DateTimeFormat("en-US", { timeZone: r.client_timezone, month: "long", day: "numeric" }).format(new Date(d));
  const due = day(billing.grace_until);
  const ready = tools.every((t) => t.status === "active");
  return (
    <main className="wrap stack-lg">
      <div className="stack"><h1>{ready ? `You're working with ${r.va_name}` : `Getting you set up with ${r.va_name}`}</h1></div>
      <Track at={ready && billing.status === "active" ? 5 : 4} across />
      <section className={`card${billing.status === "active" ? "" : " turn"}`}>
        <div className="row between"><h2>{money(billing.monthly_cents)} a month</h2>
          {billing.status === "active" ? <span className="tag good">Paid up</span> : <span className="tag turn">{billing.status === "past_due" ? "Payment overdue" : "Payment needed"}</span>}</div>
        {locked ? <p>The tools we manage are paused. {billing.status === "active" ? "Reply to any of our emails to sort it out." : "They come back as you left them once you're paid up."}</p>
          : billing.status === "unpaid" ? <p>{billing.first_sent_at ? "Thanks! We'll email you if we can't find your payment. Your tools get set up once we see it." : billing.paypal_id ? "Thanks! PayPal is confirming your first payment. Reload in a minute to check." : `Start your plan by ${due} to keep your tools open. We'll set up anything that's waiting as soon as you do.`}</p>
          : billing.status === "past_due" ? <p>Update your payment by {due} to keep your tools open.</p> : null}
        <Pay r={r} b={billing} until={day(billing.paid_until)} />
      </section>
      <section className="stack"><h2>Your tools</h2>
        <div className="grid">{(["slack", "trello", "phone"] as const).map((k) => <ToolCard key={k} kind={k} tool={tools.find((t) => t.kind === k)} r={r} partners={partners.filter((p) => p.category === k)} />)}</div>
      </section>
      {extras.length > 0 && (
        <section className="stack"><h2>Setting up your own accounts?</h2>
          <p>If you'd like your own business email or Slack workspace, start here: {extras.map((p, i) => <span key={p.slug}>{i > 0 && ", "}<a href={`/go/${p.slug}?r=${r.id}`} target="_blank" rel="noopener sponsored">{p.name}</a>{p.is_affiliate && " (referral link)"}</span>)}.
            {extras.some((p) => p.is_affiliate) && " We may earn a commission from referral links."} You don't need either to work with {r.va_name}.</p></section>
      )}
    </main>
  );
}

/** PayPal every month. Zelle or Cash App can cover the first one. */
function Pay({ r, b, until }: { r: Row; b: Row; until: string | null }) {
  const f = { request_id: r.id }, first = !b.first_paid_at || !config.paypal ? firstMethods() : [];
  if (b.status === "active") {
    if (b.paypal_id) return <p className="soft">PayPal pays this every month{until && `, next on ${until}`}. To change how you pay, open PayPal.</p>;
    if (!config.paypal) return null;
    return <><p>{until ? `You're paid until ${until}. Turn on PayPal so the next month is paid by itself. It won't charge you before then.` : "Turn on PayPal to pay every month by itself."}</p><ActionForm action={payAction} fields={f} label="Set up monthly PayPal" busy="Opening PayPal…" /></>;
  }
  if (b.first_sent_at || (b.status === "unpaid" && b.paypal_id)) return null;
  if (!config.paypal && !first.length) return <p className="soft">We'll email you an invoice.</p>;
  return (
    <>
      {config.paypal && <ActionForm action={payAction} fields={f} label={b.status === "past_due" ? "Pay with PayPal" : "Start your plan with PayPal"} busy="Opening PayPal…" />}
      {first.length > 0 && <details open={!config.paypal}><summary>{config.paypal ? "Pay the first month with Zelle or Cash App" : "How to pay"}</summary>
        <div className="stack"><p>Send exactly {money(b.monthly_cents)} and put <strong>{b.pay_code}</strong> in the note, so we know it's yours.{config.paypal && " After the first month, you'll pay with PayPal."}</p>
          <ActionForm action={sentAction} fields={f} label="I've sent it" kind="quiet">
            <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0 }}><legend className="q">Sent with</legend>{first.map((m, i) => <label className="check" key={m.id}><input type="radio" name="method" value={m.id} defaultChecked={i === 0} required /><span>{m.name} to <strong>{m.to}</strong></span></label>)}</fieldset></ActionForm></div></details>}
    </>
  );
}

function ToolCard({ kind, tool, r, partners }: { kind: "slack" | "trello" | "phone"; tool?: Tool; r: Row; partners: Row[] }) {
  const own = kind === "phone" ? "Use my own number" : "Use my own board";
  const fields = { request_id: r.id, kind };
  const links = partners.length > 0 && (
    <p className="small">Need an account? {partners.map((p, i) => <span key={p.slug}>{i > 0 && " or "}<a href={`/go/${p.slug}?r=${r.id}`} target="_blank" rel="noopener sponsored">{p.name}</a>{p.is_affiliate && " (referral link)"}</span>)}.
      {partners.some((p) => p.is_affiliate) && " We may earn a commission from referral links."}</p>
  );
  const tag = !tool ? null
    : tool.status === "active" ? <span className="tag good">Ready</span>
    : tool.status === "locked" ? <span className="tag bad">Paused</span>
    : tool.status === "awaiting_client" ? <span className="tag turn">Your turn</span>
    : tool.status === "awaiting_payment" ? <span className="tag">After payment</span>
    : <span className="tag">Being set up</span>;
  return (
    <div className={`card${tool?.status === "awaiting_client" ? " turn" : ""}`}>
      <div className="row between"><h3>{KIND_NAME[kind]}</h3>{tag}</div>
      {!tool && <><p className="soft">You said you don't need one. You can add it any time.</p>
        <div className="row"><ActionForm action={toolOwnerAction} fields={{ ...fields, owner: "agency" }} label="Set it up for me" kind="sm" /><ActionForm action={toolOwnerAction} fields={{ ...fields, owner: "client" }} label={own} kind="quiet sm" /></div></>}
      {tool?.status === "active" && (
        <>
          {tool.todo === "finish" && kind === "slack" ? <p>Your channel is open. Look for a Slack invitation in your email, sent by our team.</p>
            : kind === "phone" ? <p>{tool.url?.startsWith("tel:") ? tool.url.slice(4) : "Choose your number, add money for calls, and make calls right here. Calls are pay as you go, separate from your VA plan."}</p> : null}
          {onPlatform(tool.external_id) ? <div><Link className="btn sm" href={`/phone/${r.id}`}>Open your phone</Link></div> : tool.url && !(tool.todo === "finish") && <div><a className="btn quiet sm" href={tool.url} target="_blank" rel="noopener">{kind === "phone" ? "Call" : `Open ${kind === "slack" ? "Slack" : tool.owner === "agency" ? "Trello" : "your board"}`}</a></div>}
          <p className="small soft">{tool.owner === "agency" ? "Managed by us." : "This account is yours."}</p>
        </>
      )}
      {tool?.status === "locked" && <p>Nothing has been deleted. It reopens when your account is up to date.</p>}
      {tool?.status === "awaiting_payment" && <><p>We'll create this as soon as your plan starts.</p><ActionForm action={toolOwnerAction} fields={{ ...fields, owner: "client" }} label={own} kind="quiet sm" /></>}
      {tool && ["pending", "working", "error"].includes(tool.status) && <p>Our team is on it. We'll have it ready soon.</p>}
      {tool?.status === "awaiting_client" && (
        <>
          <ActionForm action={connectToolAction} fields={fields} label="Connect" kind="sm">
            <div className="field"><label className="q" htmlFor={`v-${kind}`}>{kind === "phone" ? "The number your VA will use" : "Link to your board"}</label>
              <input id={`v-${kind}`} name="value" type={kind === "phone" ? "tel" : "url"} required /></div>
          </ActionForm>
          <p className="small">Then invite {r.va_name} from inside your account.</p>
          {links}
          <ActionForm action={toolOwnerAction} fields={{ ...fields, owner: "agency" }} label="Set it up for me instead" kind="quiet sm" />
        </>
      )}
    </div>
  );
}
