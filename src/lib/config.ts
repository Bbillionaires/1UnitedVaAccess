const env = (k: string) => process.env[k]?.trim() || undefined;
const num = (k: string, fallback: number) => {
  const v = env(k);
  if (v === undefined) return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`${k} must be a number`);
  return n;
};

export const BRAND = "1United VA Access";

/** Read at call time so tests and redeploys see current values. */
export const config = {
  get appUrl() {
    const url = env("APP_URL");
    if (!url && process.env.NODE_ENV === "production") throw new Error("APP_URL is not set");
    return (url ?? "http://localhost:3000").replace(/\/$/, "");
  },
  get adminEmails() {
    return (env("ADMIN_EMAILS") ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  },
  get cronSecret() { return env("CRON_SECRET"); },
  get emailFrom() { return env("EMAIL_FROM"); },
  get resendKey() { return env("RESEND_API_KEY"); },

  // Intro calls
  get timezone() { return env("AGENCY_TIMEZONE") ?? "America/New_York"; },
  get callMinutes() { return num("CALL_MINUTES", 30); },
  get openHour() { return num("CALL_OPEN_HOUR", 9); },
  get closeHour() { return num("CALL_CLOSE_HOUR", 17); },
  get noticeHours() { return num("CALL_NOTICE_HOURS", 24); },
  get horizonDays() { return num("CALL_HORIZON_DAYS", 14); },

  // Money
  get graceDays() { return num("GRACE_DAYS", 5); },
  get paypal() {
    const id = env("PAYPAL_CLIENT_ID"), secret = env("PAYPAL_CLIENT_SECRET");
    return id && secret ? { id, secret, base: env("PAYPAL_API_BASE") ?? "https://api-m.paypal.com" } : undefined;
  },
  get zelle() { return env("ZELLE_TO"); },
  get cashapp() { const t = env("CASHAPP_TAG"); return t && `$${t.replace(/^\$/, "")}`; },

  get google() {
    const id = env("GOOGLE_CLIENT_ID"), secret = env("GOOGLE_CLIENT_SECRET"), refresh = env("GOOGLE_REFRESH_TOKEN");
    return id && secret && refresh ? { id, secret, refresh, calendarId: env("GOOGLE_CALENDAR_ID") ?? "primary" } : undefined;
  },
  get slack() {
    const bot = env("SLACK_BOT_TOKEN"), user = env("SLACK_USER_TOKEN");
    return bot && user ? { bot, user } : undefined;
  },
  get trello() {
    const key = env("TRELLO_API_KEY"), token = env("TRELLO_TOKEN"), workspaceId = env("TRELLO_WORKSPACE_ID");
    return key && token && workspaceId ? { key, token, workspaceId } : undefined;
  },
  /** Our own phone system, a separate product this site connects to. Used instead of RingCentral when set. */
  get phonePlatform() {
    const url = env("PHONE_PLATFORM_URL"), key = env("PHONE_PLATFORM_KEY");
    return url && key ? { url: url.replace(/\/$/, ""), key } : undefined;
  },
  get ringcentral() {
    const id = env("RINGCENTRAL_CLIENT_ID"), secret = env("RINGCENTRAL_CLIENT_SECRET"), jwt = env("RINGCENTRAL_JWT"),
      email = env("RINGCENTRAL_LINE_EMAIL");
    return id && secret && jwt && email
      ? { id, secret, jwt, email, server: env("RINGCENTRAL_SERVER") ?? "https://platform.ringcentral.com" }
      : undefined;
  },
};
