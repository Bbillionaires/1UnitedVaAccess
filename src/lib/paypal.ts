import { createHash, randomBytes } from "node:crypto";
import { BRAND, config } from "./config";
import { db, one, type Row } from "./db";
import { queueEmail } from "./email";
import { applyBilling, FlowError } from "./flow";
import { call } from "./http";
import { log } from "./tools";

const usd = (cents: number) => (cents / 100).toFixed(2);

async function paypal(method: string, path: string, body?: unknown, key?: string) {
  const c = config.paypal!;
  const { body: t } = await call("PayPal sign-in", `${c.base}/v1/oauth2/token`, {
    method: "POST", headers: { Authorization: `Basic ${Buffer.from(`${c.id}:${c.secret}`).toString("base64")}` }, body: new URLSearchParams({ grant_type: "client_credentials" }) });
  return (await call("PayPal", `${c.base}${path}`, {
    method, headers: { Authorization: `Bearer ${t.access_token}`, "Content-Type": "application/json", ...(key ? { "PayPal-Request-Id": key } : {}) }, body: body ? JSON.stringify(body) : undefined })).body;
}
const read = (id: string) => paypal("GET", `/v1/billing/subscriptions/${id}`);

/** The PayPal plan for this monthly price. Made once, then reused. */
async function planFor(cents: number): Promise<string> {
  const key = `${createHash("sha256").update(config.paypal!.id).digest("hex").slice(0, 16)}:${cents}`; // Test and live PayPal accounts don't share plans.
  const known = await one(db, `select plan_id from paypal_plans where key = $1`, [key]);
  if (known) return known.plan_id;
  const name = `${BRAND}: $${usd(cents)} a month`;
  const product = await paypal("POST", "/v1/catalogs/products", { name, type: "SERVICE" }, `va-product-${key}`);
  const plan = await paypal("POST", "/v1/billing/plans", {
    product_id: product.id, name, status: "ACTIVE",
    billing_cycles: [{ sequence: 1, tenure_type: "REGULAR", total_cycles: 0, frequency: { interval_unit: "MONTH", interval_count: 1 }, pricing_scheme: { fixed_price: { value: usd(cents), currency_code: "USD" } } }],
    payment_preferences: { auto_bill_outstanding: true, payment_failure_threshold: 2 },
  }, `va-plan-${key}`);
  return (await one(db, `insert into paypal_plans (key, plan_id) values ($1,$2) on conflict (key) do update set key = excluded.key returning plan_id`, [key, plan.id]))!.plan_id;
}

/** Sends the client to PayPal to approve the monthly plan. If this month is already paid, the first charge waits until it ends. */
export async function planUrl(requestId: number): Promise<string> {
  if (!config.paypal) throw new FlowError("Online payment isn't switched on yet. We'll send you an invoice.");
  await syncPaypal(requestId); // They may have approved one already in another tab.
  const b = await one(db, `select * from billing where request_id = $1`, [requestId]);
  if (!b || b.status === "cancelled") throw new FlowError("There's nothing to pay on this account.");
  if (b.paypal_id && b.status === "active") throw new FlowError("Your monthly payment is already on.");
  // Reuse a fresh link, so two clicks can't make two subscriptions. PayPal's links stop working after a few hours.
  if (b.paypal_pending_url && +new Date(b.paypal_pending_at) > Date.now() - 2 * 3_600_000) return b.paypal_pending_url;
  const paidUntil = b.paid_until && b.status === "active" ? new Date(b.paid_until) : null, back = `${config.appUrl}/portal/${requestId}`;
  const s = await paypal("POST", "/v1/billing/subscriptions", {
    plan_id: await planFor(b.monthly_cents), custom_id: String(requestId),
    ...(paidUntil && +paidUntil > Date.now() + 3_600_000 ? { start_time: paidUntil.toISOString() } : {}),
    application_context: { brand_name: BRAND, user_action: "SUBSCRIBE_NOW", shipping_preference: "NO_SHIPPING", return_url: `${back}?paid=1`, cancel_url: back },
  }, `va-${requestId}-${randomBytes(9).toString("hex")}`);
  const url = s.links?.find((l: Row) => l.rel === "approve")?.href;
  if (!url?.startsWith("https://")) throw new Error("PayPal did not return an approval link");
  const [saved] = await db.query(`update billing set paypal_pending_id = $2, paypal_pending_url = $3, paypal_pending_at = now() where request_id = $1 and paypal_pending_id is not distinct from $4 returning 1`, [requestId, s.id, url, b.paypal_pending_id]);
  // Another click got there first. Use its link, so nobody approves a subscription we don't know about.
  return saved ? url : (await one(db, `select paypal_pending_url from billing where request_id = $1`, [requestId]))!.paypal_pending_url;
}

async function stop(id: string, reason: string) {
  if (["ACTIVE", "SUSPENDED"].includes((await read(id)).status)) await paypal("POST", `/v1/billing/subscriptions/${id}/cancel`, { reason });
}

/** Reads the client's subscription from PayPal and brings our billing in line with it. */
export async function syncPaypal(requestId: number): Promise<void> {
  if (!config.paypal) return;
  let b = await one(db, `select * from billing where request_id = $1`, [requestId]);
  if (!b || !(b.paypal_id || b.paypal_pending_id)) return;
  if (b.status === "cancelled") return stopPaypal(b); // Approved after service ended.

  if (b.paypal_pending_id && (await read(b.paypal_pending_id)).status === "ACTIVE") {
    // The new one replaces any that was failing.
    if (b.paypal_id) await stop(b.paypal_id, "Replaced by a new subscription");
    const [on] = await db.query(`update billing set paypal_id = paypal_pending_id, paypal_pending_id = null, paypal_pending_url = null, paypal_pending_at = null where request_id = $1 and paypal_pending_id = $2 returning 1`, [requestId, b.paypal_pending_id]);
    if (on) await log(db, requestId, "client", "Turned on monthly PayPal payments");
    b = (await one(db, `select * from billing where request_id = $1`, [requestId]))!;
  }
  if (!b.paypal_id) return;
  const s = await read(b.paypal_id), info = s.billing_info ?? {};
  await db.query(`update billing set checked_at = now() where request_id = $1`, [requestId]);
  if (s.status === "SUSPENDED" || (s.status === "ACTIVE" && info.failed_payments_count > 0)) return applyBilling(requestId, "past_due", "PayPal");
  if (s.status === "ACTIVE") {
    // Approved isn't paid: wait for the first payment, unless this month was already covered another way.
    if (!info.last_payment) return;
    if (info.next_billing_time) await db.query(`update billing set paid_until = $2 where request_id = $1`, [requestId, info.next_billing_time]);
    return applyBilling(requestId, "active", "PayPal");
  }
  if (s.status === "CANCELLED" || s.status === "EXPIRED") {
    // They stopped it in PayPal. What they paid for still counts, and they can start again.
    const [gone] = await db.query(`update billing set paypal_id = null, paid_until = coalesce(paid_until, now()) where request_id = $1 and paypal_id = $2 returning paid_until`, [requestId, b.paypal_id]);
    if (gone) await log(db, requestId, "client", "Monthly PayPal payments were stopped in PayPal");
  }
}

/** Service has ended. Throws if PayPal refuses, so nobody is told it stopped when it hasn't. */
export async function stopPaypal(b: Row): Promise<void> {
  for (const id of [b.paypal_id, b.paypal_pending_id]) if (id) await stop(id, "Service ended");
}

/** Emails the team that the first month is on its way by Zelle or Cash App. */
export async function firstPaymentSent(requestId: number, method: string): Promise<void> {
  if (!firstMethods().some((m) => m.id === method)) throw new FlowError("Pick how you sent it.");
  const [b] = await db.query(`update billing b set first_method = $2, first_sent_at = now() from requests r where r.id = b.request_id and b.request_id = $1 and b.status in ('unpaid','past_due') and b.first_sent_at is null
    and (b.first_paid_at is null or $3) returning b.monthly_cents, b.pay_code, r.business_name`, [requestId, method, !config.paypal]);
  if (!b) return;
  const name = firstMethods().find((m) => m.id === method)!.name;
  await log(db, requestId, "client", `Says they paid by ${name}`);
  for (const to of config.adminEmails) await queueEmail(db, { requestId, to, subject: `Confirm ${b.business_name}'s ${name} payment`,
    body: [`${b.business_name} says they sent $${usd(b.monthly_cents)} by ${name} with the note ${b.pay_code}. Check that it arrived, then mark them as paid.`], button: { label: "Open the client", url: `${config.appUrl}/admin/requests/${requestId}` } });
}
export const firstMethods = () => [
  ...(config.zelle ? [{ id: "zelle", name: "Zelle", to: config.zelle }] : []),
  ...(config.cashapp ? [{ id: "cashapp", name: "Cash App", to: config.cashapp }] : []),
];

/** Part of the scheduled run: reads PayPal, reminds clients whose paid month is ending, and marks the ones that ran out. */
export async function checkBilling(): Promise<void> {
  if (!config.paypal) return; // Without PayPal, your team marks people paid or overdue.
  const due = await db.query(
    `select request_id from billing where
       (paypal_pending_id is not null and paypal_pending_at > now() - interval '2 days')
       or (paypal_id is not null and status <> 'cancelled' and (checked_at is null or checked_at < now() - interval '6 hours' or status = 'unpaid' or (paid_until < now() and checked_at < now() - interval '30 minutes')))
     order by checked_at nulls first limit 100`);
  for (const { request_id } of due) {
    try { await syncPaypal(request_id); } catch (e) { console.error(`Checking PayPal for request ${request_id}:`, (e as Error).message); }
  }
  const ending = await db.query(
    `select b.request_id, b.paid_until, b.monthly_cents, u.email, r.client_timezone from billing b join requests r on r.id = b.request_id join users u on u.id = r.client_user_id
     where b.status = 'active' and b.paypal_id is null and b.paid_until < now() + interval '5 days'`);
  for (const b of ending) {
    if (new Date(b.paid_until) <= new Date()) { await applyBilling(b.request_id, "past_due", "system"); continue; }
    const day = new Intl.DateTimeFormat("en-US", { timeZone: b.client_timezone, month: "long", day: "numeric" }).format(new Date(b.paid_until));
    await queueEmail(db, { key: `renew:${b.request_id}:${new Date(b.paid_until).toISOString()}`, requestId: b.request_id, to: b.email, subject: `Your plan is paid until ${day}`,
      body: [`Turn on monthly PayPal payments to keep going. PayPal won't charge the $${usd(b.monthly_cents)} until ${day}.`], button: { label: "Set up PayPal", url: `${config.appUrl}/portal/${b.request_id}` } });
  }
}
