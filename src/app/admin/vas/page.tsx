import type { Metadata } from "next";
import { ActionForm } from "@/components/ActionForm";
import { Face } from "@/components/ui";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { vaAdminAction } from "../../actions";

export const metadata: Metadata = { title: "VAs" };

export default async function AdminVas() {
  await requireAdmin();
  const vas = await db.query(
    `select v.*, u.email, (select coalesce(sum(hours_per_week),0)::int from requests r where r.chosen_va_id = v.id and r.stage = 'hired') booked
     from vas v join users u on u.id = v.user_id order by (v.status = 'pending') desc, v.name`);
  return (
    <>
      <div className="stack"><h1>VAs</h1><p className="soft">A VA appears on the site and in matching once they're active and have a client rate.</p></div>
      {!vas.length && <p className="note">No VAs yet. Send them to <a href="/apply">the application page</a>.</p>}
      <div className="two">{vas.map((v) => (
        <div className={`card${v.status === "pending" ? " turn" : ""}`} key={v.id}>
          <div className="row" style={{ flexWrap: "nowrap" }}><Face va={v} /><div><h3>{v.name}</h3><p className="soft">{v.headline}</p></div></div>
          <p>{v.bio}</p>
          <p className="small soft">{v.email}. {v.skills.join(", ")}. {v.languages.join(", ")}. {v.timezone}. {v.booked} of {v.hours_per_week} hours booked.</p>
          {(v.photo_url || v.video_url) && <p className="row small">{v.photo_url && <a href={v.photo_url}>Photo</a>}{v.video_url && <a href={v.video_url}>Video</a>}</p>}
          <ActionForm className="inline-form" action={vaAdminAction} fields={{ va_id: v.id }} label="Save" kind="sm">
            <div className="field" style={{ flexBasis: "8rem" }}><label className="q" htmlFor={`r${v.id}`}>Client pays per hour ($)</label><input id={`r${v.id}`} name="rate" type="number" step="0.01" min="0.01" defaultValue={v.hourly_rate_cents ? v.hourly_rate_cents / 100 : ""} /></div>
            <div className="field" style={{ flexBasis: "8rem" }}><label className="q" htmlFor={`s${v.id}`}>Status</label><select id={`s${v.id}`} name="status" defaultValue={v.status}><option value="pending">In review</option><option value="active">Active</option><option value="paused">Paused</option><option value="rejected">Not accepted</option></select></div>
          </ActionForm>
        </div>))}</div>
    </>
  );
}
