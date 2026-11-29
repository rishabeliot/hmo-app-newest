# HMO Event Platform

Browser-based ticketing platform for HMO live music events: email OTP login, event listing, Razorpay ticket purchase, QR tickets (including group passes) for venue entry, a public waitlist and a role-based staff portal for HMO admins, partners and door staff. Everything runs in the browser and is designed mobile-first.

The repo contains two apps:

- **Next.js frontend + admin console** — repo root (`app/`)
- **Express API** — `api/` (an npm workspace)

Architecture, security rules and known issues are documented in [`CLAUDE.md`](CLAUDE.md).

## Tech stack

| Layer | Technology |
|---|---|
| Frontend + admin | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS v4 |
| API | Express 4 + TypeScript (`tsx` in dev) |
| Database | PostgreSQL on Neon, Drizzle ORM |
| OTP store | Redis |
| Email | Resend |
| Payments | Razorpay |
| WhatsApp | WATI |
| Image uploads | Cloudinary |
| Analytics | Amplitude |

## Prerequisites

- Node.js and npm (npm 7+ for workspaces). No version is pinned; an LTS release is recommended.
- Redis, installed locally. On macOS: `brew install redis`.
- Access to the Neon project, and a connection string for a **development branch** (never production).
- A Resend API key. The API will not start without one.

## Setup

```bash
git clone <repo-url> hmo-app-newest
cd hmo-app-newest
git checkout dev

npm ci                    # installs root + api/ dependencies from the lockfile
cp .env.example .env      # then fill in values (see below)
```

## Environment variables

Use **one `.env` file at the repo root**. The API, Next.js and Drizzle Kit all read it; there is no `api/.env`. `.env.example` lists every variable with placeholders. Real `.env` files are git-ignored.

**Required to run locally:**

| Variable | Notes |
|---|---|
| `DATABASE_URL` | Neon **development branch** connection string |
| `RESEND_API_KEY` | Required for the API to start. Any non-empty value boots it; a real key is needed to receive OTP emails |
| `EMAIL_FROM` | `onboarding@resend.dev` works for testing (delivers only to the Resend account owner) |
| `JWT_SECRET` | 32+ random characters, e.g. `openssl rand -hex 32` |
| `QR_HMAC_SECRET` | 32+ random characters, different from `JWT_SECRET` |

**Optional** — the app runs without these; only the related feature is affected:

| Variable(s) | If unset |
|---|---|
| `PORT`, `CORS_ORIGIN` | `4000`, `http://localhost:3000` |
| `REDIS_HOST`, `REDIS_PORT` / `REDIS_URL` | `127.0.0.1:6379` |
| `API_URL`, `NEXT_PUBLIC_API_URL` | `http://localhost:4000` |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Real checkout unavailable. In development the ticket page offers a dev-confirm option that skips payment |
| `WATI_API_URL`, `WATI_API_TOKEN` | WhatsApp messages skipped |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Admin image upload unavailable |
| `ADMIN_APP_URL` | Login link in staff invitation emails falls back to `CORS_ORIGIN`, then `http://localhost:3000` |
| `NEXT_PUBLIC_AMPLITUDE_API_KEY` | Analytics disabled |

> ⚠️ **`/tickets/dev-confirm` bypasses payment.** It creates a confirmed ticket with a valid QR code without charging anything. It is for local development only and **must never be available in production**. Its only protection is that the API disables it when `NODE_ENV=production`. That setting has **not yet been verified** on the production deployment. See "Security and Technical Debt" in [`CLAUDE.md`](CLAUDE.md).

## Running locally

Start Redis as a background service (Homebrew):

```bash
brew services start redis     # starts Redis now and on login
brew services list            # check it shows "started"
```

Alternatively, run Redis in the foreground in its own terminal with `redis-server` instead of using `brew services`.

Then start the API and frontend, each in its own terminal:

```bash
npm run api:dev       # API      → http://localhost:4000
npm run dev           # Frontend → http://localhost:3000
```

Check that it's working:

```bash
curl http://localhost:4000/health    # {"status":"ok"}
curl http://localhost:4000/events    # event list (read-only when not logged in)
```

Logging in creates records in the database, so confirm `DATABASE_URL` points at your development branch before you log in.

To test on a phone on the same network: `npm run dev -- -H 0.0.0.0`, then open `http://<your-computer-ip>:3000`.

**Logging in without a real Resend key:** the OTP is saved to Redis before the email is sent, so you can read it with `redis-cli GET otp:<your-email>` (customer app) or `redis-cli GET staff_otp:<your-email>` (staff portal at `/admin/login`).

## Admin portal (`/admin`)

Three access levels. Full matrix and rules: "Staff roles and permissions" in [`CLAUDE.md`](CLAUDE.md).

| Role | Where it comes from | Gets |
|---|---|---|
| HMO Admin | `users.platform_role = 'hmo_admin'` (set by raw SQL only) | Everything, on every event |
| Partner | Invitation for one event | Read-only for that event: revenue and ticket cards, bookings with names and pass quantities only (no email, phone, DOB or payment details), export of those fields, scanner, invite/revoke bouncers |
| Bouncer | Invitation for one event | Scanner only: scan, admit, entry count, names-and-quantities list. Access ends automatically after the event |

Team members log in at `/admin/login` ("Team login") with an email OTP. This is a separate session (`hmo_staff_jwt`, 12 hours) from the customer login, and it never auto-allowlists the person for events.

### Trying each role locally

1. **HMO admin** — use an account that is already `hmo_admin` on your dev branch, or grant one on the **dev branch only**:
   `UPDATE users SET platform_role = 'hmo_admin' WHERE email = '<you>';` (setting `is_admin` no longer does anything).
   Log in at `http://localhost:3000/admin/login` and read the code with `redis-cli GET staff_otp:<you>`.
2. **Partner / bouncer** — open an event → **Role Access** tab → invite an address you control (any address works locally because the code is in Redis). Log in as that address in a private window.
3. **Tickets and group passes** — open an event → **Tickets & phases**: add a phase, then ticket options (set *People per pass* to 3 for a group pass). Then **Bookings → + Manual booking** (cash / UPI / complimentary) to issue a ticket. Scan its QR from `/tickets/<id>` or type the ticket ID into the scanner's manual box — you'll be asked how many people are entering.

The camera needs HTTPS outside `localhost`. On a phone over the LAN use the manual ticket-ID box, or an HTTPS tunnel.

## Database commands

The schema is defined in `lib/db/schema.ts`; migrations live in `infra/migrations/` (history repaired 2026-11-29 — see "Migrations" in [`CLAUDE.md`](CLAUDE.md)).

```bash
npm run db:studio     # browse the database in Drizzle Studio
npm run db:generate   # after editing schema.ts: writes a new SQL migration for review (offline)
npm run db:migrate    # applies pending migrations in one transaction — dev branch only, with approval
```

> ⚠️ **Never run `npm run db:push`.** It changes the database directly without a migration file. Confirm `DATABASE_URL` points at your development branch before `db:migrate`, and never point it at production.

## Creating and configuring events

**+ Add Event** creates a **draft** (hidden from customers) from just a title and date, then opens the event's tabs: Details (slug, status, featured, descriptions, times), Venue, Page content (lineup, things to know, FAQs, age limit, dress code, terms), Tickets & phases (sales window, capacity, few-left, phases and ticket options), Fees (convenience fee, GST, display mode, with a worked example), Media, After the event (Past Events sets), Bookings and Notify list. Set **Status → Published** to show it to customers.

> The customer website doesn't use phases, ticket options or fees yet (stage B). Until then the live checkout still sells one price per person through the allowlist. See "Ticketing" in [`CLAUDE.md`](CLAUDE.md).

## Tests

```bash
npm test --workspace=api        # API integration + migration tests
npm run typecheck --workspace=api
npm run lint && npm run build   # frontend
```

The API tests run the real Express app against a disposable in-process Postgres (PGlite), using the real migrations. They never touch Neon. They need local Redis (they use logical DB 15 and flush it) and send no email (Resend calls are intercepted). They cover role permissions, event isolation, staff invitations, revocation, expiry, forced logout, group-pass admission (including simultaneous scans) and migration safety.

## Project structure

```
app/                  Next.js pages and route handlers
  (auth)/             /login, /complete-profile
  (user)/             /events, /tickets, /bookings, /waitlist
  (admin)/admin/      Admin portal: login/, (console)/ pages, _components/
  api/                Route handlers: customer proxies, /api/admin/* catch-all proxy, staff auth, upload
  components/         Shared components
api/src/              Express API: app.ts, routes/, services/, middleware/, auth/ (tokens, permission matrix)
api/test/             API integration and migration tests
lib/db/               Drizzle schema and database client (used by the API)
infra/migrations/     Drizzle migration files
public/               Images and fonts
```

## External services

| Service | Used for | Env vars |
|---|---|---|
| Neon | PostgreSQL database | `DATABASE_URL` |
| Resend | Login codes and ticket emails | `RESEND_API_KEY`, `EMAIL_FROM` |
| Razorpay | Ticket payments | `RAZORPAY_*` |
| WATI | WhatsApp booking confirmations | `WATI_*` |
| Cloudinary | Admin image uploads | `CLOUDINARY_*` |
| Amplitude | Analytics | `NEXT_PUBLIC_AMPLITUDE_API_KEY` |
