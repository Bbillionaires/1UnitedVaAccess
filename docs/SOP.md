# How a client goes from first click to working with a VA

First draft, for you to change. The questions live in `src/lib/intake.ts`, so a change here needs the same change there.

## The process

| Step | Client | Happens by itself | Your team |
| --- | --- | --- | --- |
| 1. Book | Answers the questions and picks a time | Two VAs matched, calendar invite and Meet link sent, bios emailed | Steps in only if fewer than two VAs match |
| 2. Meet | Reads the bios and joins the call | VAs asked to confirm, anyone who can't come replaced, reminders sent | Hosts the call |
| 3. Choose | Picks a VA and accepts the service rules, or asks to meet two others | Slack channel created with the first tasks posted | Sends the Slack guest invite, unless the client is on paid Slack |
| 4. Pay | Starts the monthly plan with PayPal, or pays the first month by Zelle or Cash App | Trello board and phone created. Client registers with One United Calls, picks a number and adds money for calls | Confirms Zelle and Cash App payments |
| 5. Work | Uses the tools | Watches payments | Nothing |

## The questions

| Question | Why we ask |
| --- | --- |
| Name, email, business, website | Sign-in, invites, and research before the call |
| What does your business do? | VAs read it before the call |
| What do you need help with? | Biggest part of the match score (60 points) |
| First three things you'd hand over | Shown to VAs, then becomes the first Trello cards |
| Which software? | Match score (20 points) |
| In 30 days, how will you know it's working? | Posted in the Slack channel as the shared goal |
| Hours per week | Rules out VAs without the time, and sets the price |
| When do you want to start? | Tells you how urgent the client is |
| Do they need to work your hours? | Time zone fit (15 points) |
| Languages | Rules out VAs who don't speak them all |
| Worked with a VA before? | Shows what went wrong last time |
| Does your business use Slack? | Decides which kind of invite they get |
| Should we create your Trello board? | We own it, they own it, or none |
| Should we set up a phone line? | Same |

### To decide together

- Should we ask for a budget? It would let us match on price, but may put some people off.
- Is the skills list right for the clients you get?
- Do any clients handle health, card or legal data? If so, ask here, because it changes which tools and VAs they can use.

## When a client doesn't pay

1. A payment fails, or the first one isn't made. The client gets 5 days (`GRACE_DAYS`).
2. After that, tools you own lock: the Slack channel is archived, the Trello board is closed, the phone is paused and any live call ends. 911 still works.
3. When they pay, everything reopens. Nothing is deleted.

PayPal reports payments by itself. A first month paid by Zelle or Cash App lasts one month. We email the client 5 days before it ends to turn on PayPal, and it counts as unpaid if they don't.

You can also lock or release a client by hand on their page.

Tools the client owns can't be locked. There, your control is the VA's time.

Before using this with real clients, have a lawyer review the service rules page and your client contract. Cover late payment, access to the client's data while locked, and who keeps the phone number.

## Referral income

Checked December 2026. Confirm terms with each company before counting on them.

| Tool | Program | Next step |
| --- | --- | --- |
| [Quo](https://www.quo.com/partners) (phone, formerly OpenPhone) | 20% commission on referred customers. Doesn't allow cold calling, so don't send those clients | Apply |
| [Google Workspace](https://workspace.google.com/landing/partners/referral/) | $8 to $23 for each new US user | Join |
| [RingCentral](https://affiliates.ringcentral.com/) | Affiliate program lists $100 per RingEX line sold and $10 per free trial. Its rules say RingEX isn't for call center calling | Apply |
| Slack | Outside listings disagree on the rate | Ask Slack before relying on it |
| Trello | None found | Plain link |

Once you're in a program, paste your link under Team > Partner links and tick the commission box, which shows clients the notice.
