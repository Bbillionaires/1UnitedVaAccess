import type { Metadata } from "next";
import { ActionForm } from "@/components/ActionForm";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { partnerAction } from "../../actions";

export const metadata: Metadata = { title: "Partner links" };

export default async function Partners() {
  await requireAdmin();
  const rows = await db.query(`select p.*, (select count(*) from referral_clicks c where c.partner_slug = p.slug) clicks, (select count(distinct request_id) from referral_clicks c where c.partner_slug = p.slug) clients from partners p order by name`);
  return (
    <>
      <div className="stack"><h1>Partner links</h1><p className="soft">Clients see these when they choose to pay for their own tools. Join each program, then replace the plain link with your referral link and tick the box. The box shows clients a commission notice, which US rules require.</p></div>
      <div className="two">{rows.map((p) => (
        <div className="card" key={p.slug}>
          <div className="row between"><h3>{p.name}</h3><span className="small soft">{p.clicks} clicks from {p.clients} clients</span></div>
          <p className="small">{p.note} {p.program_url && <a href={p.program_url} target="_blank" rel="noopener">Program page</a>}</p>
          <ActionForm action={partnerAction} fields={{ slug: p.slug }} label="Save" kind="sm">
            <div className="field"><label className="q" htmlFor={`u-${p.slug}`}>Link</label><input id={`u-${p.slug}`} name="url" type="url" required defaultValue={p.url} /></div>
            <label className="check"><input type="checkbox" name="is_affiliate" defaultChecked={p.is_affiliate} /><span>We earn a commission from this link</span></label>
          </ActionForm>
        </div>))}</div>
    </>
  );
}
