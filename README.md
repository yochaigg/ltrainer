# Ltrainer

Private training-management app for one trainer (Montevideo). Runs 100% on Cloudflare:
a Worker (React Router, framework mode) + a D1 database + a Durable Object "clock" that runs the
background jobs every 15 minutes (no cron triggers: the free plan's 5 per account are used by other projects).
Clients don't install anything: they get WhatsApp messages and emails, and the few links (health form)
open in their phone's browser. No App Store / Play Store.
The admin lives at `/admin` and has its own login page (your email + a password only you know).

- Times are stored in UTC and shown in America/Montevideo. Weeks start Monday.
- Money is stored as integer cents (UYU).
- Admin UI is in English; everything clients see (health form, WhatsApp texts) is Spanish. All texts live in `app/lib/i18n.ts`.

---

## What you need on your Windows PC (once)

If PowerShell says "running scripts is disabled", run once:
`Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` (or type `npm.cmd` instead of `npm`).


1. **Node.js 22 LTS**: download from https://nodejs.org and install with the defaults.
2. **Git**: https://git-scm.com/download/win, install with the defaults.
3. A free **Cloudflare account**.

Open **PowerShell** and get the code (replace the URL with your GitHub repo):

```powershell
cd $HOME
git clone https://github.com/yochaigg/ltrainer.git
cd ltrainer
npm install
```

---

## Run it locally (on your PC)

```powershell
Copy-Item .dev.vars.example .dev.vars     # only the first time
npm run db:migrate:local                  # creates the local database
npm run db:seed                           # fake clients, products, schedule (optional)
npm run dev
```

Open http://localhost:5173/admin. Locally there is no login (`ENVIRONMENT=development` in `.dev.vars`).
After seeding, go to **Calendar → Generate next 8 weeks** to create the sessions.

Run the tests:

```powershell
npm test
```

---

## Put it online (first time)

### 1. Create the database and deploy, one command

```powershell
npm run setup:cloud
```

This opens the browser so you can log in to Cloudflare. It then creates the D1 database `ltrainer-db`,
saves its id in `wrangler.jsonc`, applies the migrations and deploys. At the end it prints your URL,
something like `https://ltrainer.<your-subdomain>.workers.dev`.

Then save the database id in git:

```powershell
git add wrangler.jsonc; git commit -m "Set D1 database id"; git push
```

At this point `/admin` shows a **Sign in** page that says the login isn't set up yet. That's expected.

### 2. Choose your login (email + password)

```powershell
npm run setup:login
```

It asks for your email and a password (at least 10 characters, typed twice; nothing shows while you type).
It stores three Worker secrets on Cloudflare (never in the project): your email, a scrambled hash of the
password (the password itself is never stored) and a random key that signs the login cookie.

Now open `https://ltrainer.<your-subdomain>.workers.dev/admin` on your phone and sign in.
You stay signed in for 30 days (renewed while you use the app). Tip: "Add to Home Screen" makes it feel like an app.

- **Sign out**: Settings → Sign out.
- **Forgot the password / want a new one**: run `npm run setup:login` again. That also signs out every device.
- After 5 wrong tries the login pauses for 15 minutes.
- Opening the site also starts the 15-minute background clock (Settings shows "Next" check).

### 3. Settings in the app

**Settings**: business name, late-cancel window (24h by default), no-show rule, free trial on/off,
bank details, automatic reminders. Leave "Public URL" empty unless you add a custom domain.

### 4. Email to clients (optional, recommended)

Reminders and messages can go out by email automatically. You need a domain of your own
(e.g. `tuestudio.uy`) whose DNS is on Cloudflare.

1. Cloudflare dashboard → your domain → **Email** → **Email Sending** (Cloudflare Email Service)
   → onboard the domain and let Cloudflare add the DNS records it asks for.
   (Cloudflare renames these menus from time to time; look for "Email Service" / "Email Sending".)
2. In `wrangler.jsonc`, remove the `//` in front of the three `"send_email"` lines.
3. Deploy: `npm run deploy`.
4. In the app: **Settings → Connections → Send from**: an address on that domain, e.g. `hola@tuestudio.uy`.
   Optionally **Replies go to** your Gmail. Save. Email shows **Connected**.

Until this is done everything still works: WhatsApp messages wait on **Today** for one tap each.

### 5. WhatsApp Business API (optional, later)

Without it, WhatsApp is tap-to-send (Ltrainer opens WhatsApp with the text ready). To make WhatsApp
reminders fully automatic you need a Meta WhatsApp Business account, a phone number for it, and
message templates approved by Meta (WhatsApp only lets a business start a chat with an approved template).
Template body variables, in order: `{{1}}` name, `{{2}}` class, `{{3}}` date, `{{4}}` time, `{{5}}` place
(renewal template: `{{1}}` name, `{{2}}` classes left). Then:

```powershell
npx wrangler secret put WHATSAPP_TOKEN
npx wrangler secret put WHATSAPP_PHONE_NUMBER_ID
```

and type the template names in **Settings → Connections → Approved template names**.

---

## Everyday commands

Deploy a new version after changes:

```powershell
git pull
npm install
npm run db:migrate:remote     # only applies migrations that are new; safe to run every time
npm run deploy
```

Apply migrations:

```powershell
npm run db:migrate:local      # your PC
npm run db:migrate:remote     # Cloudflare (type y to confirm)
```

New migrations go in `migrations/NNNN_name.sql` (plain SQL, never edit an applied one).

Change the login later: `npm run setup:login`. Other secrets: `npx wrangler secret put WHATSAPP_TOKEN`
(or `WHATSAPP_PHONE_NUMBER_ID`).

See logs: Cloudflare dashboard → Workers & Pages → ltrainer → **Logs**.

---

## How it works

| What | Where |
|---|---|
| Worker entry: login gate (deny by default) | `workers/app.ts` |
| Background clock (every 15 min + daily) | `workers/scheduler.ts`, `app/lib/schedule.ts` |
| Reminder timing rules (pure) | `app/lib/reminders.ts` |
| Reminder job, sending (email / WhatsApp API) | `app/lib/db/reminders.ts`, `app/lib/db/delivery.ts` |
| Email / WhatsApp API senders | `app/lib/email.ts`, `app/lib/whatsapp.ts` |
| Monthly report queries | `app/lib/db/reports.ts` |
| Login: password check, signed session cookie, CSRF guard | `app/lib/auth.server.ts`, `app/routes/login.tsx` |
| **Credit rules** (consume, refund, reservation, late cancel, trial) | `app/lib/credits.ts` |
| Weekly slots → sessions generator | `app/lib/generator.ts` |
| Timezone helpers | `app/lib/time.ts` |
| Promotions, pack dates | `app/lib/pricing.ts` |
| Typed SQL query layer (parameterized) | `app/lib/db/*` |
| Form validation (zod) | `app/lib/validation.ts` |
| All texts (EN admin / ES clients) | `app/lib/i18n.ts` |
| Routes | `app/routes.ts`, `app/routes/admin/*`, `app/routes/health-form.tsx` |

**Booking rules.** A client can only be booked with a paid credit that covers the session (right kind, valid
on that date, with sessions left after other upcoming bookings). The one exception is a client's
**first free trial class**. Credits are used when a booking is marked attended, no-show (setting), or
cancelled less than 24h before. Undoing a status gives the credit back. Every change to credits is
written to `credit_events`.

**Trial flow.** You book a first-timer into a class and it's marked *Free trial*. A health declaration is created
and you get a one-tap **WhatsApp** button with the signing link prefilled (Spanish). Today shows whether it's
signed. After the class, Today shows **Call after trial** until you tap *Called*.

**Messages.** Messages tab, or "Message participants" on a class, or "Send message" on a client.
Choose who: one class (optionally its waitlist), everyone training on a day, one client, all active clients,
a status (e.g. leads), clients with few classes left, or clients who haven't trained lately. Start from a
Spanish template (class cancelled, time changed, reminder, rain, holiday…) or write your own; `{nombre}`,
`{clase}`, `{fecha}`, `{hora}`, `{lugar}`, `{clases_restantes}`, `{negocio}` are filled in for each person.
Choose **WhatsApp**, **Email** or both. Email goes out by itself to everyone with an address. For
WhatsApp, tap **Send** per person: WhatsApp opens with the text ready, and Ltrainer records who got it.
Cancelling a class offers this automatically, pre-filled with "clase cancelada". A version addressed to
everyone ("¡Hola a todos!") is shown for pasting into a WhatsApp group. Everything is stored in
`notifications` / `notification_recipients`.

**Automatic reminders.** Every 15 minutes the Worker prepares, once per booking: a **day-before** reminder
(after 19:00 by default) and an **N-hours-before** reminder (2h by default, skipped if they booked inside
that window), plus once per pack a **"¿Renovamos?"** message when it has 2 or fewer classes left or ends
within 3 days (only 10:00–21:00, never with auto-renew). Clients with an email get it by email automatically.
WhatsApp goes automatically if the WhatsApp API is connected; otherwise clients without email show up on
**Today → Reminders to send** for one tap each (dropped once the class starts). All on/off and times in Settings.

**Renewals and payments.** Each pack is *paid* or *payment due* (untick "Paid now" when assigning).
**Renew** (on the pack, or one tap on Today's "few sessions left" / "expiring" alerts) creates the same plan
at today's price starting the day after the current one ends. **Auto-renew** does it by itself when a pack
is used up or ends, and marks the new one *payment due*. Today lists **Payment due** with a one-tap **Paid**.
A payment-due pack can be booked against (so fixed clients don't lose their spot); collect and tap Paid.

**Reports.** Products → Reports: per month, net income (paid minus refunds, vs last month), income by plan,
promo discounts, payment due, classes held, show-up rate, late cancels, group fill rate per time slot,
attendance by class type, clients who trained, new clients, and trial → pack conversion.

**Background jobs.** A Durable Object alarm (`workers/scheduler.ts`) wakes up every 15 minutes: it auto-renews,
prepares and sends reminders. Once a day, from 03:00 Montevideo, it also marks expired packs and creates sessions
for the next 8 weeks (idempotent: running it twice changes nothing). The clock starts itself on the first visit
after a deploy. **Settings → Automatic reminders** shows the last and next check and has a **Run now** button.
Calendar → *Generate next 8 weeks* generates sessions on demand.

**Later phases.** Payments (phase 3) will call `assignProduct()` in `app/lib/db/clientProducts.ts`,
which already records list price, paid price and promotion on each pack. The client app (phase 2) will
live at `/` and reuse `bookClient()` / `cancelBooking()` (a web page, not a store app).
