import type { Db } from "./db";

/** Made-up profiles for local development only. Never loaded in production. */
export async function seedSampleVas(d: Db): Promise<void> {
  if ((await d.query(`select 1 from vas limit 1`)).length) return;
  const rows: [string, string, string, string[], string[], string[], string, number, number, number][] = [
    ["Amara Osei", "Inbox, calendar and client follow-up", "Amara runs the day for owners who live in their inbox. She sets up simple rules, answers the routine mail and leaves you a short list each morning.", ["Inbox & calendar", "Customer support", "Project coordination"], ["Google Workspace", "Slack", "Trello", "Zoom"], ["English", "French"], "Africa/Accra", 40, 6, 1400],
    ["Marisol Reyes", "Appointment setter for home services and real estate", "Marisol calls new leads within minutes, books the visit and logs every call. She is comfortable with scripts and better without them.", ["Cold calling", "Appointment setting", "Lead research", "Real estate admin"], ["RingCentral", "HubSpot", "GoHighLevel", "Trello", "Slack"], ["English", "Spanish"], "America/Bogota", 40, 5, 1500],
    ["Jun Dela Cruz", "Real estate transaction and data support", "Jun keeps listings, documents and the CRM in step from offer to close. He works US hours from Cebu.", ["Real estate admin", "Data entry", "Lead research", "Inbox & calendar"], ["Google Workspace", "Trello", "Salesforce", "Slack"], ["English", "Tagalog"], "Asia/Manila", 40, 7, 1200],
    ["Priya Nair", "Bookkeeping and month-end close", "Priya reconciles weekly so month-end is quiet. She sends plain-language notes on anything that looks off.", ["Bookkeeping", "Data entry", "E-commerce"], ["QuickBooks", "Shopify", "Microsoft 365", "Asana"], ["English"], "Asia/Kolkata", 30, 9, 1800],
    ["Lena Kovacs", "Social media and content for small brands", "Lena plans the month, designs the posts and answers comments in your voice.", ["Social media", "Content & design", "Customer support"], ["Canva", "Trello", "Slack", "Google Workspace"], ["English"], "Europe/Budapest", 30, 4, 1600],
    ["Tomas Lima", "Store operations and customer support", "Tomas handles orders, returns and product updates, and spots the questions that keep coming back.", ["E-commerce", "Customer support", "Data entry", "Inbox & calendar"], ["Shopify", "Slack", "Asana", "Google Workspace"], ["English", "Portuguese", "Spanish"], "America/Sao_Paulo", 40, 3, 1300],
  ];
  for (const [name, headline, bio, skills, tools, languages, tz, hours, years, rate] of rows) {
    const slug = name.toLowerCase().replace(/ /g, "-");
    const [u] = await d.query(`insert into users (email, name) values ($1,$2) returning id`, [`${slug}@example.com`, name]);
    await d.query(
      `insert into vas (user_id, slug, name, headline, bio, skills, tools, languages, timezone, hours_per_week, years_experience, hourly_rate_cents, status)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'active')`, [u.id, slug, name, headline, bio, skills, tools, languages, tz, hours, years, rate]);
  }
}
