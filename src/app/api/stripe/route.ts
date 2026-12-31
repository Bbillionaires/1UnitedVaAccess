import type Stripe from "stripe";
import { config } from "@/lib/config";
import { db, one } from "@/lib/db";
import { applyBilling, settle } from "@/lib/flow";
import { billingStatus, stripeClient, subscriptionOf } from "@/lib/stripe";
import { log } from "@/lib/tools";

export const maxDuration = 120;

export async function POST(req: Request) {
  if (!config.stripeKey || !config.stripeWebhookSecret) return new Response("Stripe is not set up", { status: 503 });
  const stripe = stripeClient();
  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(await req.text(), req.headers.get("stripe-signature") ?? "", config.stripeWebhookSecret);
  } catch {
    return new Response("Bad signature", { status: 400 });
  }
  const subId = subscriptionOf(event);
  if (!subId) return new Response("ok");

  // Events arrive late and out of order, so act on the subscription as it is now, not as the event describes it.
  const sub = await stripe.subscriptions.retrieve(subId);
  const requestId = Number(sub.metadata.request_id);
  const status = billingStatus(sub.status);
  if (!Number.isSafeInteger(requestId) || !status) return new Response("ok");
  const billing = await one(db, `select stripe_subscription_id from billing where request_id = $1`, [requestId]);
  if (!billing) return new Response("ok");
  if (billing.stripe_subscription_id && billing.stripe_subscription_id !== subId) {
    await log(db, requestId, "system", `Stripe reported a second subscription (${subId}). Check for a double charge.`);
    return new Response("ok");
  }
  await applyBilling(requestId, status, "stripe", { customer: typeof sub.customer === "string" ? sub.customer : sub.customer.id, subscription: subId });
  await settle(requestId);
  return new Response("ok");
}
