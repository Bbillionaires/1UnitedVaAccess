-- Monthly plans are paid with PayPal. Zelle and Cash App can pay the first month. Stripe is gone.
alter table billing drop column stripe_customer_id, drop column stripe_subscription_id;
alter table billing
  add column pay_code text unique,              -- goes in the Zelle or Cash App note
  add column first_method text,                 -- how they say they sent the first month
  add column first_sent_at timestamptz,
  add column first_paid_at timestamptz,
  add column paid_until timestamptz,
  add column paypal_id text unique,             -- the subscription that is running
  add column paypal_pending_id text unique,     -- one waiting for the client to approve
  add column paypal_pending_url text,
  add column paypal_pending_at timestamptz,
  add column checked_at timestamptz;

-- PayPal needs a plan for each monthly price. Kept so the same one is reused.
create table paypal_plans (
  key text primary key,
  plan_id text not null
);
alter table paypal_plans enable row level security;
