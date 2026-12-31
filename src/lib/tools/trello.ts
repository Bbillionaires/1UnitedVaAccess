import { config } from "../config";
import { call } from "../http";
import type { Provider } from "./types";

async function trello(method: string, path: string, query: Record<string, string> = {}, ok: number[] = []) {
  const { key, token } = config.trello!;
  const { body } = await call("Trello", `https://api.trello.com/1${path}?${new URLSearchParams(query)}`, {
    method, ok, headers: { Accept: "application/json", Authorization: `OAuth oauth_consumer_key="${key}", oauth_token="${token}"` },
  });
  return body;
}

export const trelloProvider: Provider = {
  configured: () => !!config.trello,

  async create(c, existingId, save) {
    let id = existingId;
    if (!id) {
      const board = await trello("POST", "/boards/", {
        name: `${c.business} + ${c.vaName}`, idOrganization: config.trello!.workspaceId,
        prefs_permissionLevel: "private", prefs_invitations: "admins", prefs_selfJoin: "false", defaultLists: "false",
      });
      id = board.id as string;
      await save(id);
    }
    // A retry picks up where the last attempt stopped.
    const lists: any[] = await trello("GET", `/boards/${id}/lists`);
    for (const name of ["To do", "Doing", "Waiting on client", "Done"]) {
      if (!lists.some((l) => l.name === name)) lists.push(await trello("POST", `/boards/${id}/lists`, { name, pos: "bottom" }));
    }
    const todo = lists.find((l) => l.name === "To do").id;
    const cards: any[] = await trello("GET", `/lists/${todo}/cards`);
    if (!cards.length) {
      const tasks = c.firstTasks.split(/\r?\n/).map((t) => t.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim()).filter(Boolean).slice(0, 10);
      for (const name of tasks) await trello("POST", `/cards`, { idList: todo, name: name.slice(0, 500), pos: "bottom" });
    }
    // Normal members, never admins: only our account can close or reopen the board.
    for (const email of [c.vaEmail, c.clientEmail]) await trello("PUT", `/boards/${id}/members`, { email, type: "normal" });
    const board = await trello("GET", `/boards/${id}`, { fields: "url" });
    return { url: board.url };
  },
  // Closing hides the board from everyone but keeps every card.
  lock: async (id) => void (await trello("PUT", `/boards/${id}`, { closed: "true" })),
  unlock: async (id) => void (await trello("PUT", `/boards/${id}`, { closed: "false" })),
  idFromUrl: (url) => url.match(/^https:\/\/trello\.com\/b\/([A-Za-z0-9]+)/)?.[1] ?? null,
};
