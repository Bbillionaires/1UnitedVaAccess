/**
 * The client intake form. This file is the single source for the questions:
 * the form, validation, matching and the admin view all read it.
 * The reasoning behind each question is in docs/SOP.md. Change them together.
 */
export const SKILLS = [
  "Inbox & calendar", "Customer support", "Cold calling", "Appointment setting", "Data entry", "Lead research",
  "Social media", "Bookkeeping", "E-commerce", "Real estate admin", "Project coordination", "Content & design",
];
export const SOFTWARE = [
  "Google Workspace", "Microsoft 365", "Slack", "Trello", "Asana", "HubSpot", "GoHighLevel", "Salesforce",
  "QuickBooks", "Shopify", "Canva", "RingCentral", "Zoom",
];
export const LANGUAGES = ["English", "Spanish", "French", "Portuguese", "Tagalog", "Arabic"];

type Option = { value: string; label: string; hint?: string };
export type Question = {
  id: string;
  label: string;
  hint?: string;
  required?: boolean;
} & (
  | { type: "text" | "email" | "url" | "long"; max?: number }
  | { type: "one"; options: Option[] }
  | { type: "many"; options: string[] }
);
export type Step = { title: string; intro: string; questions: Question[] };

const opts = (...values: string[]): Option[] => values.map((value) => ({ value, label: value }));

export const INTAKE: Step[] = [
  {
    title: "Your business",
    intro: "Who we'll be meeting and what you do.",
    questions: [
      { id: "name", label: "Your name", type: "text", required: true },
      { id: "email", label: "Work email", type: "email", required: true, hint: "Your sign-in link and call invite go here." },
      { id: "business_name", label: "Business name", type: "text", required: true },
      { id: "website", label: "Website", type: "url", hint: "Optional. Starts with https://" },
      { id: "business_about", label: "What does your business do?", type: "long", required: true, max: 1000, hint: "One or two sentences is plenty." },
    ],
  },
  {
    title: "The work",
    intro: "This is what we match on, so be specific.",
    questions: [
      { id: "skills", label: "What do you need help with?", type: "many", required: true, options: SKILLS },
      { id: "first_tasks", label: "What are the first three things you'd hand over?", type: "long", required: true, max: 2000, hint: "For example: answer new leads within 10 minutes, clear my inbox daily, update the CRM after each call." },
      { id: "software", label: "Which software will they work in?", type: "many", options: SOFTWARE },
      { id: "success", label: "In 30 days, how will you know it's working?", type: "long", max: 1000 },
    ],
  },
  {
    title: "Schedule and fit",
    intro: "Hours, start date and how you like to work.",
    questions: [
      { id: "hours", label: "Hours per week", type: "one", required: true, options: [
        { value: "10", label: "10 hours" }, { value: "20", label: "20 hours" }, { value: "30", label: "30 hours" }, { value: "40", label: "40 hours" },
      ] },
      { id: "start", label: "When do you want to start?", type: "one", required: true, options: opts("Right away", "Within two weeks", "Within a month", "Just exploring") },
      { id: "overlap", label: "Do they need to work your business hours?", type: "one", required: true, options: [
        { value: "full", label: "Yes, the whole time" }, { value: "some", label: "A few hours of overlap" }, { value: "none", label: "No, any time works" },
      ] },
      { id: "languages", label: "Languages they must speak", type: "many", required: true, options: LANGUAGES },
      { id: "past_va", label: "Have you worked with a VA before? What went well or badly?", type: "long", max: 1000 },
    ],
  },
  {
    title: "Your tools",
    intro: "Tools we set up are managed by us and come ready to use. Tools you set up belong to you.",
    questions: [
      { id: "slack", label: "Does your business use Slack today?", type: "one", required: true, hint: "You and your VA get a private Slack channel either way.", options: [
        { value: "paid", label: "Yes, on a paid plan" }, { value: "free", label: "Yes, on the free plan" }, { value: "no", label: "No" },
      ] },
      { id: "trello", label: "Should we create your Trello board?", type: "one", required: true, options: [
        { value: "agency", label: "Yes, create it for me" }, { value: "client", label: "No, I'll use my own" }, { value: "none", label: "I don't need a task board" },
      ] },
      { id: "phone", label: "Should we set up a phone line for your VA?", type: "one", required: true, options: [
        { value: "agency", label: "Yes, set it up for me" }, { value: "client", label: "No, I'll use my own" }, { value: "none", label: "No calls needed" },
      ] },
    ],
  },
];

export type Answers = Record<string, string | string[]>;
export const QUESTIONS = INTAKE.flatMap((s) => s.questions);

export const isEmail = (s: string) => s.length <= 254 && /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(s);
export const isHttpsUrl = (s: string) => {
  try {
    return s.length <= 500 && new URL(s).protocol === "https:";
  } catch {
    return false;
  }
};

export function readAnswers(form: FormData): { answers: Answers; errors: Record<string, string> } {
  const answers: Answers = {};
  const errors: Record<string, string> = {};
  for (const q of QUESTIONS) {
    if (q.type === "many") {
      const picked = form.getAll(q.id).map(String).filter((v) => q.options.includes(v));
      if (q.required && !picked.length) errors[q.id] = "Pick at least one.";
      answers[q.id] = [...new Set(picked)];
      continue;
    }
    const value = String(form.get(q.id) ?? "").trim();
    answers[q.id] = q.type === "email" ? value.toLowerCase() : value;
    if (!value) {
      if (q.required) errors[q.id] = q.type === "one" ? "Pick one." : "Fill this in to continue.";
    } else if (q.type === "one") {
      if (!q.options.some((o) => o.value === value)) errors[q.id] = "Pick one.";
    } else if (q.type === "email") {
      if (!isEmail(value)) errors[q.id] = "Enter an email like name@company.com.";
    } else if (q.type === "url") {
      if (!isHttpsUrl(value)) errors[q.id] = "Enter a full address starting with https://";
    } else if (value.length > (q.max ?? 200)) {
      errors[q.id] = `Keep this under ${q.max ?? 200} characters.`;
    }
  }
  return { answers, errors };
}

export function answerText(q: Question, answers: Answers): string {
  const v = answers[q.id];
  if (Array.isArray(v)) return v.join(", ");
  if (q.type === "one") return q.options.find((o) => o.value === v)?.label ?? "";
  return v ?? "";
}
