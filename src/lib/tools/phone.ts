import { config } from "../config";
import { call } from "../http";
import { onPlatform, openPhone, setPhoneLocked } from "./phone-platform";
import type { Provider } from "./types";

async function rc(method: string, path: string, body?: unknown) {
  const c = config.ringcentral!;
  const { body: t } = await call("RingCentral sign-in", `${c.server}/restapi/oauth/token`, {
    method: "POST",
    headers: { Authorization: `Basic ${Buffer.from(`${c.id}:${c.secret}`).toString("base64")}` },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: c.jwt }),
  });
  return (await call("RingCentral", `${c.server}/restapi/v1.0/account/~${path}`, {
    method, headers: { Authorization: `Bearer ${t.access_token}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  })).body;
}

export const phoneProvider: Provider = {
  configured: () => !!(config.phonePlatform || config.ringcentral),

  async create(c, existingId, save) {
    if (config.phonePlatform && (!existingId || onPlatform(existingId))) {
      await save(await openPhone(c.requestId, c.business));
      return { url: `${config.appUrl}/phone/${c.requestId}` };
    }
    let id = existingId;
    if (!id) {
      // Registered to an address we own (phones+12@...), so password resets come to us, not the VA or client.
      const [box, host] = config.ringcentral!.email.split("@");
      const ext = await rc("POST", "/extension", {
        type: "User", contact: { firstName: c.vaName.slice(0, 60), lastName: `for ${c.business}`.slice(0, 60), email: `${box}+${c.requestId}@${host}` },
      });
      id = String(ext.id);
      await save(id);
    }
    return { finish: `RingCentral user ${id} is created. In the RingCentral admin portal, assign it a number and give ${c.vaName} access. Then enter the number here.` };
  },
  lock: async (id) => onPlatform(id) ? setPhoneLocked(id, true) : void (await rc("PUT", `/extension/${id}`, { status: "Disabled" })),
  unlock: async (id) => onPlatform(id) ? setPhoneLocked(id, false) : void (await rc("PUT", `/extension/${id}`, { status: "Enabled" })),
  idFromUrl: () => null,
};
