create table users (
  id bigint generated always as identity primary key,
  email text not null unique check (email = lower(email)),
  name text not null default '',
  created_at timestamptz not null default now()
);

create table login_tokens (
  token_hash text primary key,
  user_id bigint not null references users(id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index on login_tokens (user_id, created_at);

create table sessions (
  token_hash text primary key,
  user_id bigint not null references users(id) on delete cascade,
  expires_at timestamptz not null
);
create index on sessions (user_id);

create table vas (
  id bigint generated always as identity primary key,
  user_id bigint not null unique references users(id),
  slug text not null unique,
  name text not null,
  headline text not null,
  bio text not null,
  skills text[] not null default '{}',
  tools text[] not null default '{}',
  languages text[] not null default '{}',
  timezone text not null,
  hours_per_week int not null check (hours_per_week between 1 and 60),
  years_experience int not null default 0,
  -- What the client pays per hour. Set by the agency, never by the VA.
  hourly_rate_cents int check (hourly_rate_cents > 0),
  photo_url text,
  video_url text,
  status text not null default 'pending' check (status in ('pending','active','paused','rejected')),
  created_at timestamptz not null default now()
);
create index on vas (status);

create table requests (
  id bigint generated always as identity primary key,
  client_user_id bigint not null references users(id),
  business_name text not null,
  client_timezone text not null,
  answers jsonb not null,
  hours_per_week int not null,
  stage text not null default 'booked' check (stage in ('booked','hired','cancelled')),
  chosen_va_id bigint references vas(id),
  terms_accepted_at timestamptz,
  hired_at timestamptz,
  created_at timestamptz not null default now()
);
create index on requests (client_user_id);
create index on requests (chosen_va_id);

create table candidates (
  request_id bigint not null references requests(id) on delete cascade,
  va_id bigint not null references vas(id),
  score int not null,
  reasons text[] not null default '{}',
  status text not null default 'invited' check (status in ('invited','accepted','declined','passed','removed')),
  created_at timestamptz not null default now(),
  primary key (request_id, va_id)
);
create index on candidates (va_id);

create table meetings (
  id bigint generated always as identity primary key,
  request_id bigint not null unique references requests(id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'scheduled' check (status in ('scheduled','cancelled')),
  meet_url text,
  calendar_event_id text,
  -- pending: calendar needs updating; synced: done; manual: no calendar connected, team adds the link
  sync text not null default 'pending' check (sync in ('pending','synced','manual','error')),
  sync_error text,
  -- Goes up each time the call moves, so every version gets its own emails.
  revision int not null default 0
);
-- One host, so two live calls can never share a slot.
create unique index meetings_one_per_slot on meetings (starts_at) where status = 'scheduled';

create table billing (
  request_id bigint primary key references requests(id) on delete cascade,
  status text not null default 'unpaid' check (status in ('unpaid','active','past_due','cancelled')),
  monthly_cents int not null,
  grace_until timestamptz,
  manual_lock boolean not null default false,
  stripe_customer_id text,
  stripe_subscription_id text unique,
  updated_at timestamptz not null default now()
);

create table tools (
  id bigint generated always as identity primary key,
  request_id bigint not null references requests(id) on delete cascade,
  kind text not null check (kind in ('slack','trello','phone')),
  owner text not null check (owner in ('agency','client')),
  status text not null default 'pending'
    check (status in ('pending','awaiting_payment','awaiting_client','working','active','locked','error')),
  -- Work a person on the team has to do by hand, if any.
  todo text check (todo in ('create','finish','lock','unlock')),
  external_id text,
  url text,
  detail text,
  updated_at timestamptz not null default now(),
  unique (request_id, kind)
);

create table partners (
  slug text primary key,
  name text not null,
  category text not null,
  url text not null,
  is_affiliate boolean not null default false,
  program_url text,
  note text not null default ''
);

create table referral_clicks (
  id bigint generated always as identity primary key,
  partner_slug text not null references partners(slug) on delete cascade,
  request_id bigint references requests(id) on delete set null,
  created_at timestamptz not null default now()
);

create table emails (
  id bigint generated always as identity primary key,
  dedupe_key text unique,
  request_id bigint references requests(id) on delete cascade,
  recipient text not null,
  subject text not null,
  html text not null,
  status text not null default 'queued' check (status in ('queued','sending','sent','failed','cancelled')),
  attempts int not null default 0,
  error text,
  send_after timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on emails (status, send_after);

create table events (
  id bigint generated always as identity primary key,
  request_id bigint not null references requests(id) on delete cascade,
  actor text not null,
  message text not null,
  created_at timestamptz not null default now()
);
create index on events (request_id, id);

insert into partners (slug, name, category, url, program_url, note) values
 ('slack', 'Slack', 'slack', 'https://slack.com/pricing', 'https://slack.com/partners', 'Affiliate payouts vary by network listing. Apply and confirm the rate before relying on it.'),
 ('trello', 'Trello', 'trello', 'https://trello.com/pricing', 'https://www.atlassian.com/partners', 'No Trello affiliate program found when this was written. Plain link.'),
 ('ringcentral', 'RingCentral', 'phone', 'https://www.ringcentral.com/office/plansandpricing.html', 'https://www.ringcentral.com/us/en/blog/ringcentrals-affiliate-program/', 'The customer referral program is closed. Ask about the affiliate or channel partner program.'),
 ('quo', 'Quo (formerly OpenPhone)', 'phone', 'https://www.quo.com/pricing', 'https://www.quo.com/partners', 'Affiliate program listed at 20% commission on referred customers. Confirm current terms.'),
 ('google-workspace', 'Google Workspace', 'email', 'https://workspace.google.com/pricing', 'https://workspace.google.com/landing/partners/referral/', 'US referral rewards listed at $8 to $23 per new user, by plan.');

-- The app connects as the table owner. Turning on row level security with no
-- policies keeps hosted Postgres APIs (such as Supabase's) from exposing these tables.
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = current_schema() loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;
