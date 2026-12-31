import type { Metadata } from "next";
import { config } from "@/lib/config";

export const metadata: Metadata = { title: "Service rules" };

export default function Terms() {
  const days = config.graceDays;
  return (
    <main className="wrap narrow stack-lg">
      <h1>Service rules</h1>
      <section className="stack"><h2>Paying for your VA</h2><p>Your plan is billed monthly. The price is your VA's hourly rate times your weekly hours, averaged over the year. Your first payment is due within {days} days of choosing your VA. You can pay the first month by Zelle or Cash App if we offer them. After that, PayPal charges you every month until you or we end it.</p></section>
      <section className="stack"><h2>Tools we manage</h2><p>Your Slack channel, and any Trello board or phone line we create, sit in our accounts. We give you and your VA access.</p>
        {config.phonePlatform && <p>Calls aren't part of your VA plan. Your phone is a separate account with One United Calls that you register for. You add money to your phone balance and calls are taken from it. When it runs out, calls stop until you add more, but 911 still works. 911 sends help to the address you give us, not to wherever your VA is. Your VA can see your phone balance so they can warn you when it's low.</p>}
        <p>If a payment fails or is late, we'll email you. If it's still unpaid after {days} days, access to the tools we manage pauses for you and your VA. We don't delete your work when that happens, and access comes back when your account is up to date.</p></section>
      <section className="stack"><h2>Tools you own</h2><p>Accounts you create are yours. We never lock you out of them, and you decide who has access.</p></section>
      <section className="stack"><h2>Your information</h2><p>Tasks, contacts and messages about your business belong to you. You can ask for a copy at any time, including while access is paused or after you leave.</p></section>
      <section className="stack"><h2>Partner links</h2><p>Some links to other companies' tools are referral links. We may earn a commission if you sign up. We mark those links, and you're free to use something else.</p></section>
    </main>
  );
}
