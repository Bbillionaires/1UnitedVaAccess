import { timingSafeEqual } from "node:crypto";
import { config } from "@/lib/config";
import { runSchedule } from "@/lib/flow";

export const maxDuration = 300;

/** Call every 10 minutes or so, with "Authorization: Bearer <CRON_SECRET>". */
export async function GET(req: Request) {
  const given = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${config.cronSecret}`);
  if (!config.cronSecret || given.length !== want.length || !timingSafeEqual(given, want)) return new Response("Not allowed", { status: 401 });
  const result = await runSchedule();
  return Response.json(result, { status: result.failed ? 500 : 200 });
}
