import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db, one } from "@/lib/db";

export default async function Account() {
  const user = await requireUser("/account");
  if (user.isAdmin) redirect("/admin");
  redirect((await one(db, `select 1 from vas where user_id = $1`, [user.id])) ? "/va" : "/portal");
}
