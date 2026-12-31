import { db, one, type Db, type Row } from "../db";
import { queueEmail } from "../email";
import { config } from "../config";
import { phoneProvider } from "./phone";
import { slackProvider } from "./slack";
import { trelloProvider } from "./trello";
import { KIND_NAME, type Context, type Kind, type Provider } from "./types";

export const PROVIDERS: Record<Kind, Provider> = { slack: slackProvider, trello: trelloProvider, phone: phoneProvider };

export type Tool = {
  id: number; request_id: number; kind: Kind; owner: "agency" | "client"; status: string;
  todo: "create" | "finish" | "lock" | "unlock" | null; external_id: string | null; url: string | null; detail: string | null;
};

export async function log(d: Db, requestId: number, actor: string, message: string) {
  await d.query(`insert into events (request_id, actor, message) values ($1,$2,$3)`, [requestId, actor, message]);
}

/** Should this client's managed tools be paused right now? */
export function shouldLock(b: Row | undefined, now = new Date()): boolean {
  if (!b) return false;
  if (b.manual_lock || b.status === "cancelled") return true;
  return (b.status === "past_due" || b.status === "unpaid") && !!b.grace_until && new Date(b.grace_until) < now;
}

async function context(requestId: number): Promise<Context> {
  const r = (await one(db,
    `select r.*, u.name client_name, u.email client_email, v.name va_name, vu.email va_email
     from requests r join users u on u.id = r.client_user_id join vas v on v.id = r.chosen_va_id join users vu on vu.id = v.user_id
     where r.id = $1`, [requestId]))!;
  return {
    requestId, business: r.business_name, clientName: r.client_name, clientEmail: r.client_email, clientSlack: r.answers.slack,
    vaName: r.va_name, vaEmail: r.va_email, firstTasks: r.answers.first_tasks, success: r.answers.success ?? "",
  };
}

async function set(id: number, fields: Partial<Tool>) {
  const keys = Object.keys(fields);
  await db.query(`update tools set ${keys.map((k, i) => `${k} = $${i + 2}`).join(", ")}, updated_at = now() where id = $1`, [id, ...Object.values(fields)]);
}

async function provision(id: number) {
  // Claiming the row first means two overlapping runs can't both create it.
  const [tool] = await db.query<Tool>(
    `update tools set status = 'working', todo = null, updated_at = now()
     where id = $1 and owner = 'agency' and todo is null and status in ('pending','awaiting_payment') returning *`, [id]);
  if (!tool) return;
  const name = KIND_NAME[tool.kind];
  const p = PROVIDERS[tool.kind];
  if (!p.configured()) {
    await set(id, { status: "pending", todo: "create", detail: `${name}: create it by hand, then paste its ${tool.kind === "phone" ? "number" : "link"} here.` });
    return;
  }
  try {
    const made = await p.create(await context(tool.request_id), tool.external_id, (external_id) => set(id, { external_id }));
    const waiting = tool.kind === "phone" && !made.url; // RingCentral lines still need a number by hand
    await set(id, { status: waiting ? "pending" : "active", todo: made.finish ? "finish" : null, url: made.url ?? null, detail: made.finish ?? null });
    await log(db, tool.request_id, "system", `${name} created`);
  } catch (e) {
    await set(id, { status: "error", detail: (e as Error).message });
    await log(db, tool.request_id, "system", `${name} could not be created: ${(e as Error).message}`);
  }
}

async function setLock(tool: Tool, lock: boolean): Promise<boolean> {
  const want = lock ? "lock" : "unlock";
  const p = PROVIDERS[tool.kind];
  if (p.configured() && tool.external_id) {
    try {
      await (lock ? p.lock(tool.external_id) : p.unlock(tool.external_id));
      await set(tool.id, { status: lock ? "locked" : tool.kind === "phone" && !tool.url ? "pending" : "active", todo: tool.todo === "finish" ? "finish" : null, detail: tool.todo === "finish" ? tool.detail : null });
      await log(db, tool.request_id, "system", `${KIND_NAME[tool.kind]} ${lock ? "locked" : "unlocked"}`);
      return true;
    } catch (e) {
      // Stays on the team's list, and the next scheduled run tries again.
      await set(tool.id, { todo: want, detail: `Automatic ${want} failed: ${(e as Error).message}` });
      return false;
    }
  }
  if (tool.todo !== want) await set(tool.id, { todo: want, detail: lock ? "Remove access by hand, then mark it done." : "Give access back by hand, then mark it done." });
  return false;
}

/** Brings one client's tools in line with their billing. Safe to run any number of times. */
export async function reconcile(requestId: number): Promise<void> {
  const billing = await one(db, `select * from billing where request_id = $1`, [requestId]);
  if (!billing) return;
  await db.query(
    `update tools set status = 'error', detail = 'Setup stopped partway. Check whether it exists before retrying.', updated_at = now()
     where request_id = $1 and status = 'working' and updated_at < now() - interval '10 minutes'`, [requestId]);
  const lock = shouldLock(billing);
  const tools = await db.query<Tool>(`select * from tools where request_id = $1 and owner = 'agency' order by id`, [requestId]);
  let changed = false;
  for (const t of tools) {
    if (lock) {
      if (t.todo === "unlock") await set(t.id, { todo: null, detail: null });
      else if (t.status === "active" || (t.status === "pending" && t.external_id)) changed = (await setLock(t, true)) || changed;
    } else {
      if (t.todo === "lock") await set(t.id, { todo: null, detail: null });
      else if (t.status === "locked") changed = (await setLock(t, false)) || changed;
      else if (t.status === "pending" || (t.status === "awaiting_payment" && billing.status === "active")) await provision(t.id);
    }
  }
  if (changed) {
    const c = (await one(db, `select u.email from requests r join users u on u.id = r.client_user_id where r.id = $1`, [requestId]))!;
    await queueEmail(db, lock
      ? { requestId, to: c.email, subject: "Your VA tools are paused",
          body: ["We've paused the tools we manage for you. Nothing has been deleted, and everything comes back as you left it once your account is up to date."],
          button: { label: "Open your account", url: `${config.appUrl}/portal/${requestId}` } }
      : { requestId, to: c.email, subject: "Your VA tools are back on",
          body: ["Your account is up to date and the tools we manage for you are open again."],
          button: { label: "Open your account", url: `${config.appUrl}/portal/${requestId}` } });
  }
}
