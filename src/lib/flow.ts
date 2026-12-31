import { randomBytes } from "node:crypto";
import { loginUrl } from "./auth";
import { config } from "./config";
import { db, one, type Db, type Row } from "./db";
import { cancelScheduled, esc, flushEmails, queueEmail } from "./email";
import { busyTimes, deleteEvent, upsertEvent } from "./google";
import type { Answers } from "./intake";
import { fillCandidates } from "./matching";
import { formatWhen, openSlots, type Busy } from "./slots";
import { checkBilling, stopPaypal } from "./paypal";
import { log, reconcile, type Tool } from "./tools";
import type { Kind } from "./tools/types";

/** A problem the person can act on. The message is shown to them as is. */
export class FlowError extends Error {}

const portal = (id: number) => `${config.appUrl}/portal/${id}`;

// ---------- Scheduling ----------

export async function availableSlots(now = new Date()): Promise<Date[]> {
  const to = new Date(now.getTime() + (config.horizonDays + 1) * 86400_000);
  const busy: Busy[] = (await db.query(`select starts_at, ends_at from meetings where status = 'scheduled' and ends_at > $1`, [now]))
    .map((m) => ({ start: new Date(m.starts_at), end: new Date(m.ends_at) }));
  if (config.google) {
    try {
      busy.push(...(await busyTimes(now, to)));
    } catch (e) {
      // Better to risk a clash the team can move than to stop taking bookings.
      console.error("Calendar check failed, offering slots without it:", (e as Error).message);
    }
  }
  return openSlots(now, busy);
}

async function checkSlot(iso: string): Promise<Date> {
  const at = new Date(iso);
  if (!(await availableSlots()).some((s) => s.getTime() === at.getTime())) throw new FlowError("That time was just taken. Pick another one.");
  return at;
}
const slotTaken = (e: any): never => {
  if (e?.code === "23505" && /meetings_one_per_slot/.test(`${e.constraint} ${e.message}`)) throw new FlowError("That time was just taken. Pick another one.");
  throw e;
};
const endOf = (start: Date) => new Date(start.getTime() + config.callMinutes * 60_000);

async function getClient(d: Db, id: number): Promise<Row> {
  const r = await one(d,
    `select r.*, u.name client_name, u.email client_email, m.starts_at, m.ends_at, m.meet_url, m.revision, m.status meeting_status
     from requests r join users u on u.id = r.client_user_id join meetings m on m.request_id = r.id where r.id = $1`, [id]);
  if (!r) throw new FlowError("We can't find that request.");
  return r;
}

const lineup = (d: Db, id: number) =>
  d.query(`select v.*, c.status response, c.reasons, u.email va_email from candidates c join vas v on v.id = c.va_id join users u on u.id = v.user_id
           where c.request_id = $1 and c.status in ('invited','accepted') order by c.score desc, v.id`, [id]);

/** Emails for the current time and line-up. Keys include both, so calling it again never repeats one. */
async function announce(d: Db, id: number, first = false) {
  const r = await getClient(d, id);
  const vas = await lineup(d, id);
  const at = new Date(r.starts_at);
  const stamp = at.getTime();
  const rev = r.revision;
  const when = formatWhen(at, r.client_timezone);
  const bios = vas.map((v) =>
    `<div style="border:1px solid #cdd8e3;border-radius:8px;padding:16px;margin:12px 0"><strong>${esc(v.name)}</strong><br>${esc(v.headline)}<p>${esc(v.bio)}</p><a href="${config.appUrl}/vas/${v.slug}">Full profile</a></div>`).join("");
  await queueEmail(d, {
    key: `lineup:${id}:${rev}:${vas.map((v) => v.id).join("-")}`, requestId: id, to: r.client_email,
    subject: first ? `Your intro call is booked for ${when}` : `Your intro call on ${when}: updated details`,
    body: [`Hi ${r.client_name},`, `Your call is ${when}.`,
      vas.length ? `You'll meet ${vas.map((v) => v.name).join(" and ")}. Have a look at their bios before the call.` : "We're choosing your VAs now and will email their bios before the call."],
    html: bios,
    button: { label: "View your call", url: first ? await loginUrl(d, r.client_user_id, `/portal/${id}`, 72) : portal(id) },
  });
  for (const v of vas) {
    await queueEmail(d, {
      key: `va-invite:${id}:${v.id}:${rev}`, requestId: id, to: v.va_email,
      subject: `Intro call with ${r.business_name}`,
      body: [`Hi ${v.name},`, `You're up for a role with ${r.business_name}. The call is ${formatWhen(at, v.timezone)}.`, "Confirm, or tell us you can't make it, so we can keep the client's plans on track."],
      button: { label: "Review and confirm", url: `${config.appUrl}/va` },
    });
  }
  const plan = [
    { tag: "day", at: stamp - 86400_000, subject: `Tomorrow: your VA intro call`, body: [`Your call is ${when}.`], label: "Get the call link" },
    { tag: "hour", at: stamp - 3600_000, subject: `In one hour: your VA intro call`, body: [`Your call is ${when}.`], label: "Get the call link" },
    { tag: "pick", at: endOf(at).getTime(), subject: "Who would you like to work with?", body: ["Thanks for joining the call. Choose your VA and we'll open your Slack channel right away."], label: "Choose your VA" },
  ];
  for (const p of plan) {
    if (p.at < Date.now() + 2 * 3600_000 && p.tag !== "pick") continue;
    await queueEmail(d, { key: `${p.tag}:${id}:${rev}`, requestId: id, to: r.client_email, subject: p.subject, body: p.body, button: { label: p.label, url: portal(id) }, sendAfter: new Date(p.at) });
  }
  if (vas.length < 2) {
    await log(d, id, "system", `Only ${vas.length} VA matched. Add ${vas.length ? "one more" : "two"} by hand.`);
    for (const to of config.adminEmails) {
      await queueEmail(d, { key: `short:${id}:${rev}:${vas.length}:${to}`, requestId: id, to, subject: `${r.business_name} needs ${2 - vas.length} more VA${vas.length ? "" : "s"}`,
        body: [`Matching found ${vas.length} of 2 VAs for the call on ${formatWhen(at, config.timezone)}.`], button: { label: "Choose VAs", url: `${config.appUrl}/admin/requests/${id}` } });
    }
  }
}

/** Pushes the meeting to Google Calendar and collects the Meet link. */
export async function syncMeeting(id: number): Promise<void> {
  const r = await getClient(db, id);
  const m = (await one(db, `select * from meetings where request_id = $1`, [id]))!;
  const save = (sync: string, fields: { meet?: string | null; event?: string | null; error?: string } = {}) =>
    // Guard on the time, so a slow sync can't mark a call that has since moved as done.
    db.query(`update meetings set sync = $2, meet_url = coalesce($3, meet_url), calendar_event_id = coalesce($4, calendar_event_id), sync_error = $5
              where request_id = $1 and starts_at = $6 and status = $7`,
      [id, sync, fields.meet ?? null, fields.event ?? null, fields.error ?? null, m.starts_at, m.status]);
  if (!config.google) return void (await save("manual"));
  try {
    if (m.status === "cancelled") {
      if (m.calendar_event_id) await deleteEvent(m.calendar_event_id);
      return void (await save("synced"));
    }
    const vas = await lineup(db, id);
    const eventId = m.calendar_event_id ?? `uva${id}t${new Date(r.created_at).getTime()}`;
    const { meetUrl } = await upsertEvent({
      id: eventId, title: `Meet your VA: ${r.business_name}`,
      description: `${r.client_name} (${r.business_name}) meets ${vas.map((v) => v.name).join(" and ") || "their VA matches"}.`,
      start: new Date(m.starts_at), end: new Date(m.ends_at), attendees: [r.client_email, ...vas.map((v) => v.va_email)],
    });
    await save(meetUrl ? "synced" : "pending", { meet: meetUrl, event: eventId });
  } catch (e) {
    await save("error", { error: (e as Error).message });
  }
}

/** Follow-up work after any change. Safe to repeat. The schedule runs it too, so nothing is lost if this is cut short. */
export async function settle(id: number): Promise<void> {
  const m = await one(db, `select sync from meetings where request_id = $1`, [id]);
  if (m && (m.sync === "pending" || m.sync === "error")) await syncMeeting(id);
  await reconcile(id);
  await flushEmails();
}

// ---------- Step 1: book ----------

export async function book(answers: Answers, timezone: string, slot: string): Promise<{ id: number; devUrl?: string }> {
  const start = await checkSlot(slot);
  const email = answers.email as string;
  return db.tx(async (d) => {
    const user = (await one(d,
      `insert into users (email, name) values ($1,$2) on conflict (email) do update set name = case when users.name = '' then excluded.name else users.name end returning id`,
      [email, answers.name]))!;
    // Lock the person so two quick submits can't both pass the check.
    await d.query(`select 1 from users where id = $1 for update`, [user.id]);
    const open = await one(d, `select 1 from requests where client_user_id = $1 and stage = 'booked'`, [user.id]);
    if (open) throw new FlowError("This email already has a call booked. Sign in to change the time.");
    const r = (await one(d,
      `insert into requests (client_user_id, business_name, client_timezone, answers, hours_per_week) values ($1,$2,$3,$4,$5) returning id`,
      [user.id, answers.business_name, timezone, JSON.stringify(answers), Number(answers.hours)]))!;
    await d.query(`insert into meetings (request_id, starts_at, ends_at) values ($1,$2,$3)`, [r.id, start, endOf(start)]);
    await log(d, r.id, "client", "Booked an intro call");
    await fillCandidates(d, r.id);
    await announce(d, r.id, true);
    return { id: r.id as number, devUrl: process.env.NODE_ENV === "development" ? await loginUrl(d, user.id, `/portal/${r.id}`, 72) : undefined };
  }).catch(slotTaken);
}

async function lockBooked(d: Db, id: number) {
  const r = await one(d, `select * from requests where id = $1 for update`, [id]);
  if (r?.stage !== "booked") throw new FlowError("This call is no longer open for changes.");
  return r;
}

/** Moves the call. With `newVas`, the current pair is set aside and two others are invited. */
export async function reschedule(id: number, slot: string, actor: string, newVas = false): Promise<void> {
  const start = await checkSlot(slot);
  await db.tx(async (d) => {
    await lockBooked(d, id);
    if (newVas) {
      const m = (await one(d, `select starts_at from meetings where request_id = $1`, [id]))!;
      if (new Date(m.starts_at) > new Date()) throw new FlowError("Meet your current matches first, then ask for new ones.");
      await d.query(`update candidates set status = 'passed' where request_id = $1 and status in ('invited','accepted')`, [id]);
    }
    await d.query(`update meetings set starts_at = $2, ends_at = $3, sync = 'pending', revision = revision + 1 where request_id = $1`, [id, start, endOf(start)]);
    // VAs who are already on another call at the new time drop out. The rest need to confirm again.
    const dropped = await d.query(
      `delete from candidates c where c.request_id = $1 and c.status in ('invited','accepted') and exists (
         select 1 from candidates o join meetings m on m.request_id = o.request_id
         where o.va_id = c.va_id and o.request_id <> $1 and o.status in ('invited','accepted') and m.status = 'scheduled' and m.starts_at < $3 and m.ends_at > $2) returning c.va_id`,
      [id, start, endOf(start)]);
    for (const x of dropped) await tellDropped(d, id, x.va_id);
    await d.query(`update candidates set status = 'invited' where request_id = $1 and status = 'accepted'`, [id]);
    await cancelScheduled(d, id);
    await log(d, id, actor, newVas ? "Asked to meet two new VAs" : "Moved the call");
    await fillCandidates(d, id);
    await announce(d, id);
  }).catch(slotTaken);
}

export async function cancelRequest(id: number, actor: string): Promise<void> {
  await db.tx(async (d) => {
    await lockBooked(d, id);
    const r = await getClient(d, id);
    const vas = await lineup(d, id);
    await d.query(`update requests set stage = 'cancelled' where id = $1`, [id]);
    await d.query(`update meetings set status = 'cancelled', sync = 'pending' where request_id = $1`, [id]);
    await cancelScheduled(d, id);
    for (const to of [r.client_email, ...vas.map((v) => v.va_email)]) {
      await queueEmail(d, { requestId: id, to, subject: `Cancelled: intro call with ${r.business_name}`, body: ["This call has been cancelled. There's nothing else you need to do."] });
    }
    await log(d, id, actor, "Cancelled the call");
  });
}

// ---------- Step 2: the line-up ----------

export async function vaRespond(id: number, vaId: number, accept: boolean): Promise<void> {
  await db.tx(async (d) => {
    await lockBooked(d, id);
    const [c] = await d.query(
      `update candidates set status = $3 where request_id = $1 and va_id = $2 and status in ('invited','accepted') returning 1`, [id, vaId, accept ? "accepted" : "declined"]);
    if (!c) throw new FlowError("This invitation is no longer open.");
    const v = (await one(d, `select name from vas where id = $1`, [vaId]))!;
    await log(d, id, "va", `${v.name} ${accept ? "confirmed the call" : "can't make the call"}`);
    if (!accept) await changedLineup(d, id);
  });
}

async function tellDropped(d: Db, id: number, vaId: number) {
  const x = (await one(d, `select v.name, u.email, r.business_name from vas v join users u on u.id = v.user_id, requests r where v.id = $1 and r.id = $2`, [vaId, id]))!;
  await queueEmail(d, { requestId: id, to: x.email, subject: `Change of plan: ${x.business_name}`, body: [`Hi ${x.name},`, `You're no longer needed on the intro call with ${x.business_name}. You're still in the running for new clients.`] });
}

async function changedLineup(d: Db, id: number) {
  await fillCandidates(d, id);
  await d.query(`update meetings set sync = 'pending' where request_id = $1`, [id]);
  await announce(d, id);
}

export async function swapCandidate(id: number, removeId: number | null, addId: number | null): Promise<void> {
  await db.tx(async (d) => {
    await lockBooked(d, id);
    if (removeId) {
      const [gone] = await d.query(`update candidates set status = 'removed' where request_id = $1 and va_id = $2 and status in ('invited','accepted') returning 1`, [id, removeId]);
      if (gone) await tellDropped(d, id, removeId);
    }
    if (addId) {
      const ok = await one(d, `select 1 from vas where id = $1 and status = 'active' and hourly_rate_cents is not null`, [addId]);
      if (!ok) throw new FlowError("That VA isn't active or has no client rate yet.");
      const clash = await one(d,
        `select 1 from meetings me join meetings m on m.starts_at < me.ends_at and m.ends_at > me.starts_at and m.status = 'scheduled' and m.request_id <> $1
           join candidates c on c.request_id = m.request_id and c.va_id = $2 and c.status in ('invited','accepted') where me.request_id = $1`, [id, addId]);
      if (clash) throw new FlowError("That VA is on another call at this time.");
      await d.query(
        `insert into candidates (request_id, va_id, score, reasons) values ($1,$2,0,'{"Picked for you by our team"}')
         on conflict (request_id, va_id) do update set status = 'invited'`, [id, addId]);
    }
    await log(d, id, "team", "Changed the VA line-up");
    // A removal without a replacement stays as is: the team is choosing by hand.
    await d.query(`update meetings set sync = 'pending' where request_id = $1`, [id]);
    await announce(d, id);
  });
}

export async function setMeetLink(id: number, url: string): Promise<void> {
  if (!/^https:\/\/\S+$/.test(url)) throw new FlowError("Paste a full link starting with https://");
  await db.query(`update meetings set meet_url = $2 where request_id = $1`, [id, url]);
  await log(db, id, "team", "Added the call link");
}

// ---------- Step 3: choose ----------

export const monthlyCents = (hourlyCents: number, hoursPerWeek: number) => Math.round((hourlyCents * hoursPerWeek * 52) / 12);

export async function chooseVa(id: number, vaId: number, actor: "client" | "team"): Promise<void> {
  await db.tx(async (d) => {
    await lockBooked(d, id);
    const r = await getClient(d, id);
    if (actor === "client" && new Date(r.starts_at) > new Date()) throw new FlowError("You can choose once your call has started.");
    // Locking the VA stops two clients from taking the same hours at once.
    const va = await one(d, `select v.*, u.email va_email from vas v join users u on u.id = v.user_id where v.id = $1 for update of v`, [vaId]);
    const c = await one(d, `select 1 from candidates where request_id = $1 and va_id = $2 and status in ('invited','accepted')`, [id, vaId]);
    if (!va || !c) throw new FlowError("Pick one of the VAs from your call.");
    if (!va.hourly_rate_cents) throw new FlowError("This VA has no client rate yet. Our team needs to set it first.");
    const { h } = (await one(d, `select coalesce(sum(hours_per_week),0)::int h from requests where chosen_va_id = $1 and stage = 'hired'`, [vaId]))!;
    if (va.hours_per_week - h < r.hours_per_week) throw new FlowError(`${va.name} no longer has ${r.hours_per_week} hours a week free. Pick your other match, or ask to meet two more.`);

    await d.query(`update requests set stage = 'hired', chosen_va_id = $2, hired_at = now(), terms_accepted_at = case when $3 then now() end where id = $1`, [id, vaId, actor === "client"]);
    // First payment is due within the same grace period as any later one.
    await d.query(`insert into billing (request_id, monthly_cents, grace_until, pay_code) values ($1,$2, now() + $3 * interval '1 day', $4)`,
      [id, monthlyCents(va.hourly_rate_cents, r.hours_per_week), config.graceDays, `VA-${id}-${randomBytes(3).toString("hex").toUpperCase()}`]);
    await d.query(`insert into tools (request_id, kind, owner) values ($1,'slack','agency')`, [id]);
    for (const kind of ["trello", "phone"] as const) {
      const owner = r.answers[kind];
      if (owner !== "none") await d.query(`insert into tools (request_id, kind, owner, status) values ($1,$2,$3,$4)`, [id, kind, owner, owner === "agency" ? "awaiting_payment" : "awaiting_client"]);
    }
    await cancelScheduled(d, id);
    await log(d, id, actor, `Chose ${va.name}`);
    await queueEmail(d, { key: `hired:${id}`, requestId: id, to: r.client_email, subject: `${va.name} is your new VA`,
      body: [`We're opening your Slack channel with ${va.name} now. Start your plan and we'll set up the rest of your tools.`], button: { label: "Finish setup", url: portal(id) } });
    await queueEmail(d, { key: `hired-va:${id}`, requestId: id, to: va.va_email, subject: `${r.business_name} chose you`,
      body: [`You'll be working with ${r.client_name} at ${r.business_name} for ${r.hours_per_week} hours a week. Your Slack invitation is on its way.`], button: { label: "See the details", url: `${config.appUrl}/va` } });
    for (const o of await lineup(d, id)) {
      if (o.id !== vaId) await queueEmail(d, { key: `not-chosen:${id}:${o.id}`, requestId: id, to: o.va_email, subject: `Update on ${r.business_name}`, body: [`Hi ${o.name},`, `${r.business_name} went with another VA this time. You're still in the running for new clients.`] });
    }
  });
}

// ---------- Step 4: tools ----------

const NOT_BUILT = ["awaiting_payment", "awaiting_client"];

export async function chooseToolOwner(id: number, kind: Kind, owner: "agency" | "client"): Promise<void> {
  if (kind !== "trello" && kind !== "phone") throw new FlowError("That tool can't be changed.");
  await db.tx(async (d) => {
    const r = await one(d, `select stage from requests where id = $1 for update`, [id]);
    if (r?.stage !== "hired") throw new FlowError("Choose your VA first.");
    const t = await one<Tool>(d, `select * from tools where request_id = $1 and kind = $2`, [id, kind]);
    if (t && !NOT_BUILT.includes(t.status)) throw new FlowError("This tool is already set up. Ask us in Slack to change it.");
    await d.query(
      `insert into tools (request_id, kind, owner, status) values ($1,$2,$3,$4)
       on conflict (request_id, kind) do update set owner = excluded.owner, status = excluded.status, updated_at = now()`,
      [id, kind, owner, owner === "agency" ? "awaiting_payment" : "awaiting_client"]);
    await log(d, id, "client", owner === "agency" ? `Asked us to set up ${kind}` : `Will use their own ${kind}`);
  });
}

function toolAddress(kind: Kind, value: string): string {
  if (kind === "phone") {
    const digits = value.replace(/[^\d+]/g, "");
    if (!/^\+?\d{7,15}$/.test(digits)) throw new FlowError("Enter a phone number, with area code.");
    return `tel:${digits}`;
  }
  if (!/^https:\/\/\S{4,480}$/.test(value)) throw new FlowError("Paste a full link starting with https://");
  return value;
}

export async function connectOwnTool(id: number, kind: Kind, value: string): Promise<void> {
  const [t] = await db.query(
    `update tools set status = 'active', url = $3, updated_at = now() where request_id = $1 and kind = $2 and owner = 'client' returning id`, [id, kind, toolAddress(kind, value.trim())]);
  if (!t) throw new FlowError("Choose to use your own first.");
  await log(db, id, "client", `Connected their own ${kind}`);
}

/** The team finished a job by hand. */
export async function completeTodo(toolId: number, value: string, idFromUrl: (kind: Kind, url: string) => string | null): Promise<number> {
  return db.tx(async (d) => {
    const t = await one<Tool>(d, `select * from tools where id = $1 for update`, [toolId]);
    if (!t?.todo) throw new FlowError("Nothing left to do here.");
    if (t.todo === "lock" || t.todo === "unlock") {
      await d.query(`update tools set status = $2, todo = null, detail = null, updated_at = now() where id = $1`, [toolId, t.todo === "lock" ? "locked" : "active"]);
    } else {
      const url = value.trim() ? toolAddress(t.kind, value.trim()) : t.url;
      if (!url) throw new FlowError(t.kind === "phone" ? "Enter the phone number." : "Paste the link.");
      await d.query(`update tools set status = case when status = 'locked' then 'locked' else 'active' end, todo = null, detail = null, url = $2, external_id = coalesce(external_id, $3), updated_at = now() where id = $1`,
        [toolId, url, idFromUrl(t.kind, url)]);
    }
    await log(d, t.request_id, "team", `Finished by hand: ${t.todo} ${t.kind}`);
    return t.request_id;
  });
}

export async function retryTool(toolId: number): Promise<number> {
  const [t] = await db.query(`update tools set status = 'pending', todo = null, detail = null, updated_at = now()
    where id = $1 and owner = 'agency' and (status = 'error' or todo = 'create') returning request_id`, [toolId]);
  if (!t) throw new FlowError("This tool doesn't need a retry.");
  return t.request_id;
}

// ---------- Billing ----------

/** One place that turns a payment status into everything that follows from it. */
export async function applyBilling(id: number, status: "active" | "past_due" | "cancelled", actor: string): Promise<void> {
  await db.tx(async (d) => {
    const b = await one(d, `select * from billing where request_id = $1 for update`, [id]);
    if (!b) return;
    if (b.status === "cancelled" && status !== "cancelled") return;
    await d.query(
      `update billing set status = $2, first_paid_at = case when $2 = 'active' then coalesce(first_paid_at, now()) else first_paid_at end,
         first_sent_at = case when $2 = 'active' then null else first_sent_at end,
         grace_until = case when $2 = 'past_due' then case when status = 'past_due' then grace_until else now() + $3 * interval '1 day' end end, updated_at = now()
       where request_id = $1`, [id, status, config.graceDays]);
    if (b.status === status) return;
    if (status === "cancelled") await d.query(`update requests set stage = 'cancelled' where id = $1`, [id]);
    await log(d, id, actor, { active: "Payment is up to date", past_due: "Payment failed or is overdue", cancelled: "Service ended" }[status]);
    if (status === "past_due") {
      const r = await getClient(d, id);
      await queueEmail(d, { requestId: id, to: r.client_email, subject: "Your payment didn't go through",
        body: [`Please update your payment within ${config.graceDays} days. After that, the tools we manage for you pause until the account is up to date. Nothing gets deleted.`],
        button: { label: "Update payment", url: portal(id) } });
    }
  });
}

/** The team saw the money arrive, so the client is covered for a month from now. */
export async function markPaid(id: number): Promise<void> {
  await db.query(`update billing set paid_until = now() + interval '1 month' where request_id = $1 and status in ('unpaid','past_due')`, [id]);
  await applyBilling(id, "active", "team");
}

export async function setManualLock(id: number, on: boolean): Promise<void> {
  await db.query(`update billing set manual_lock = $2, updated_at = now() where request_id = $1`, [id, on]);
  await log(db, id, "team", on ? "Locked the client's tools" : "Released the lock");
}

export async function endService(id: number): Promise<void> {
  const b = await one(db, `select * from billing where request_id = $1`, [id]);
  if (!b) throw new FlowError("This client hasn't started service.");
  // Stop the money first. If PayPal fails, nothing else changes and the team can try again.
  if (config.paypal) await stopPaypal(b);
  else if (b.paypal_id) throw new FlowError("PayPal isn't connected, so their monthly payment can't be stopped from here. Add the keys back first.");
  await applyBilling(id, "cancelled", "team");
}

// ---------- Scheduled run ----------

export async function runSchedule(): Promise<{ requests: number; failed: number }> {
  await db.query(`delete from login_tokens where expires_at < now() - interval '1 day'`);
  await db.query(`delete from sessions where expires_at < now()`);
  await checkBilling();
  const rows = await db.query<{ id: number }>(
    `select r.id from requests r where exists (select 1 from meetings m where m.request_id = r.id and m.sync in ('pending','error') and m.ends_at > now() - interval '1 day')
       or exists (select 1 from tools t where t.request_id = r.id and t.owner = 'agency') order by r.id`);
  let failed = 0;
  for (const { id } of rows) {
    try {
      const m = await one(db, `select sync, ends_at from meetings where request_id = $1`, [id]);
      if (m && m.sync !== "synced" && m.sync !== "manual" && new Date(m.ends_at) > new Date(Date.now() - 86400_000)) await syncMeeting(id);
      await reconcile(id);
    } catch (e) {
      failed++;
      console.error(`Scheduled run failed for request ${id}:`, (e as Error).message);
    }
  }
  await flushEmails();
  return { requests: rows.length, failed };
}
