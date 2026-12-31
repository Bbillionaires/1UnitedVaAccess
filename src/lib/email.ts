import { BRAND, config } from "./config";
import { db, type Db } from "./db";
import { call } from "./http";

export const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

type Mail = {
  key?: string; requestId?: number; to: string; subject: string;
  /** Plain text paragraphs. Escaped here. */
  body: string[];
  /** Extra pre-escaped HTML, placed after the body. */
  html?: string;
  button?: { label: string; url: string };
  sendAfter?: Date;
};

export async function queueEmail(d: Db, m: Mail): Promise<void> {
  const html = `<div style="font-family:Helvetica,Arial,sans-serif;font-size:16px;line-height:1.55;color:#10243a;max-width:560px">
${m.body.map((p) => `<p>${esc(p)}</p>`).join("\n")}
${m.html ?? ""}
${m.button ? `<p style="margin:28px 0"><a href="${esc(m.button.url)}" style="background:#0b4f8a;color:#fff;padding:12px 20px;border-radius:6px;text-decoration:none;font-weight:bold">${esc(m.button.label)}</a></p>` : ""}
<p style="color:#52667a;font-size:14px">${BRAND}</p></div>`;
  await d.query(
    `insert into emails (dedupe_key, request_id, recipient, subject, html, send_after) values ($1,$2,$3,$4,$5,coalesce($6::timestamptz, now()))
     on conflict (dedupe_key) do nothing`,
    [m.key ?? null, m.requestId ?? null, m.to, m.subject.replace(/[\r\n]+/g, " "), html, m.sendAfter ?? null]);
}

export async function cancelScheduled(d: Db, requestId: number): Promise<void> {
  await d.query(`update emails set status = 'cancelled', updated_at = now() where request_id = $1 and status = 'queued' and attempts = 0 and send_after > now()`, [requestId]);
}

export async function flushEmails(): Promise<void> {
  const key = config.resendKey, from = config.emailFrom;
  if (!key || !from) return;
  await db.query(`update emails set status = 'queued' where status = 'sending' and updated_at < now() - interval '10 minutes'`);
  // A reminder for something long past is worse than none.
  await db.query(`update emails set status = 'cancelled', updated_at = now() where status = 'queued' and send_after < now() - interval '2 days'`);
  const batch = await db.query(
    `update emails set status = 'sending', attempts = attempts + 1, updated_at = now()
     where id in (select id from emails where status = 'queued' and send_after <= now() order by send_after limit 25 for update skip locked)
     returning *`);
  for (const e of batch) {
    try {
      await call("Resend", "https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": `va-email-${e.id}-${+new Date(e.created_at)}` },
        body: JSON.stringify({ from, to: [e.recipient], subject: e.subject, html: e.html }),
      });
      // Sign-in links live in the body, so don't keep it once it's delivered.
      await db.query(`update emails set status = 'sent', html = '', error = null, updated_at = now() where id = $1`, [e.id]);
    } catch (err) {
      await db.query(
        `update emails set status = case when attempts >= 5 then 'failed' else 'queued' end, error = $2,
           send_after = now() + attempts * interval '5 minutes', updated_at = now() where id = $1`, [e.id, String((err as Error).message)]);
    }
  }
}
