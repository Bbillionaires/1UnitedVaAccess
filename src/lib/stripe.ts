import Stripe from "stripe";
import { BRAND, config } from "./config";
import { db, one } from "./db";

export function stripeClient(): Stripe {
  if (!config.stripeKey) throw new Error("STRIPE_SECRET_KEY is not set");
  return new Stripe(config.stripeKey);
}

export async function checkoutUrl(requestId: number): Promise<string> {
  const r = (await one(db,
    `select r.hours_per_week, r.business_name, u.email, v.name va_name, b.monthly_cents, b.stripe_customer_id
     from requests r join users u on u.id = r.client_user_id join vas v on v.id = r.chosen_va_id join billing b on b.request_id = r.id where r.id = $1`, [requestId]))!;
  const metadata = { request_id: String(requestId) };
  const back = `${config.appUrl}/portal/${requestId}`;
  const session = await stripeClient().checkout.sessions.create({
    mode: "subscription",
    ...(r.stripe_customer_id ? { customer: r.stripe_customer_id } : { customer_email: r.email }),
    line_items: [{ quantity: 1, price_data: {
      currency: "usd", unit_amount: r.monthly_cents, recurring: { interval: "month" },
      product_data: { name: `${BRAND}: ${r.va_name}, ${r.hours_per_week} hours a week` },
    } }],
    metadata, subscription_data: { metadata }, client_reference_id: String(requestId),
    success_url: `${back}?paid=1`, cancel_url: back,
  });
  return session.url!;
}

export async function billingPortalUrl(requestId: number): Promise<string> {
  const b = (await one(db, `select stripe_customer_id from billing where request_id = $1`, [requestId]))!;
  return (await stripeClient().billingPortal.sessions.create({ customer: b.stripe_customer_id, return_url: `${config.appUrl}/portal/${requestId}` })).url;
}

export async function endSubscription(id: string): Promise<void> {
  const stripe = stripeClient();
  const sub = await stripe.subscriptions.retrieve(id);
  if (sub.status !== "canceled") await stripe.subscriptions.cancel(id);
}

/** Which subscription an event is about, if any. */
export function subscriptionOf(event: Stripe.Event): string | null {
  const id = (s: string | { id: string } | null | undefined) => (typeof s === "string" ? s : s?.id) ?? null;
  switch (event.type) {
    case "checkout.session.completed": return id(event.data.object.subscription);
    case "invoice.paid":
    case "invoice.payment_failed": return id(event.data.object.parent?.subscription_details?.subscription);
    case "customer.subscription.updated":
    case "customer.subscription.deleted": return event.data.object.id;
    default: return null;
  }
}

export function billingStatus(s: Stripe.Subscription.Status): "active" | "past_due" | "cancelled" | null {
  if (s === "active" || s === "trialing") return "active";
  if (s === "past_due" || s === "unpaid" || s === "paused") return "past_due";
  if (s === "canceled") return "cancelled";
  return null; // incomplete: the first payment hasn't settled either way
}
