"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { consumeToken, requireAdmin, requireUser, safeNext, sendLoginLink, signOut } from "@/lib/auth";
import { config } from "@/lib/config";
import { db, one, type Db } from "@/lib/db";
import { flushEmails, queueEmail } from "@/lib/email";
import * as flow from "@/lib/flow";
import { FlowError } from "@/lib/flow";
import { isEmail, isHttpsUrl, LANGUAGES, readAnswers, SKILLS, SOFTWARE } from "@/lib/intake";
import { isTimezone } from "@/lib/slots";
import { billingPortalUrl, checkoutUrl } from "@/lib/stripe";
import { PROVIDERS } from "@/lib/tools";
import { slugify, type Kind } from "@/lib/tools/types";

export type State = { error?: string; errors?: Record<string, string>; ok?: string; devUrl?: string };

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const int = (f: FormData, k: string) => {
  const n = Number(str(f, k));
  if (!Number.isSafeInteger(n)) throw new FlowError("Something was missing. Reload the page and try again.");
  return n;
};

/** Shows expected problems to the person and hides unexpected ones, after logging them. */
async function run(fn: () => Promise<State | void>): Promise<State> {
  try {
    return (await fn()) ?? {};
  } catch (e) {
    if (e instanceof FlowError) return { error: e.message };
    if (typeof (e as any)?.digest === "string" && (e as any).digest.startsWith("NEXT_")) throw e;
    console.error(e);
    return { error: "That didn't go through. Try again in a minute." };
  }
}

const settleLater = (id: number) => after(() => flow.settle(id).catch((e) => console.error(e)));

// ---------- Public ----------

export async function bookAction(_: State, f: FormData): Promise<State> {
  return run(async () => {
    if (str(f, "company_fax")) return { ok: "booked" }; // Hidden field: only bots fill it in.
    const { answers, errors } = readAnswers(f);
    const tz = str(f, "timezone");
    if (!str(f, "slot")) errors.slot = "Pick a time for your call.";
    if (Object.keys(errors).length) return { errors };
    const { id, devUrl } = await flow.book(answers, isTimezone(tz) ? tz : config.timezone, str(f, "slot"));
    settleLater(id);
    return { ok: "booked", devUrl };
  });
}

function readProfile(f: FormData) {
  const errors: Record<string, string> = {};
  const text = (k: string, max: number, required = true) => {
    const v = str(f, k);
    if (required && !v) errors[k] = "Fill this in to continue.";
    else if (v.length > max) errors[k] = `Keep this under ${max} characters.`;
    return v;
  };
  const many = (k: string, allowed: string[]) => {
    const v = [...new Set(f.getAll(k).map(String))].filter((x) => allowed.includes(x));
    if (!v.length) errors[k] = "Pick at least one.";
    return v;
  };
  const number = (k: string, min: number, max: number) => {
    const n = Number(str(f, k));
    if (!str(f, k) || !Number.isInteger(n) || n < min || n > max) errors[k] = `Enter a number from ${min} to ${max}.`;
    return n;
  };
  const link = (k: string) => {
    const v = str(f, k);
    if (v && !isHttpsUrl(v)) errors[k] = "Enter a full link starting with https://";
    return v || null;
  };
  const p = {
    name: text("name", 80), headline: text("headline", 100), bio: text("bio", 1500), timezone: str(f, "timezone"),
    skills: many("skills", SKILLS), tools: many("tools", SOFTWARE), languages: many("languages", LANGUAGES),
    hours: number("hours", 5, 60), years: number("years", 0, 50), photo: link("photo_url"), video: link("video_url"),
  };
  if (!isTimezone(p.timezone)) errors.timezone = "Pick your time zone.";
  return { p, errors };
}

export async function applyAction(_: State, f: FormData): Promise<State> {
  return run(async () => {
    if (str(f, "company_fax")) return { ok: "applied" };
    const { p, errors } = readProfile(f);
    const email = str(f, "email").toLowerCase();
    if (!isEmail(email)) errors.email = "Enter an email like name@example.com.";
    if (Object.keys(errors).length) return { errors };
    await db.tx(async (d: Db) => {
      const user = (await one(d, `insert into users (email, name) values ($1,$2) on conflict (email) do update set email = excluded.email returning id`, [email, p.name]))!;
      const base = slugify(p.name, 60) || "va";
      const taken = await one(d, `select 1 from vas where slug = $1`, [base]);
      const [made] = await d.query(
        `insert into vas (user_id, slug, name, headline, bio, skills, tools, languages, timezone, hours_per_week, years_experience, photo_url, video_url)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) on conflict (user_id) do nothing returning id`,
        [user.id, taken ? `${base}-${user.id}` : base, p.name, p.headline, p.bio, p.skills, p.tools, p.languages, p.timezone, p.hours, p.years, p.photo, p.video]);
      if (!made) throw new FlowError("There's already an application for this email. Sign in to edit your profile.");
      await queueEmail(d, { to: email, subject: "We have your application", body: [`Hi ${p.name},`, "Thanks for applying. We'll review your profile and email you when it's live."] });
      for (const to of config.adminEmails) await queueEmail(d, { to, subject: `New VA application: ${p.name}`, body: [p.headline], button: { label: "Review", url: `${config.appUrl}/admin/vas` } });
    });
    after(() => flushEmails().catch((e) => console.error(e)));
    return { ok: "applied" };
  });
}

export async function loginAction(_: State, f: FormData): Promise<State> {
  return run(async () => {
    const email = str(f, "email");
    if (!isEmail(email)) return { error: "Enter an email like name@company.com." };
    const { devUrl } = await sendLoginLink(email, safeNext(str(f, "next")));
    after(() => flushEmails().catch((e) => console.error(e)));
    return { ok: "sent", devUrl };
  });
}

export async function verifyAction(_: State, f: FormData): Promise<State> {
  return run(async () => {
    if (!(await consumeToken(str(f, "token")))) return { error: "This link has expired or was already used. Ask for a new one." };
    redirect(safeNext(str(f, "next")));
  });
}

export async function signOutAction() {
  await signOut();
  redirect("/");
}

// ---------- Client ----------

async function ownRequest(f: FormData): Promise<number> {
  const id = int(f, "request_id");
  const user = await requireUser(`/portal/${id}`);
  if (!(await one(db, `select 1 from requests where id = $1 and client_user_id = $2`, [id, user.id]))) throw new FlowError("We can't find that request.");
  return id;
}

const clientStep = async (f: FormData, fn: (id: number) => Promise<State | void>) =>
  run(async () => {
    const id = await ownRequest(f);
    const out = await fn(id);
    settleLater(id);
    revalidatePath(`/portal/${id}`);
    return out;
  });

export const rescheduleAction = async (_: State, f: FormData) =>
  clientStep(f, async (id) => {
    if (!str(f, "slot")) throw new FlowError("Pick a time first.");
    await flow.reschedule(id, str(f, "slot"), "client", str(f, "new_vas") === "1");
    return { ok: "Your call has moved. Check your email for the details." };
  });
export const cancelAction = async (_: State, f: FormData) => clientStep(f, (id) => flow.cancelRequest(id, "client"));
export const chooseAction = async (_: State, f: FormData) =>
  clientStep(f, async (id) => {
    if (str(f, "terms") !== "yes") throw new FlowError("Accept the service rules to continue.");
    await flow.chooseVa(id, int(f, "va_id"), "client");
  });
export const toolOwnerAction = async (_: State, f: FormData) =>
  clientStep(f, (id) => flow.chooseToolOwner(id, str(f, "kind") as Kind, str(f, "owner") === "agency" ? "agency" : "client"));
export const connectToolAction = async (_: State, f: FormData) => clientStep(f, (id) => flow.connectOwnTool(id, str(f, "kind") as Kind, str(f, "value")));

export async function payAction(_: State, f: FormData): Promise<State> {
  return run(async () => {
    const id = await ownRequest(f);
    const b = await one(db, `select * from billing where request_id = $1`, [id]);
    if (!b || b.status === "cancelled") throw new FlowError("There's nothing to pay on this account.");
    if (!config.stripeKey) throw new FlowError("Online payment isn't switched on yet. We'll send you an invoice.");
    redirect(b.stripe_subscription_id ? await billingPortalUrl(id) : await checkoutUrl(id));
  });
}

// ---------- VA ----------

export async function respondAction(_: State, f: FormData): Promise<State> {
  return run(async () => {
    const user = await requireUser("/va");
    const va = await one(db, `select id from vas where user_id = $1`, [user.id]);
    if (!va) throw new FlowError("This account has no VA profile.");
    const id = int(f, "request_id");
    await flow.vaRespond(id, va.id, str(f, "accept") === "yes");
    settleLater(id);
    revalidatePath("/va");
  });
}

export async function profileAction(_: State, f: FormData): Promise<State> {
  return run(async () => {
    const user = await requireUser("/va");
    const { p, errors } = readProfile(f);
    if (Object.keys(errors).length) return { errors };
    await db.query(
      `update vas set name=$2, headline=$3, bio=$4, skills=$5, tools=$6, languages=$7, timezone=$8, hours_per_week=$9, years_experience=$10, photo_url=$11, video_url=$12 where user_id = $1`,
      [user.id, p.name, p.headline, p.bio, p.skills, p.tools, p.languages, p.timezone, p.hours, p.years, p.photo, p.video]);
    revalidatePath("/va");
    return { ok: "Profile saved." };
  });
}

// ---------- Team ----------

const teamStep = async (id: number | null, fn: () => Promise<State | void | number>) =>
  run(async () => {
    await requireAdmin();
    const out = await fn();
    const target = typeof out === "number" ? out : id;
    if (target) settleLater(target);
    else after(() => flushEmails().catch((e) => console.error(e)));
    revalidatePath("/admin", "layout");
    return typeof out === "number" ? {} : out;
  });

export const swapAction = async (_: State, f: FormData) =>
  run(async () => {
    const id = int(f, "request_id");
    return teamStep(id, () => flow.swapCandidate(id, str(f, "remove") ? int(f, "remove") : null, str(f, "add") ? int(f, "add") : null));
  });
export const meetLinkAction = async (_: State, f: FormData) =>
  run(async () => { const id = int(f, "request_id"); return teamStep(id, () => flow.setMeetLink(id, str(f, "url"))); });
export const teamChooseAction = async (_: State, f: FormData) =>
  run(async () => { const id = int(f, "request_id"); return teamStep(id, () => flow.chooseVa(id, int(f, "va_id"), "team")); });
export const teamCancelAction = async (_: State, f: FormData) =>
  run(async () => { const id = int(f, "request_id"); return teamStep(id, () => flow.cancelRequest(id, "team")); });
export const completeTodoAction = async (_: State, f: FormData) =>
  teamStep(null, () => flow.completeTodo(int(f, "tool_id"), str(f, "value"), (k, u) => PROVIDERS[k].idFromUrl(u)));
export const retryToolAction = async (_: State, f: FormData) => teamStep(null, () => flow.retryTool(int(f, "tool_id")));

export const teamBillingAction = async (_: State, f: FormData) =>
  run(async () => {
    const id = int(f, "request_id");
    return teamStep(id, async () => {
      const b = await one(db, `select * from billing where request_id = $1`, [id]);
      switch (str(f, "do")) {
        case "paid":
        case "overdue":
          if (b?.stripe_subscription_id) throw new FlowError("Stripe manages this client's payments. Change it there.");
          return flow.applyBilling(id, str(f, "do") === "paid" ? "active" : "past_due", "team");
        case "lock": return flow.setManualLock(id, true);
        case "release": return flow.setManualLock(id, false);
        case "end": return flow.endService(id);
      }
    });
  });

export const vaAdminAction = async (_: State, f: FormData) =>
  teamStep(null, async () => {
    const id = int(f, "va_id");
    const status = str(f, "status");
    if (!["pending", "active", "paused", "rejected"].includes(status)) throw new FlowError("Pick a status.");
    const rate = str(f, "rate") ? Math.round(Number(str(f, "rate")) * 100) : null;
    if (rate !== null && !(rate > 0 && rate < 100000)) throw new FlowError("Enter an hourly rate like 14.50.");
    if (status === "active" && rate === null) throw new FlowError("Set the client's hourly rate before making this VA active.");
    await db.tx(async (d) => {
      const old = (await one(d, `select v.*, u.email from vas v join users u on u.id = v.user_id where v.id = $1 for update of v`, [id]))!;
      await d.query(`update vas set status = $2, hourly_rate_cents = $3 where id = $1`, [id, status, rate]);
      if (old.status === "pending" && status === "active") {
        await queueEmail(d, { to: old.email, subject: "Your profile is live", body: [`Hi ${old.name},`, "Clients can now see your profile, and we'll email you when you're matched for a call."], button: { label: "Open your dashboard", url: `${config.appUrl}/va` } });
      }
    });
    return { ok: "Saved." };
  });

export const partnerAction = async (_: State, f: FormData) =>
  teamStep(null, async () => {
    const url = str(f, "url");
    if (!isHttpsUrl(url)) throw new FlowError("Paste a full link starting with https://");
    await db.query(`update partners set url = $2, is_affiliate = $3 where slug = $1`, [str(f, "slug"), url, str(f, "is_affiliate") === "on"]);
    return { ok: "Saved." };
  });
