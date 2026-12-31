import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { db, one } from "@/lib/db";
import * as flow from "@/lib/flow";
import type { Answers } from "@/lib/intake";
import { seedSampleVas } from "@/lib/sample-data";
import { phonesFor } from "@/lib/phones";
import { checkBilling, firstPaymentSent, planUrl, syncPaypal } from "@/lib/paypal";
import { PROVIDERS } from "@/lib/tools";

const answers = (email: string, more: Answers = {}): Answers => ({
  name: "Dana Lee", email, business_name: "Lee Roofing & Co", website: "", business_about: "Roofs", skills: ["Cold calling", "Appointment setting", "Data entry"],
  first_tasks: "Call new leads\n- Update the CRM", software: ["Trello"], success: "", hours: "20", start: "Right away", overlap: "some",
  languages: ["English"], past_va: "", slack: "free", trello: "agency", phone: "client", ...more,
});
const book = async (email: string, more?: Answers, slot = 0) => (await flow.book(answers(email, more), "America/Chicago", (await flow.availableSlots())[slot].toISOString())).id;
const picks = (id: number) => db.query(`select va_id, status from candidates where request_id = $1 and status in ('invited','accepted') order by score desc, va_id`, [id]);
const tool = (id: number, kind: string) => one(db, `select * from tools where request_id = $1 and kind = $2`, [id, kind]).then((t) => t!);
const startCall = (id: number) => db.query(`update meetings set starts_at = now() - interval '10 minutes', ends_at = now() + interval '20 minutes' where request_id = $1`, [id]);
async function hire(email: string, more?: Answers) {
  const id = await book(email, more);
  await startCall(id);
  await flow.chooseVa(id, (await picks(id))[0].va_id, "client");
  await flow.settle(id);
  return id;
}
const expireGrace = (id: number) => db.query(`update billing set grace_until = now() - interval '1 minute' where request_id = $1`, [id]);

const KEYS = { TRELLO_API_KEY: "k", TRELLO_TOKEN: "secret-token", TRELLO_WORKSPACE_ID: "w", SLACK_BOT_TOKEN: "xoxb", SLACK_USER_TOKEN: "xoxp" };
type Call = { method: string; url: string; body: string; auth: string };
let calls: Call[];
/** Stands in for Slack, Trello and Google. */
function fakeServices(override: (c: Call) => { status?: number; body: any } | undefined = () => undefined) {
  Object.assign(process.env, KEYS);
  calls = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const c: Call = { method: init.method ?? "GET", url: String(url), body: String(init.body ?? ""), auth: new Headers(init.headers).get("authorization") ?? "" };
    calls.push(c);
    const o = override(c);
    if (o) return new Response(JSON.stringify(o.body), { status: o.status ?? 200 });
    let body: any = {};
    if (c.url.includes("slack.com")) {
      body = { ok: true };
      if (c.url.endsWith("conversations.create")) body.channel = { id: "C0123ABCDEF" };
      if (c.url.endsWith("auth.test")) body = { ok: true, user_id: "U1", team_id: "T1" };
      if (c.url.endsWith("lookupByEmail")) body.user = { id: "U2" };
    } else if (c.url.includes("/lists?") && c.method === "GET") body = [];
    else if (c.url.includes("/cards?") && c.method === "GET") body = [];
    else if (c.url.includes("/lists?")) body = { id: "L1", name: new URL(c.url).searchParams.get("name") };
    else if (c.url.includes("trello.com")) body = { id: "B1", url: "https://trello.com/b/AbCd1234/x" };
    return new Response(JSON.stringify(body));
  });
}
const sent = (part: string, method?: string) => calls.filter((c) => c.url.includes(part) && (!method || c.method === method));

beforeEach(async () => {
  await db.query(`truncate users, vas, requests, emails, paypal_plans restart identity cascade`);
  await seedSampleVas(db);
});
afterEach(() => {
  for (const k of [...Object.keys(KEYS), "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REFRESH_TOKEN", "RESEND_API_KEY", "EMAIL_FROM", "PAYPAL_CLIENT_ID", "PAYPAL_CLIENT_SECRET", "ZELLE_TO", "ADMIN_EMAILS"]) delete process.env[k];
  vi.unstubAllGlobals();
});

test("booking matches two VAs and emails everyone", async () => {
  const id = await book("dana@lee.test");
  expect(await picks(id)).toHaveLength(2);
  const mails = await db.query(`select recipient, subject, html from emails where request_id = $1 and send_after <= now()`, [id]);
  expect(mails.map((m) => m.recipient).sort()).toEqual(expect.arrayContaining(["dana@lee.test"]));
  expect(mails).toHaveLength(3);
  expect(mails.find((m) => m.recipient === "dana@lee.test")!.html).toContain("/login/verify?token=");
  const later = await db.query(`select dedupe_key from emails where request_id = $1 and send_after > now()`, [id]);
  expect(later.length).toBeGreaterThanOrEqual(2);
});

test("one call per slot, and one open booking per email", async () => {
  const slot = (await flow.availableSlots())[0].toISOString();
  const results = await Promise.allSettled(["a@x.test", "b@x.test"].map((e) => flow.book(answers(e), "UTC", slot)));
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason.message).toMatch(/just taken/);
  const winner = results[0].status === "fulfilled" ? "a@x.test" : "b@x.test";
  await expect(book(winner)).rejects.toThrow(/already has a call/);
  expect((await flow.availableSlots()).map((s) => s.toISOString())).not.toContain(slot);
});

test("a VA who can't make it is replaced", async () => {
  const id = await book("dana@lee.test", { skills: ["Data entry"] });
  const [first] = await picks(id);
  await flow.vaRespond(id, first.va_id, false);
  const now = await picks(id);
  expect(now).toHaveLength(2);
  expect(now.map((p) => p.va_id)).not.toContain(first.va_id);
});

test("moving a call and moving it back still sends reminders", async () => {
  const id = await book("dana@lee.test", {}, 40);
  const original = (await one(db, `select starts_at from meetings where request_id = $1`, [id]))!.starts_at;
  await flow.reschedule(id, (await flow.availableSlots())[50].toISOString(), "client");
  await flow.reschedule(id, new Date(original).toISOString(), "client");
  const queued = await db.query(`select subject from emails where request_id = $1 and status = 'queued' and send_after > now()`, [id]);
  expect(queued).toHaveLength(3);
});

test("clients can't choose before the call, or a VA who wasn't on it", async () => {
  const id = await book("dana@lee.test");
  const chosen = (await picks(id)).map((p) => p.va_id);
  await expect(flow.chooseVa(id, chosen[0], "client")).rejects.toThrow(/once your call has started/);
  await startCall(id);
  const stranger = (await one(db, `select id from vas where not (id = any($1::bigint[]))`, [chosen]))!.id;
  await expect(flow.chooseVa(id, stranger, "client")).rejects.toThrow(/from your call/);
});

test("asking for two others sets the first pair aside", async () => {
  const id = await book("dana@lee.test", { skills: ["Data entry", "Customer support"] });
  const before = (await picks(id)).map((p) => p.va_id);
  const slot = (await flow.availableSlots())[5].toISOString();
  await expect(flow.reschedule(id, slot, "client", true)).rejects.toThrow(/current matches first/);
  await startCall(id);
  await flow.reschedule(id, slot, "client", true);
  const after = (await picks(id)).map((p) => p.va_id);
  expect(after).toHaveLength(2);
  expect(after.some((v) => before.includes(v))).toBe(false);
});

test("with nothing connected, every step becomes a job for the team", async () => {
  const id = await hire("dana@lee.test");
  expect(await tool(id, "slack")).toMatchObject({ status: "pending", todo: "create" });
  expect((await tool(id, "trello")).status).toBe("awaiting_payment");
  expect((await tool(id, "phone")).status).toBe("awaiting_client");
  const slack = await tool(id, "slack");
  await flow.completeTodo(slack.id, "https://acme.slack.com/archives/C0123ABCDEF", (k, u) => PROVIDERS[k].idFromUrl(u));
  expect(await tool(id, "slack")).toMatchObject({ status: "active", external_id: "C0123ABCDEF", todo: null });
  await expireGrace(id);
  await flow.runSchedule();
  expect(await tool(id, "slack")).toMatchObject({ status: "active", todo: "lock" });
  await flow.applyBilling(id, "active", "team");
  await flow.settle(id);
  expect((await tool(id, "slack")).todo).toBeNull(); // Paid before anyone locked it
  expect((await tool(id, "trello")).todo).toBe("create");
});

test("connected: Slack opens on choice, Trello after payment, both lock and reopen", async () => {
  fakeServices();
  const id = await hire("dana@lee.test");
  expect(await tool(id, "slack")).toMatchObject({ status: "active", todo: "finish", external_id: "C0123ABCDEF" });
  expect((await tool(id, "slack")).detail).toContain("single-channel guest");
  expect(sent("trello.com")).toHaveLength(0);

  await flow.applyBilling(id, "active", "PayPal");
  await flow.settle(id);
  expect(await tool(id, "trello")).toMatchObject({ status: "active", external_id: "B1", url: "https://trello.com/b/AbCd1234/x" });
  expect(sent("/1/cards", "POST").map((c) => new URL(c.url).searchParams.get("name"))).toEqual(["Call new leads", "Update the CRM"]);
  expect(calls.some((c) => c.url.includes("secret-token"))).toBe(false);

  await flow.applyBilling(id, "past_due", "PayPal");
  await flow.settle(id);
  expect((await tool(id, "trello")).status).toBe("active"); // Still inside the grace period
  const due = (await one(db, `select grace_until from billing where request_id = $1`, [id]))!.grace_until;
  await flow.applyBilling(id, "past_due", "PayPal");
  expect((await one(db, `select grace_until from billing where request_id = $1`, [id]))!.grace_until).toEqual(due); // A second failure doesn't extend it
  await expireGrace(id);
  await flow.runSchedule();
  await flow.runSchedule();
  expect((await tool(id, "trello")).status).toBe("locked");
  expect((await tool(id, "slack")).status).toBe("locked");
  expect((await tool(id, "phone")).status).toBe("awaiting_client"); // Client-owned: never touched
  expect(sent("closed=true")).toHaveLength(1);
  expect(await db.query(`select 1 from emails where subject like '%paused%'`)).toHaveLength(1);

  await flow.applyBilling(id, "active", "PayPal");
  await flow.settle(id);
  expect((await tool(id, "trello")).status).toBe("active");
  expect(await tool(id, "slack")).toMatchObject({ status: "active", todo: "finish" });
  expect(sent("conversations.unarchive")[0].auth).toBe("Bearer xoxp"); // Bots aren't allowed to
});

test("our phone platform: a phone after payment, paused and brought back with everything else", async () => {
  fakeServices();
  process.env.PHONE_PLATFORM_URL = "https://phone.test";
  process.env.PHONE_PLATFORM_KEY = "k";
  const real = fetch, phone: { method: string; url: string; body: any }[] = [];
  vi.stubGlobal("fetch", async (u: any, init: any = {}) => {
    if (!String(u).startsWith("https://phone.test")) return real(u, init);
    phone.push({ method: init.method, url: String(u), body: JSON.parse(init.body) });
    return Response.json({ id: "7" });
  });
  try {
    const id = await hire("dana@lee.test", { phone: "agency" });
    expect(await phonesFor((await one(db, `select client_user_id from requests where id = $1`, [id]))!.client_user_id)).toEqual([]);
    await flow.applyBilling(id, "active", "team");
    await flow.settle(id);
    expect(await tool(id, "phone")).toMatchObject({ status: "active", todo: null, external_id: "platform:7", url: `http://localhost:3000/phone/${id}` });
    const r = (await one(db, `select r.client_user_id, v.user_id from requests r join vas v on v.id = r.chosen_va_id where r.id = $1`, [id]))!;
    for (const u of [r.client_user_id, r.user_id]) expect(await phonesFor(u)).toHaveLength(1);
    const other = (await one(db, `select user_id from vas where user_id <> $1`, [r.user_id]))!.user_id;
    expect(await phonesFor(other)).toEqual([]);
    await flow.applyBilling(id, "past_due", "team");
    await expireGrace(id);
    await flow.runSchedule();
    expect((await tool(id, "phone")).status).toBe("locked");
    await flow.applyBilling(id, "active", "team");
    await flow.settle(id);
    expect((await tool(id, "phone")).status).toBe("active");
    expect(phone.map((p) => [p.method, p.url, p.body])).toEqual([
      ["POST", "https://phone.test/api/v1/accounts", { ref: String(id), name: expect.any(String) }],
      ["PATCH", "https://phone.test/api/v1/accounts/7", { locked: true }],
      ["PATCH", "https://phone.test/api/v1/accounts/7", { locked: false }],
    ]);
  } finally {
    delete process.env.PHONE_PLATFORM_URL;
    delete process.env.PHONE_PLATFORM_KEY;
  }
});

test("clients on paid Slack get a Slack Connect invite", async () => {
  fakeServices();
  const id = await hire("dana@lee.test", { slack: "paid" });
  expect(sent("inviteShared")[0].body).toContain("dana%40lee.test");
  expect((await tool(id, "slack")).todo).toBeNull();
});

test("a failure partway resumes the same board instead of making a second", async () => {
  let broken = true;
  fakeServices((c) => (broken && c.url.includes("/members") ? { status: 500, body: "down" } : undefined));
  const id = await hire("dana@lee.test");
  await flow.applyBilling(id, "active", "team");
  await flow.settle(id);
  const t = await tool(id, "trello");
  expect(t).toMatchObject({ status: "error", external_id: "B1" });
  broken = false;
  await flow.settle(await flow.retryTool(t.id));
  expect((await tool(id, "trello")).status).toBe("active");
  expect(sent("/1/boards/?", "POST")).toHaveLength(1);
});

test("overlapping runs create each tool once", async () => {
  fakeServices();
  const id = await book("dana@lee.test");
  await startCall(id);
  await flow.chooseVa(id, (await picks(id))[0].va_id, "client");
  await Promise.all([flow.settle(id), flow.settle(id), flow.settle(id)]);
  expect(sent("conversations.create")).toHaveLength(1);
});

test("Google Calendar gets the event once and returns the Meet link", async () => {
  Object.assign(process.env, { GOOGLE_CLIENT_ID: "a", GOOGLE_CLIENT_SECRET: "b", GOOGLE_REFRESH_TOKEN: "c" });
  let exists = false;
  fakeServices((c) => {
    if (c.url.includes("oauth2")) return { body: { access_token: "t", expires_in: 3600 } };
    if (c.url.includes("freeBusy")) return { body: { calendars: { primary: { busy: [] } } } };
    if (c.url.includes("/events") && c.method === "POST") {
      if (exists) return { status: 409, body: {} };
      exists = true;
      return { body: { hangoutLink: "https://meet.google.com/abc" } };
    }
    if (c.url.includes("/events")) return { body: { hangoutLink: "https://meet.google.com/abc" } };
  });
  const id = await book("dana@lee.test");
  await flow.settle(id);
  const m = () => one(db, `select * from meetings where request_id = $1`, [id]);
  expect(await m()).toMatchObject({ sync: "synced", meet_url: "https://meet.google.com/abc" });
  expect(JSON.parse(sent("/events", "POST")[0].body).attendees).toHaveLength(3);
  await flow.reschedule(id, (await flow.availableSlots())[9].toISOString(), "client");
  await flow.settle(id);
  expect(sent("/events", "PATCH")).toHaveLength(1);
  await flow.cancelRequest(id, "client");
  await flow.settle(id);
  expect(sent("/events", "DELETE")).toHaveLength(1);
});

test("email is sent once, and sign-in links aren't kept", async () => {
  Object.assign(process.env, { RESEND_API_KEY: "re", EMAIL_FROM: "x@y.test" });
  fakeServices();
  const id = await book("dana@lee.test");
  await Promise.all([flow.settle(id), flow.settle(id)]);
  expect(sent("api.resend.com")).toHaveLength(3);
  expect(await db.query(`select 1 from emails where status = 'sent' and html <> ''`)).toHaveLength(0);
});

test("a VA's hours can't be sold twice", async () => {
  await db.query(`update vas set status = 'paused' where name not in ('Marisol Reyes', 'Tomas Lima')`);
  const more = { hours: "30", skills: ["Data entry", "Lead research"] };
  const a = await book("a@x.test", more, 0), b = await book("b@x.test", more, 1);
  await startCall(a);
  await db.query(`update meetings set starts_at = now() - interval '9 minutes' where request_id = $1`, [b]);
  const va = (await picks(a))[0].va_id;
  const r = await Promise.allSettled([flow.chooseVa(a, va, "client"), flow.chooseVa(b, va, "client")]);
  expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
});

const DAY = 86_400_000;
const bill = async (id: number) => (await one(db, `select * from billing where request_id = $1`, [id]))!;
/** PayPal, as far as subscriptions go. */
function fakePaypal() {
  Object.assign(process.env, { PAYPAL_CLIENT_ID: "a", PAYPAL_CLIENT_SECRET: "b", ZELLE_TO: "pay@agency.test", ADMIN_EMAILS: "boss@agency.test" });
  const subs: any[] = [];
  let down = false, n = 0;
  fakeServices((c) => {
    if (!c.url.includes("paypal.com")) return;
    if (down) return { status: 500, body: {} };
    const path = new URL(c.url).pathname, [, id, act] = path.match(/subscriptions\/([^/]+)\/?(\w*)/) ?? [], s = subs.find((x) => x.id === id);
    if (s) { if (act === "cancel") { if (!["ACTIVE", "SUSPENDED"].includes(s.status)) return { status: 422, body: {} }; s.status = "CANCELLED"; } return { body: s }; }
    if (path.endsWith("/subscriptions")) { const x = { ...JSON.parse(c.body), id: `I-${++n}`, status: "APPROVAL_PENDING", links: [{ rel: "approve", href: `https://www.paypal.com/approve/${n}` }] }; subs.push(x); return { status: 201, body: x }; }
    return { status: 201, body: { id: `X-${++n}`, access_token: "t" } };
  });
  const approve = (s: any, paid = true) => Object.assign(s, { status: "ACTIVE", billing_info: { failed_payments_count: 0, next_billing_time: new Date(Date.now() + 30 * DAY).toISOString(), ...(paid ? { last_payment: { time: new Date().toISOString() } } : {}) } });
  return { subs, approve, setDown: (v: boolean) => { down = v; } };
}

test("PayPal plan: active once PayPal has the first payment, overdue when one fails, stopped when service ends", async () => {
  const p = fakePaypal(), id = await hire("dana@lee.test");
  const [url, again] = await Promise.all([planUrl(id), planUrl(id)]);
  expect(again).toBe(url); // Two clicks lead to the same approval
  const s = p.subs.find((x) => x.links[0].href === url);
  expect(s).toMatchObject({ custom_id: String(id) });
  expect(s.start_time).toBeUndefined();
  await syncPaypal(id);
  expect((await bill(id)).status).toBe("unpaid");
  p.approve(s, false);
  await syncPaypal(id);
  expect(await bill(id)).toMatchObject({ status: "unpaid", paypal_id: s.id }); // Approved, not charged yet
  p.approve(s);
  await flow.runSchedule();
  expect((await bill(id)).status).toBe("active");
  expect((await tool(id, "trello")).status).toBe("active");
  await expect(planUrl(id)).rejects.toThrow("already on");
  s.billing_info.failed_payments_count = 1;
  await syncPaypal(id);
  expect((await bill(id)).status).toBe("past_due");
  // They start again with a different card. The failing one is replaced, not kept alongside.
  const url2 = await planUrl(id), s2 = p.subs.find((x) => x.links[0].href === url2);
  p.approve(s2);
  await syncPaypal(id);
  expect([s.status, (await bill(id)).status, (await bill(id)).paypal_id]).toEqual(["CANCELLED", "active", s2.id]);
  p.setDown(true);
  await expect(flow.endService(id)).rejects.toThrow();
  expect((await bill(id)).status).toBe("active"); // Not marked as ended while PayPal could still charge
  p.setDown(false);
  await flow.endService(id);
  expect([s2.status, (await bill(id)).status]).toEqual(["CANCELLED", "cancelled"]);
});

test("first month by Zelle, then PayPal starts when that month ends", async () => {
  const p = fakePaypal(), id = await hire("dana@lee.test");
  await firstPaymentSent(id, "zelle");
  await firstPaymentSent(id, "zelle");
  await expect(firstPaymentSent(id, "cashapp")).rejects.toThrow("Pick how");
  expect((await bill(id)).status).toBe("unpaid");
  expect(await db.query(`select recipient from emails where subject like 'Confirm%'`)).toEqual([{ recipient: "boss@agency.test" }]);
  await flow.markPaid(id);
  const b = await bill(id);
  expect(b).toMatchObject({ status: "active", first_sent_at: null });
  await db.query(`update billing set paid_until = now() + interval '3 days' where request_id = $1`, [id]);
  await checkBilling(); await checkBilling();
  expect(await db.query(`select 1 from emails where subject like 'Your plan is paid until%'`)).toHaveLength(1);
  const url = await planUrl(id), s = p.subs.find((x) => x.links[0].href === url);
  expect(+new Date(s.start_time)).toBe(+new Date((await bill(id)).paid_until)); // No double charge
  p.approve(s, false);
  await db.query(`update billing set paid_until = now() - interval '1 minute' where request_id = $1`, [id]);
  await checkBilling();
  expect((await bill(id)).status).toBe("active"); // PayPal is on and about to charge
  s.status = "CANCELLED";
  await syncPaypal(id);
  await checkBilling();
  expect(await bill(id)).toMatchObject({ status: "past_due", paypal_id: null });
  await firstPaymentSent(id, "zelle"); // Only for the first month
  expect((await bill(id)).first_sent_at).toBeNull();
});

test("a subscription approved after service ended is stopped", async () => {
  const p = fakePaypal(), id = await hire("dana@lee.test");
  await planUrl(id);
  await flow.endService(id);
  p.approve(p.subs[0]);
  await checkBilling();
  expect(p.subs[0].status).toBe("CANCELLED");
});
