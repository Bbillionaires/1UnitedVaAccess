import type { Metadata } from "next";
import { requireAdmin } from "@/lib/auth";
import { config } from "@/lib/config";
import { db } from "@/lib/db";

export const metadata: Metadata = { title: "Connections" };

export default async function Setup() {
  await requireAdmin();
  const services: [string, boolean, string, string][] = [
    ["Email (Resend)", !!(config.resendKey && config.emailFrom), "Sends sign-in links, bios, reminders and payment notices.", "No email goes out, so clients can't sign in. Connect this first."],
    ["Google Calendar and Meet", !!config.google, "Checks your calendar, sends invites and creates the call link.", "You add a Meet link to each call by hand."],
    ["Slack", !!config.slack, "Opens a channel when a client chooses a VA, and locks it if they don't pay.", "You create, lock and unlock channels by hand. Each one shows up under Needs you."],
    ["Trello", !!config.trello, "Creates boards in your workspace and closes them if a client doesn't pay.", "You create, lock and unlock boards by hand."],
    ["One United Calls", !!config.phonePlatform, "Gives each client a phone inside this site, and pauses it if they don't pay. Used instead of RingCentral.", "New phone lines use RingCentral, or you set them up by hand."],
    ["RingCentral", !!config.ringcentral, "Creates and disables phone users in your account. You assign the number.", "You set up and disable phone lines by hand."],
    ["PayPal", !!config.paypal, "Charges clients monthly and reports failed payments.", "You collect payments yourself and mark clients paid or overdue."],
    ["Zelle or Cash App", !!(config.zelle || config.cashapp), "Shown to clients for their first month. You confirm it arrived.", "Clients can't pay their first month this way."],
    ["Scheduled run", !!config.cronSecret, "Accepts the timer that locks overdue accounts and sends reminders. Make sure something calls /api/cron.", "Overdue accounts won't lock and reminders won't send."],
  ];
  const [q] = await db.query(`select count(*) filter (where status = 'queued' and send_after <= now()) waiting, count(*) filter (where status = 'failed') failed from emails`);
  const failed = await db.query(`select recipient, subject, error from emails where status = 'failed' order by id desc limit 20`);
  return (
    <>
      <div className="stack"><h1>Connections</h1><p className="soft">Add keys in your hosting settings. The README lists each one. Anything not connected becomes a manual step, so you can start before they're all in.</p></div>
      <div className="scroll"><table><thead><tr><th>Service</th><th>Status</th><th>What happens now</th></tr></thead><tbody>{services.map(([name, on, yes, no]) => <tr key={name}><td>{name}</td><td><span className={`tag ${on ? "good" : "turn"}`}>{on ? "Keys added" : "Not connected"}</span></td><td>{on ? yes : no}</td></tr>)}</tbody></table></div>
      <section className="stack"><h2>Email</h2><p>{q.waiting} waiting to send, {q.failed} failed.</p>
        {failed.length > 0 && <ul className="plain">{failed.map((e, i) => <li key={i}>{e.recipient}: {e.subject}. <span className="soft">{e.error}</span></li>)}</ul>}</section>
    </>
  );
}
