export type Kind = "slack" | "trello" | "phone";
export const KIND_NAME: Record<Kind, string> = { slack: "Slack channel", trello: "Trello board", phone: "Phone line" };

export type Context = {
  requestId: number; business: string; clientName: string; clientEmail: string; clientSlack: string;
  vaName: string; vaEmail: string; firstTasks: string; success: string;
};
export type Created = {
  url?: string;
  /** Set when a person has to do one last thing. Says exactly what. */
  finish?: string;
};
export type Provider = {
  configured(): boolean;
  /** Call `save` with the outside id as soon as it exists, so a later failure can resume instead of duplicating. */
  create(c: Context, existingId: string | null, save: (id: string) => Promise<void>): Promise<Created>;
  lock(id: string): Promise<void>;
  unlock(id: string): Promise<void>;
  /** Works out the outside id from a link the team pasted in, so hand-made tools can still be locked. */
  idFromUrl(url: string): string | null;
};

export const slugify = (s: string, max: number) =>
  s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, max).replace(/-+$/, "");
