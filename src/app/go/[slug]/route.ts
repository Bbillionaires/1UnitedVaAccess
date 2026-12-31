import { currentUser } from "@/lib/auth";
import { db, one } from "@/lib/db";

/** Partner links go through here so we can count clicks and change the link in one place. */
export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const partner = await one(db, `select * from partners where slug = $1`, [slug]);
  if (!partner) return new Response("Not found", { status: 404 });
  const asked = Number(new URL(req.url).searchParams.get("r"));
  const user = await currentUser();
  const r = user && Number.isSafeInteger(asked) ? await one(db, `select id from requests where id = $1 and client_user_id = $2`, [asked, user.id]) : undefined;
  await db.query(`insert into referral_clicks (partner_slug, request_id) values ($1,$2)`, [slug, r?.id ?? null]);
  return new Response(null, { status: 302, headers: { Location: partner.url, "Cache-Control": "no-store" } });
}
