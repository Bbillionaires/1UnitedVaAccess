import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { config } from "./config";
import { db, one, type Db } from "./db";
import { queueEmail } from "./email";

const COOKIE = "session";
const DAYS = 30;
const hash = (t: string) => createHash("sha256").update(t).digest("hex");

export type User = { id: number; email: string; name: string; isAdmin: boolean };

export async function loginUrl(d: Db, userId: number, next: string, hours: number): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await d.query(`insert into login_tokens (token_hash, user_id, expires_at) values ($1,$2, now() + $3 * interval '1 hour')`, [hash(token), userId, hours]);
  return `${config.appUrl}/login/verify?token=${token}&next=${encodeURIComponent(next)}`;
}

/** Only ever a path on this site. */
export function safeNext(next: unknown): string {
  return typeof next === "string" && /^\/(?![/\\])[\w\-/?=&#%.]*$/.test(next) ? next : "/account";
}

/** Same outcome whether or not the address has an account, so it can't be used to look people up. */
export async function sendLoginLink(rawEmail: string, next: string): Promise<{ devUrl?: string }> {
  const email = rawEmail.trim().toLowerCase();
  if (config.adminEmails.includes(email)) await db.query(`insert into users (email) values ($1) on conflict do nothing`, [email]);
  const user = await one(db, `select id from users where email = $1`, [email]);
  if (!user) return {};
  const recent = (await one(db, `select count(*) n from login_tokens where user_id = $1 and created_at > now() - interval '1 hour'`, [user.id]))!;
  if (recent.n >= 6) return {};
  const url = await loginUrl(db, user.id, next, 1);
  await queueEmail(db, {
    to: email, subject: "Your sign-in link", body: ["Use this link to sign in. It works once and expires in an hour.", "If you didn't ask for it, you can ignore this email."],
    button: { label: "Sign in", url },
  });
  return process.env.NODE_ENV === "development" ? { devUrl: url } : {};
}

export async function consumeToken(token: string): Promise<boolean> {
  const [t] = await db.query(`update login_tokens set used_at = now() where token_hash = $1 and used_at is null and expires_at > now() returning user_id`, [hash(token)]);
  if (!t) return false;
  const session = randomBytes(32).toString("base64url");
  await db.query(`insert into sessions (token_hash, user_id, expires_at) values ($1,$2, now() + $3 * interval '1 day')`, [hash(session), t.user_id, DAYS]);
  (await cookies()).set(COOKIE, session, {
    httpOnly: true, sameSite: "lax", secure: config.appUrl.startsWith("https:"), path: "/", maxAge: DAYS * 86400,
  });
  return true;
}

export async function signOut() {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) await db.query(`delete from sessions where token_hash = $1`, [hash(token)]);
  jar.delete(COOKIE);
}

export async function currentUser(): Promise<User | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  const u = await one(db, `select u.* from sessions s join users u on u.id = s.user_id where s.token_hash = $1 and s.expires_at > now()`, [hash(token)]);
  return u ? { id: u.id, email: u.email, name: u.name, isAdmin: config.adminEmails.includes(u.email) } : null;
}

export async function requireUser(next: string): Promise<User> {
  return (await currentUser()) ?? redirect(`/login?next=${encodeURIComponent(next)}`);
}

export async function requireAdmin(): Promise<User> {
  const u = await requireUser("/admin");
  if (!u.isAdmin) redirect("/account");
  return u;
}
