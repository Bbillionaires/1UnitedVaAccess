import { config } from "../config";
import { call } from "../http";

// Marks lines on our own phone platform, so a RingCentral id is never mistaken for one.
const PREFIX = "platform:";
export const onPlatform = (id: string | null | undefined): id is string => !!id?.startsWith(PREFIX);

async function api(method: string, path: string, body?: unknown) {
  const c = config.phonePlatform;
  if (!c) throw new Error("The phone platform is not connected");
  return (await call("Phone platform", `${c.url}/api/v1/accounts${path}`, {
    method, headers: { Authorization: `Bearer ${c.key}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined,
  })).body;
}
const strip = (id: string) => id.slice(PREFIX.length);

/** Returns the same account if this request already has one. */
export const openPhone = async (requestId: number, business: string): Promise<string> => PREFIX + (await api("POST", "", { ref: String(requestId), name: business })).id;
export const setPhoneLocked = async (id: string, locked: boolean): Promise<void> => void (await api("PATCH", `/${strip(id)}`, { locked }));

/** A private link that shows this phone to one person. Lasts a working day. */
export async function phoneLink(id: string, person: { email: string; name: string; role: "owner" | "agent" }): Promise<string> {
  return (await api("POST", `/${strip(id)}/sessions`, person)).url;
}
