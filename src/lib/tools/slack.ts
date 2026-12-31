import { config } from "../config";
import { call } from "../http";
import { slugify, type Provider } from "./types";

async function slack(token: string, method: string, args: Record<string, unknown>, okErrors: string[] = []): Promise<any> {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(args)) params.set(k, typeof v === "string" ? v : JSON.stringify(v));
  const { body } = await call("Slack", `https://slack.com/api/${method}`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: params });
  if (!body.ok && !okErrors.includes(body.error)) throw new Error(`Slack ${method}: ${body.error}`);
  return body;
}

export const slackProvider: Provider = {
  configured: () => !!config.slack,

  async create(c, existingId, save) {
    const { bot, user } = config.slack!;
    let id = existingId;
    if (!id) {
      const made = await slack(bot, "conversations.create", { name: `va-${slugify(c.business, 50) || "client"}-${c.requestId}`, is_private: true });
      id = made.channel.id as string;
      await save(id);
    }
    // The manager must be a member: only their token can reopen the channel after a lock.
    const manager = await slack(user, "auth.test", {});
    await slack(bot, "conversations.invite", { channel: id, users: manager.user_id }, ["already_in_channel", "cant_invite_self"]);

    const left: string[] = [];
    const va = await slack(bot, "users.lookupByEmail", { email: c.vaEmail }, ["users_not_found"]);
    if (va.ok) await slack(bot, "conversations.invite", { channel: id, users: va.user.id }, ["already_in_channel"]);
    else left.push(`Add ${c.vaName} (${c.vaEmail}) to your Slack workspace, then to this channel.`);

    // Slack Connect channels need a paid plan on both sides, so everyone else joins as a guest.
    // Slack only lets a person send guest invites on non-Enterprise plans.
    const guest = `Invite ${c.clientName} (${c.clientEmail}) to this channel as a single-channel guest.`;
    if (c.clientSlack === "paid") {
      const r = await slack(bot, "conversations.inviteShared", { channel: id, emails: c.clientEmail },
        ["not_paid", "restricted_action", "already_in_channel", "connection_limit_exceeded", "connection_limit_exceeded_pending"]);
      if (r.error === "not_paid" || r.error === "restricted_action") left.push(guest);
    } else left.push(guest);

    if (!existingId) {
      await slack(bot, "chat.postMessage", {
        channel: id,
        text: `Welcome! This channel is for ${c.business} and ${c.vaName}.\n\n*First tasks*\n${c.firstTasks}${c.success ? `\n\n*What success looks like in 30 days*\n${c.success}` : ""}`,
      });
    }
    return { url: `https://slack.com/app_redirect?channel=${id}&team=${manager.team_id}`, finish: left.join(" ") || undefined };
  },
  async lock(id) {
    await slack(config.slack!.bot, "conversations.archive", { channel: id }, ["already_archived"]);
  },
  async unlock(id) {
    // Slack doesn't let bot tokens unarchive, so this one uses the manager's token.
    await slack(config.slack!.user, "conversations.unarchive", { channel: id }, ["not_archived"]);
    // Unarchiving adds the caller back but can leave the bot out.
    const me = await slack(config.slack!.bot, "auth.test", {});
    await slack(config.slack!.user, "conversations.invite", { channel: id, users: me.user_id }, ["already_in_channel"]);
  },
  idFromUrl: (url) => url.match(/[/=]([CG][A-Z0-9]{8,})/)?.[1] ?? null,
};
