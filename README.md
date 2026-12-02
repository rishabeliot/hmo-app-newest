# HMO Event Platform

Browser-based ticketing platform for HMO live music events: email OTP login, event listing, Razorpay ticket purchase, QR tickets for venue entry, a public waitlist and an admin console. Everything runs in the browser and is designed mobile-first.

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

**Logging in without a real Resend key:** the OTP is saved to Redis before the email is sent, so you can read it with `redis-cli GET otp:<your-email>`.

## Database commands

The schema is defined in `lib/db/schema.ts`.

```bash
npm run db:studio     # browse the database in Drizzle Studio
```

> ⚠️ **Do not run `npm run db:generate`, `db:migrate` or `db:push`.** The migration history in `infra/migrations/` is incomplete and has not been repaired yet. See "Migrations" in [`CLAUDE.md`](CLAUDE.md).

## Project structure

```
app/                  Next.js pages and route handlers
  (auth)/             /login, /complete-profile
  (user)/             /events, /tickets, /bookings, /waitlist
  (admin)/admin/      Admin console
  api/                Proxies to the Express API
  components/         Shared components
api/src/              Express API: routes/, services/, middleware/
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
