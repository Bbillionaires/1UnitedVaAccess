import { config } from "./config";
import { call } from "./http";
import type { Busy } from "./slots";

const API = "https://www.googleapis.com/calendar/v3";
let cached: { token: string; until: number } | undefined;

async function auth(): Promise<Record<string, string>> {
  const g = config.google!;
  if (!cached || cached.until < Date.now()) {
    const { body } = await call("Google sign-in", "https://oauth2.googleapis.com/token", {
      method: "POST",
      body: new URLSearchParams({ client_id: g.id, client_secret: g.secret, refresh_token: g.refresh, grant_type: "refresh_token" }),
    });
    cached = { token: body.access_token, until: Date.now() + (body.expires_in - 120) * 1000 };
  }
  return { Authorization: `Bearer ${cached.token}`, "Content-Type": "application/json" };
}

export async function busyTimes(from: Date, to: Date): Promise<Busy[]> {
  const id = config.google!.calendarId;
  const { body } = await call("Google Calendar", `${API}/freeBusy`, {
    method: "POST", headers: await auth(),
    body: JSON.stringify({ timeMin: from.toISOString(), timeMax: to.toISOString(), items: [{ id }] }),
  });
  const cal = Object.values<any>(body.calendars)[0];
  if (cal?.errors?.length) throw new Error(`Google Calendar: ${cal.errors[0].reason}`);
  return (cal?.busy ?? []).map((b: any) => ({ start: new Date(b.start), end: new Date(b.end) }));
}

const base = () => `${API}/calendars/${encodeURIComponent(config.google!.calendarId)}/events`;

/** Creates or updates the event under an id we choose, so a retry never makes a second one. */
export async function upsertEvent(e: {
  id: string; title: string; description: string; start: Date; end: Date; attendees: string[];
}): Promise<{ meetUrl: string | null }> {
  const headers = await auth();
  const common = {
    summary: e.title, description: e.description, status: "confirmed",
    start: { dateTime: e.start.toISOString() }, end: { dateTime: e.end.toISOString() },
    attendees: e.attendees.map((email) => ({ email })), guestsCanInviteOthers: false,
  };
  const qs = "conferenceDataVersion=1&sendUpdates=all";
  let { status, body } = await call("Google Calendar", `${base()}?${qs}`, {
    method: "POST", headers, ok: [409],
    body: JSON.stringify({
      ...common, id: e.id,
      conferenceData: { createRequest: { requestId: e.id, conferenceSolutionKey: { type: "hangoutsMeet" } } },
    }),
  });
  if (status === 409) ({ body } = await call("Google Calendar", `${base()}/${e.id}?${qs}`, { method: "PATCH", headers, body: JSON.stringify(common) }));
  return { meetUrl: body.hangoutLink ?? body.conferenceData?.entryPoints?.find((p: any) => p.entryPointType === "video")?.uri ?? null };
}

export async function deleteEvent(id: string): Promise<void> {
  await call("Google Calendar", `${base()}/${id}?sendUpdates=all`, { method: "DELETE", headers: await auth(), ok: [404, 410] });
}
