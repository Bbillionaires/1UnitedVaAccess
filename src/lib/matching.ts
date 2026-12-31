import type { Db } from "./db";
import type { Answers } from "./intake";
import { tzOffset } from "./slots";

export type VaRow = {
  id: number; user_id: number; slug: string; name: string; headline: string; bio: string; skills: string[]; tools: string[];
  languages: string[]; timezone: string; hours_per_week: number; years_experience: number; hourly_rate_cents: number | null;
  photo_url: string | null; video_url: string | null; status: string;
};

/** Null means the VA can't take this client. Otherwise higher is better. */
export function scoreVa(
  va: Pick<VaRow, "skills" | "tools" | "languages" | "timezone" | "hours_per_week" | "years_experience">,
  committedHours: number, answers: Answers, clientTimezone: string, at: Date,
): { score: number; reasons: string[] } | null {
  const free = va.hours_per_week - committedHours;
  const hours = Number(answers.hours);
  if (free < hours) return null;
  if (!(answers.languages as string[]).every((l) => va.languages.includes(l))) return null;

  const wanted = answers.skills as string[];
  const skills = wanted.filter((s) => va.skills.includes(s));
  if (!skills.length) return null;
  const software = ((answers.software as string[]) ?? []).filter((s) => va.tools.includes(s));

  const reasons = [`Does ${skills.join(", ")}`];
  let score = Math.round((skills.length / wanted.length) * 60);
  if (software.length) {
    score += Math.round((software.length / (answers.software as string[]).length) * 20);
    reasons.push(`Already uses ${software.join(", ")}`);
  }
  const raw = Math.abs(tzOffset(at, va.timezone) - tzOffset(at, clientTimezone)) / 3600_000;
  const gap = Math.min(raw, 24 - raw);
  if (gap <= 3) {
    if (answers.overlap !== "none") score += 15;
    reasons.push(gap < 1 ? "In your time zone" : `Within ${Math.ceil(gap)} ${gap > 1 ? "hours" : "hour"} of your time zone`);
  } else if (answers.overlap === "full") {
    score -= 10; // Many VAs work US hours from abroad, so this ranks lower rather than ruling them out.
  }
  score += Math.min(va.years_experience, 5);
  if (va.years_experience) reasons.push(`${va.years_experience} ${va.years_experience === 1 ? "year" : "years"} of experience`);
  return { score, reasons };
}

/** Adds the best free VAs until the request has two. Returns the ids it added. */
export async function fillCandidates(d: Db, requestId: number): Promise<number[]> {
  const [r] = await d.query(
    `select r.answers, r.client_timezone, m.starts_at, m.ends_at from requests r join meetings m on m.request_id = r.id where r.id = $1`, [requestId]);
  const [{ n }] = await d.query<{ n: number }>(
    `select count(*) n from candidates where request_id = $1 and status in ('invited','accepted')`, [requestId]);
  if (n >= 2) return [];
  const pool = await d.query<VaRow & { committed: number }>(
    `select v.*, coalesce((select sum(q.hours_per_week) from requests q where q.chosen_va_id = v.id and q.stage = 'hired'), 0)::int committed
     from vas v
     where v.status = 'active' and v.hourly_rate_cents is not null
       and not exists (select 1 from candidates c where c.request_id = $1 and c.va_id = v.id)
       and not exists (select 1 from candidates c join meetings m on m.request_id = c.request_id
         where c.va_id = v.id and c.status in ('invited','accepted') and m.status = 'scheduled'
           and m.starts_at < $3 and m.ends_at > $2)`, [requestId, r.starts_at, r.ends_at]);
  const ranked = pool
    .map((va) => ({ va, fit: scoreVa(va, va.committed, r.answers, r.client_timezone, r.starts_at) }))
    .filter((x) => x.fit)
    .sort((a, b) => b.fit!.score - a.fit!.score || a.va.id - b.va.id)
    .slice(0, 2 - n);
  for (const { va, fit } of ranked) {
    await d.query(`insert into candidates (request_id, va_id, score, reasons) values ($1,$2,$3,$4)`, [requestId, va.id, fit!.score, fit!.reasons]);
  }
  return ranked.map((x) => x.va.id);
}
