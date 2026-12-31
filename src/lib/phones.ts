import { db, type Row } from "./db";

/** Phones on our platform this person can open: their own business's, or their clients'. Paused ones still open, so 911 keeps working. */
export const phonesFor = (userId: number): Promise<Row[]> => db.query(
  `select r.id, r.business_name from tools t join requests r on r.id = t.request_id join vas v on v.id = r.chosen_va_id
   where t.kind = 'phone' and t.owner = 'agency' and t.external_id like 'platform:%' and r.stage = 'hired' and $1 in (r.client_user_id, v.user_id) order by r.business_name`, [userId]);
