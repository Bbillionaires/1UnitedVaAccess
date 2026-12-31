# 1United VA Access

Clients book a call, meet two matched virtual assistants, choose one, and get their tools set up, all on the site.

The process and the intake questions are in [docs/SOP.md](docs/SOP.md).

## Try it

```
npm install
ADMIN_EMAILS=you@example.com npm run dev
```

Open http://localhost:3000. It runs with a built-in database and six made-up VAs. Sign-in links show on the page instead of being emailed. Sign in as `you@example.com` for the team pages.

| Page | For |
| --- | --- |
| `/book` | Clients: intake form and call time |
| `/portal` | Clients: bios, choosing, payment, tools |
| `/apply`, `/va` | VAs: application, calls, clients, profile |
| `/admin` | Your team: what needs a person, clients, VAs, partner links, connections |

## Put it live

1. Create a Postgres database and set the variables in `.env.example`.
2. Run `npm run db:migrate`, now and after each update that adds a migration.
3. Deploy as a normal Next.js app (`npm run build`, `npm start`).
4. Have something request `/api/cron` every 10 minutes with the header `Authorization: Bearer <CRON_SECRET>`. This sends reminders, retries failures and locks overdue accounts. Vercel's free plan only runs daily jobs, so use a paid plan or another scheduler.

### Connections

Anything without keys becomes a manual step under "Needs you", so you can open before they're all in.

- **PayPal.** Keys from a live app on a PayPal business account. Clients approve once and PayPal charges them monthly. The scheduled run reads payments from PayPal, so there is no webhook to add.
- **Zelle and Cash App.** Offered for the first month only. You confirm the money arrived on the client's page, and they have a month to turn on PayPal.
- **Google.** An OAuth client with the Calendar API and the `https://www.googleapis.com/auth/calendar` scope, plus a refresh token for the account that hosts calls. Publish the OAuth app, because refresh tokens expire after 7 days in testing mode. Block holidays on that calendar and they won't be offered.
- **Slack.** A paid workspace. Bot scopes: `groups:write`, `chat:write`, `users:read`, `users:read.email`, `conversations.connect:write`. User scope: `groups:write`.
- **Trello.** A key and token from an account that administers the workspace. Free workspaces limit boards and collaborators.
- **One United Calls.** Our own phone system, kept in a separate project so it can be branded or sold on its own. Set its address and key and clients get a Phone tab here, where each one registers their own phone account. RingCentral isn't needed then.
- **RingCentral.** An app with JWT sign-in and the Edit Accounts permission, which RingCentral has to approve. Its API creates the user, but a person assigns the number.

## Code

| Where | What |
| --- | --- |
| `src/lib/intake.ts` | Every client question |
| `src/lib/matching.ts` | How VAs are scored |
| `src/lib/flow.ts` | Each step of the process |
| `src/lib/tools/` | Slack, Trello and phone: create, lock, unlock |
| `migrations/` | Database |

`npm test` runs the tests. Set `DATABASE_URL` to an empty test database to run them on real Postgres. They erase it.
