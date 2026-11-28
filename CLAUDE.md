# HMO Event Platform — CLAUDE.md

## Project Overview

Browser-based ticketing platform for live music events. Handles email OTP auth, event discovery, Razorpay payments, QR-based venue entry, a public waitlist and an admin console. All user-facing and admin flows run in the browser via Next.js — no native app.

**The codebase is the source of truth.** If this file disagrees with the code, trust the code and flag the discrepancy. Do not describe a feature or security control as implemented unless you have confirmed it in code.

---

## Architecture

```
Browser ──► Next.js (repo root, port 3000)
              │  app/api/* route handlers read the httpOnly `hmo_jwt` cookie
              │  and forward it to Express as `Authorization: Bearer <jwt>`
              ▼
            Express API (api/, port 4000) ──► Neon Postgres (Drizzle, lib/db)
              │                            └► Redis (OTP + OTP rate limit only)
              └► Resend · Razorpay · WATI
```

- Only the Express API imports `lib/db`. Next.js does not query the database. Exception: `app/api/admin/upload` calls Cloudinary directly.
- `middleware.ts` only checks whether the `hmo_jwt` cookie **exists** (redirects for `/admin`, `/tickets`, `/bookings`, `/login`). It does not verify the JWT or `is_admin`. Authorization is enforced in Express (`requireAuth`, `guardAdmin`, owner checks). `/admin/login` also calls `/auth/me` and rejects non-admins in the UI.
- Express is an npm workspace (`api/`, package `@hmo/api`) and imports the shared schema by relative path (`../../../lib/db`).

## Tech Stack

| Layer | Technology |
|---|---|
| User web app + admin console | Next.js 16.1.6 (App Router), React 19, TypeScript, Tailwind CSS v4, Framer Motion |
| API | Express 4 + TypeScript (`tsx` dev, `tsup` build) in `api/` |
| Database | PostgreSQL on Neon + Drizzle ORM (`postgres` driver) |
| OTP store / rate limit | Redis (`ioredis`) |
| Email | Resend (OTP; ticket confirmation with QR attachment) |
| Payments | Razorpay |
| WhatsApp | WATI (template message) |
| QR | `qrcode` (API, generation) · `html5-qrcode` (admin scanner) |
| Image upload | Cloudinary (admin) |
| Analytics | Amplitude (browser + session replay) |
| Deployment config | `netlify.toml` (Next.js) · `railway.json` (API) |

---

## Repository Structure

```
hmo-app-newest/
  app/
    page.tsx         # Splash
    (auth)/          # /login, /complete-profile
    (user)/          # /events, /events/[id]/ticket, /events/[id]/welcome, /tickets/[id], /bookings, /waitlist
    (admin)/admin/   # /admin/login, /admin/events, /admin/events/new, /admin/events/[id] (incl. Scan Mode)
    api/             # Next.js route handlers → proxy to Express
    components/      # AmplitudeProvider, AuthBottomSheet, Toast
  middleware.ts      # Cookie-presence redirects only
  api/
    src/
      index.ts       # Express app + route mounting
      routes/        # auth, profile, events, tickets, webhooks, admin, waitlist, qr
      services/      # mailer (Resend), otp, redis, whatsapp (WATI)
      middleware/    # auth.ts — requireAuth / optionalAuth
  lib/
    db/              # schema.ts, schema.types.ts, index.ts (Drizzle client)
    analytics.ts     # Amplitude track/identify
    terms.ts         # Booking T&Cs copy
  infra/
    migrations/      # Drizzle output dir — history incomplete, see "Migrations"
  public/            # Static assets (images, fonts)
```

---

## Database

### Neon

| | |
|---|---|
| Project | `hmo-app-new` |
| Branches | `production` (default) · `utkarsh-dev` (child of `production`) |
| **Expected local development branch** | **`utkarsh-dev` — branch ID `br-divine-wind-ahmrj9u4`** |

Local `.env` must point at `utkarsh-dev`. Never point a local environment at `production`. To confirm the target without exposing credentials, run inside a read-only transaction:

```sql
SELECT current_setting('neon.branch_id', true);  -- expect br-divine-wind-ahmrj9u4
```

### Neon MCP

A Neon MCP server named `neon` is configured for this repository (HTTP, `mcp.neon.tech`).

| | |
|---|---|
| Project | `hmo-app-new` — project ID `cold-silence-33554324` |
| Development branch | `utkarsh-dev` — branch ID `br-divine-wind-ahmrj9u4` |
| Default branch | `production` — **never rely on it** |
| Configured access | `readonly=true`, tool categories `querying` and `schema` |

How each fact is known:

| Fact | Source |
|---|---|
| Access mode `readonly=true`; categories `querying` and `schema` | **Reported by the MCP server.** A fresh Claude Code session loaded **nine** Neon MCP tools, and the server reported read-only mode with these two categories. This matches the MCP configuration's `readonly` and `category` URL parameters. It is what the server reports about itself, not an independent test of its permissions |
| Project ID `cold-silence-33554324` | **Verified independently**: Postgres setting `neon.project_id` over the app's `DATABASE_URL` (read-only transaction), the Neon console, and the MCP configuration's `projectId` parameter |
| Development branch `utkarsh-dev` = `br-divine-wind-ahmrj9u4` | **Verified independently**: Postgres setting `neon.branch_id` over the app's `DATABASE_URL` returned `br-divine-wind-ahmrj9u4`, and the Neon console shows that ID belongs to `utkarsh-dev` (child of `production`) |

If a future session lists write, branch-management or project-management tools, or a tool count or category set different from the above, treat the connection as **not** read-only and stop until it has been reviewed.

Rules for every MCP session:
- **Every MCP tool call that accepts a branch ID MUST explicitly pass `br-divine-wind-ahmrj9u4`.** Never omit it, because the default branch is `production`.
- Never rely on the default branch, which is `production`.
- Never access customer personal data unnecessarily (emails, phones, names, DOB, IG handles). Prefer schema metadata, counts and `LIMIT 0` checks.
- Do not use MCP to write data, run migrations, change the schema, or create or delete branches.

### Schema (from `lib/db/schema.ts`; table and column counts verified on `utkarsh-dev` 2026-11-26)

All timestamps are `timestamptz`. All money values are **in paise (INR × 100)**.

#### users (8 columns)
| Field | Type | Notes |
|---|---|---|
| id | UUID PK | `defaultRandom()` |
| email | VARCHAR(150) UNIQUE NOT NULL | Primary identifier for OTP auth; row created on first `verify-otp` |
| name | VARCHAR(100) NULL | `NULL` ⇒ `is_new_user: true` on login |
| ig_handle | VARCHAR(80) NULL | |
| phone_number | VARCHAR(20) NULL | Collected at profile completion |
| date_of_birth | DATE NULL | |
| is_admin | BOOLEAN NOT NULL DEFAULT false | **DB-only — no UI endpoint** |
| created_at | TIMESTAMPTZ NOT NULL DEFAULT now() | |

#### events (22 columns)
| Field | Type | Notes |
|---|---|---|
| id | UUID PK | |
| title | VARCHAR(200) NOT NULL | |
| description | TEXT | |
| event_date | TIMESTAMPTZ NOT NULL | |
| venue | VARCHAR(200) | |
| location | VARCHAR(200) | |
| time_display | VARCHAR(50) | Display string for time |
| background_image_url | TEXT | Hero card visual |
| greeting_image_url, checkout_image_url, confirmation_image_url, ticket_visual_url | TEXT | Per-screen visuals |
| youtube_url | TEXT | Past events — full set link (may be NULL) |
| maps_url | TEXT | Included in confirmation email |
| razorpay_item_id | VARCHAR(100) | |
| is_ticketing_closed | BOOLEAN NOT NULL DEFAULT false | |
| is_upcoming | BOOLEAN NOT NULL DEFAULT false | **Drives upcoming vs past** (not `event_date`); API returns the first `is_upcoming` event as `upcoming` |
| waitlisting_enabled | BOOLEAN NOT NULL DEFAULT true | `false` ⇒ any logged-in user is auto-allowlisted |
| default_ticket_price | INTEGER NOT NULL DEFAULT 175000 | Paise; copied into `event_allowlist.ticket_price` |
| capacity | INTEGER NULL | |
| pricing_info | TEXT | |
| created_at | TIMESTAMPTZ NOT NULL | |

#### event_allowlist (5 columns) — PK (event_id, user_id)
| Field | Type | Notes |
|---|---|---|
| event_id | UUID FK → events | |
| user_id | UUID FK → users | |
| ticket_price | INTEGER NOT NULL | Paise. **This is the amount charged** — per user |
| payment_mode | VARCHAR(20) NOT NULL | `razorpay` · `cash_*` (plain string, not an enum) |
| booking_status | VARCHAR(20) NOT NULL DEFAULT `invited` | `invited` → `Booked` (capital B; plain string) |

#### tickets (9 columns)
| Field | Type | Notes |
|---|---|---|
| id | UUID PK | Also the Ticket ID |
| event_id | UUID FK NOT NULL | |
| user_id | UUID FK NOT NULL | |
| booking_status | ENUM `booking_status` NOT NULL | `pending` · `confirmed` · `cancelled` |
| razorpay_order_id | VARCHAR(100) | |
| razorpay_payment_id | VARCHAR(100) | |
| qr_code_token | TEXT UNIQUE | Signed JWT (see QR Token Design) |
| entry_status | ENUM `entry_status` NOT NULL DEFAULT `not_entered` | `not_entered` · `admitted` |
| created_at | TIMESTAMPTZ NOT NULL | |

There is **no `payment_mode` on `tickets`** — it lives on `event_allowlist`. A `pending` ticket row is created at order creation, before payment.

#### waitlist (8 columns)
| Field | Type | Notes |
|---|---|---|
| id | UUID PK | |
| event_id | UUID FK NULL | NULL = general waitlist |
| name | VARCHAR(100) NOT NULL | |
| email | VARCHAR(150) NULL | Required by `POST /waitlist`; used to link to a user on promote |
| phone_number | VARCHAR(20) NULL | |
| ig_handle | VARCHAR(80) NULL | Used for duplicate detection (case/`@`-insensitive) |
| added_to_event | BOOLEAN NOT NULL DEFAULT false | Flipped on admin promote |
| created_at | TIMESTAMPTZ NOT NULL | |

### Migrations — ⚠️ history is broken; do not run migration commands

**`npm run db:generate`, `npm run db:migrate` and `npm run db:push` must not be run until the migration history has been reviewed and repaired.** This applies to every branch, not just production.

Current state of `infra/migrations/`:

| File | State |
|---|---|
| `meta/_journal.json` | Lists one migration, `0000_brave_klaw` |
| `0000_brave_klaw.sql` | **Missing from the repo** (never committed — see `*.sql` below) |
| `meta/0000_snapshot.json` | Stale: lacks columns that exist in the DB (e.g. `waitlisting_enabled`, `ticket_visual_url`, `pricing_info`) and still defines a `payment_mode` enum that `schema.ts` no longer has |
| `010_events_waitlisting_config.sql` | Hand-written; not in the Drizzle journal, so Drizzle will never apply or track it |

What each command would do today:
- `db:generate` diffs `schema.ts` against the stale snapshot and would emit a migration re-adding columns that already exist.
- `db:migrate` cannot rebuild the schema (the `0000` SQL is missing) and does not know about `010`.
- `db:push` diffs `schema.ts` directly against the live DB and applies changes immediately, with no migration file or review trail. `strict: true` prompts before applying, but any accepted change is irreversible.

`npm run db:studio` is safe for browsing; it only writes if you edit data in the UI.

### The `*.sql` gitignore rule

`.gitignore` contains:

```
# DB dumps — never commit
*.sql
```

It was added in the initial app commit (`a60da78`) to keep database dumps out of Git. Because the pattern is unanchored, it also matches **every Drizzle migration file** (`infra/migrations/*.sql`). Effects:

- `drizzle-kit generate` writes `.sql` files that Git silently ignores, while the `meta/` journal and snapshot files are tracked. This is consistent with how `0000_brave_klaw.sql` ended up missing while its journal entry was committed.
- `010_events_waitlisting_config.sql` is tracked only because it was force-added after the rule existed. Already-tracked files stay tracked, so future edits to it are committed normally.
- Any new migration must be force-added (`git add -f`) until the rule is changed.

The rule has **not** been changed. Options when the migration history is repaired: add a negation (`!infra/migrations/*.sql`), or narrow the dump rule (e.g. a dedicated `dumps/` directory). Keep the protection against committing dumps either way.

---

## API Endpoints (Express, `api/src/routes/`)

### Health
```
GET  /health                 # {"status":"ok"} — no DB access
```

### Auth / profile
```
POST /auth/send-otp          # email → OTP via Resend (rate-limited: 3/email/10min)
POST /auth/verify-otp        # OTP → JWT + is_new_user. Creates user row if missing; auto-allowlists open events
GET  /auth/me                # Current user (incl. isAdmin)
POST /auth/complete-profile  # Save name + phone + dob (requireAuth)
```

### Events
```
GET  /events                 # optionalAuth → { upcoming, past }
                             # Anonymous: read-only. Authenticated: may INSERT event_allowlist rows.
```

### Tickets & payments
```
POST /tickets/create-order   # Requires allowlist row; amount = event_allowlist.ticket_price; inserts pending ticket
POST /tickets/confirm        # Verify Razorpay HMAC → confirm ticket → QR → email + WhatsApp
POST /tickets/dev-confirm    # BYPASSES PAYMENT. Disabled only when NODE_ENV === 'production' (404); see tech debt #11
GET  /tickets                # Current user's tickets
GET  /tickets/:id            # Owner or admin
GET  /tickets/:id/qr         # QR PNG — owner or admin
POST /tickets/:id/admit      # Admin. 409 if already admitted
POST /webhooks/razorpay      # Backup path; verifies webhook HMAC; handles payment.captured only
```

### QR helpers (no auth — see Security and Technical Debt)
```
GET  /qr-image/:token        # Renders a QR PNG for any token string
GET  /qr/:ticket_id          # Returns the ticket's qr_code_token if confirmed
```

### Admin (every route `requireAuth` + `guardAdmin`)
```
GET   /admin/events
POST  /admin/events                                   # Create event
GET   /admin/events/:id
GET   /admin/events/:id/stats                         # Booked count, revenue by payment mode
GET   /admin/events/:id/attendees
POST  /admin/events/:id/attendees                     # Add existing user (by email) to allowlist
GET   /admin/events/:id/attendees/export              # CSV
PATCH /admin/events/:id/attendees/:userId/payment-mode
PATCH /admin/events/:id/attendees/:userId/ticket-price
PATCH /admin/events/:id/close-ticketing
PATCH /admin/events/:id/toggle-waitlisting
GET   /admin/events/:id/waitlist
POST  /admin/waitlist/:id/promote                     # Waitlist email must match an existing user
POST  /admin/tickets/:id/force-confirm
```

### Waitlist (public — no auth)
```
POST /waitlist               # name + email (+ ig_handle, event_id) → insert waitlist row
```

Next.js mirrors these under `app/api/*` as thin proxies.

---

## Environment Variables

**Single file: `.env` at the repo root.** Read by the API (`tsx watch --env-file=../.env`), Next.js (automatic) and Drizzle Kit. Template: `.env.example` (placeholders only). `.gitignore` ignores `.env*` except `.env.example`. There is no `api/.env`.

| Variable | Used by | Required? |
|---|---|---|
| `DATABASE_URL` | API, Drizzle Kit | Yes — `utkarsh-dev` branch locally |
| `RESEND_API_KEY` | API | **Yes, at startup** — `new Resend()` throws on import if empty |
| `EMAIL_FROM` | API | For sending any email |
| `JWT_SECRET` | API | For login / any authed route |
| `QR_HMAC_SECRET` | API | For ticket confirmation / QR |
| `REDIS_URL` | API | Optional; if set, overrides host/port and connects eagerly |
| `REDIS_HOST` / `REDIS_PORT` | API | Default `127.0.0.1` / `6379` (lazy connect) |
| `PORT` | API | Default `4000` |
| `CORS_ORIGIN` | API | Default `http://localhost:3000` |
| `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` | API | Real checkout only |
| `RAZORPAY_WEBHOOK_SECRET` | API | Webhook only |
| `WATI_API_URL` / `WATI_API_TOKEN` | API | Optional — send skipped with warning |
| `API_URL` | Next.js (server) | Default `http://localhost:4000`; takes precedence over `NEXT_PUBLIC_API_URL` |
| `NEXT_PUBLIC_API_URL` | Next.js | Default `http://localhost:4000` |
| `NEXT_PUBLIC_AMPLITUDE_API_KEY` | Next.js (browser) | Optional — analytics off if empty |
| `CLOUDINARY_CLOUD_NAME` / `_API_KEY` / `_API_SECRET` | Next.js (server) | Admin image upload only |

Not used by the code (despite older docs): `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`.

---

## Development Commands

```bash
npm ci                      # Install root + api workspace from lockfile (no version changes)
brew services start redis   # Required for login; check with: brew services list
                            # (alternative: run `redis-server` in its own terminal)
npm run api:dev             # Express on :4000 (same as: cd api && npm run dev)
npm run dev                 # Next.js on :3000
npm run dev -- -H 0.0.0.0   # Expose on LAN for real-phone testing
npm run lint
npm run build               # Next.js production build
npm run api:build           # API bundle → api/dist
npm run db:studio           # Browse DB (writes only if you edit in the UI)

# DO NOT RUN until migration history is repaired (see Migrations):
#   npm run db:generate  ·  npm run db:migrate  ·  npm run db:push
```

Smoke tests: `curl localhost:4000/health` (no DB) and anonymous `curl localhost:4000/events` (read-only).

---

## Database Safety Rules

- **Never run `db:generate`, `db:migrate`, `db:push`, raw DDL or bulk writes** without explicit user approval — and never against the `production` branch. Migration commands are blocked entirely until history is repaired.
- Before any DB write, confirm the connection is on `utkarsh-dev` (`neon.branch_id` = `br-divine-wind-ahmrj9u4`). Never print the connection string or credentials.
- When using the Neon MCP server, always pass branch ID `br-divine-wind-ahmrj9u4` explicitly; the MCP default branch is `production` (see Neon MCP).
- Use read-only transactions (`BEGIN READ ONLY` / `sql.begin('read only', …)`) for inspection. Do not select personal data (emails, phones, names, DOB, IG handles) — prefer `information_schema`, `LIMIT 0` and aggregate checks.
- Remember that normal app usage writes: `verify-otp` creates a `users` row and allowlist rows; authenticated `GET /events` inserts allowlist rows; `create-order` inserts a pending ticket.
- `utkarsh-dev` was branched from `production`, so it contains copies of real customer data. Treat it as sensitive.

---

## Security Requirements

These are the project's rules. The status column records what has been confirmed in code — a rule is not "implemented" unless it says so.

| Rule | Status in code |
|---|---|
| `is_admin` is **only set via raw SQL on the DB** — never add a UI endpoint for this | ✅ Verified: no code path writes `isAdmin` |
| Admin endpoints must enforce `is_admin` server-side | ✅ Verified: all 14 `/admin/*` routes call `guardAdmin`; `POST /tickets/:id/admit` checks `is_admin` |
| `event_allowlist` rows are the **sole source of truth** for purchase eligibility and price | ✅ Verified in `create-order` (403 without a row; amount from row). Note: allowlist rows are auto-created for open events |
| Create Razorpay orders server-side — **never trust the amount from the client** | ✅ Verified |
| Verify Razorpay HMAC before confirming a ticket | ✅ Verified in `/tickets/confirm` and webhook. Comparison uses `!==`, not `crypto.timingSafeEqual` (see tech debt). A `pending` ticket row is written before payment |
| Store OTPs in Redis with 5-min TTL — never in JWT claims | ✅ Verified (`otp:{email}`, `EX 300`, deleted on success) |
| Rate-limit send-OTP to 3 per email per 10 minutes | ✅ Verified (`otp_rl:{email}`) |
| JWT in httpOnly cookie `hmo_jwt` | ✅ Verified: `httpOnly`, `sameSite: lax`, `secure` in production, 30-day max age |
| QR admission must prevent double entry | ⚠️ **Partial.** Sequential duplicate scans are blocked (`admit` returns 409 if already admitted). **Concurrent admission requests can race**: `admit` reads the ticket and then updates it in a separate, unconditional statement, so two simultaneous scans can both succeed. See tech debt #12 |
| Door staff should have only the access needed to scan tickets | ❌ **Not implemented.** No restricted door-staff role exists; scanning requires full admin. See tech debt #13 |
| Admissions should be auditable (who, when, which device) | ❌ **Not implemented.** See tech debt #14 |
| QR tokens must be verified (signature + expiry) at admission; return clear errors for expired, invalid or used tokens | ❌ **Not implemented** — see Security and Technical Debt |
| `/waitlist` must remain fully public — no auth required | ✅ Verified |
| Rate-limit the waitlist endpoint | ❌ **Not found in code** — see Security and Technical Debt |

---

## Security and Technical Debt

Open items requiring investigation. None of these have been fixed.

> 🚨 **Critical item to verify: `/tickets/dev-confirm` (#11).** This endpoint creates a confirmed ticket with a valid QR **without payment**. It is disabled only when `NODE_ENV === 'production'` ([tickets.ts:171](api/src/routes/tickets.ts#L171)). Neither `railway.json` nor `api/package.json` sets `NODE_ENV`, and the production deployment configuration **has not been verified**. If production runs without `NODE_ENV=production`, any logged-in user can get a free ticket.

| # | Issue | Status |
|---|---|---|
| 1 | **`GET /qr/:ticket_id` is unauthenticated** and returns a confirmed ticket's `qr_code_token` to anyone who has the ticket UUID. Combined with #2, a ticket ID alone may be enough to produce an admissible QR. (`GET /qr-image/:token` is also public but only renders a supplied string.) | 🔍 **Security investigation required** |
| 2 | **QR tokens are not verified server-side at admission.** The admin scanner decodes the JWT payload in the browser (`atob`, no signature check) and posts only `ticket_id` to `POST /tickets/:id/admit`. `admit` does not verify the token, its expiry, the ticket's `booking_status` (a `pending` ticket can be admitted) or that the ticket belongs to the event being scanned. No `jwt.verify(…, QR_HMAC_SECRET)` exists anywhere in the API. | 🔍 **Security investigation required** |
| 3 | **`POST /waitlist` appears to have no rate limiting.** No limiter found in `api/src/routes/waitlist.ts`; it is public and writes to the DB. | 🔍 Investigation required |
| 4 | **`GET /events` writes when authenticated.** It inserts `event_allowlist` rows for every event with waitlisting off and ticketing open. `verify-otp` does the same. A GET with side effects — relevant for caching, prefetching and testing against shared data. | 🔍 Review required |
| 5 | **Dependency vulnerabilities:** `npm audit` (2026-11-26) reports 36 — 1 low, 18 moderate, 15 high, 2 critical. Critical advisories are reported against `next` (installed 16.1.6) and `proxy-addr` (via Express). Not yet assessed for exploitability. Do not run `npm audit fix` without review; it changes versions. | 🔍 **Review required — not fixed** |
| 6 | **Migration history broken** — see Migrations. | 🛑 Blocks all migration commands |
| 7 | `*.sql` gitignore rule silently excludes migration files — see Migrations. | Known; rule unchanged |
| 8 | Razorpay signature comparisons use `!==` instead of `crypto.timingSafeEqual`. | Low priority |
| 9 | `middleware.ts` only checks cookie presence; it is a UX redirect, not an auth boundary. Do not rely on it for authorization. | By design — keep enforcement in Express |
| 10 | `npm ci` on npm 11.20 skipped install scripts for `esbuild`, `sharp`, `fsevents`, `unrs-resolver` (not on `allowScripts`). Runtime loads fine locally. | Monitor |
| 11 | **`POST /tickets/dev-confirm` bypasses payment** and is disabled only when `NODE_ENV === 'production'`. The production deployment configuration has not been verified. The check fails open: if `NODE_ENV` is unset or different, the endpoint is live. | 🚨 **Critical — verify production config** |
| 12 | **Concurrent admission race.** `POST /tickets/:id/admit` reads `entry_status` and then runs an unconditional `UPDATE` ([tickets.ts:320-329](api/src/routes/tickets.ts#L320-L329)). Sequential duplicate scans get 409, but two simultaneous requests for the same ticket (e.g. a shared screenshot scanned at two lanes) can both be admitted. The scanner's client-side debounce only protects a single device. | 🔍 Investigation required |
| 13 | **No restricted door-staff role.** Scanning requires full `is_admin`, so every bouncer's device has broad admin access: attendee personal data, CSV export, price and payment-mode edits, force-confirm. `is_admin` is read from the 30-day JWT, so revoking it in the DB does not take effect until the token expires. | 🔍 Security gap — review required |
| 14 | **No admission audit log.** Only `tickets.entry_status` is stored. There is no record of who admitted a ticket, when, or from which device, and admin force-confirm records no reason. | Known gap |

---

## Resend / OTP

- OTP is a 6-digit random number, generated server-side via `crypto.randomInt`
- Stored in Redis as `otp:{email}` with 5-minute TTL; deleted immediately after successful verify
- Rate limit key: `otp_rl:{email}`, max 3 sends per 10-minute window
- The OTP is written to Redis **before** the email send. With a placeholder Resend key locally, read it via `redis-cli GET otp:<email>`
- `EMAIL_FROM=onboarding@resend.dev` works for testing (delivers only to the Resend account owner); switch to a verified domain for production

## Browser / Mobile Web

- Design for mobile viewport first (375px wide baseline)
- Minimum touch targets: **44×44px** on interactive elements
- Use `min-h-dvh` (not `min-h-screen`) to handle mobile browser chrome correctly
- Test on real phone via local IP (`npm run dev -- -H 0.0.0.0`) — browser DevTools doesn't reproduce mobile keyboard behaviour accurately
- Reuse `app/components/Toast.tsx` for transient user feedback

## Payments

- `ticket_price` / `default_ticket_price` are stored in **paise** (INR × 100)
- Both `POST /tickets/confirm` and `POST /webhooks/razorpay` exist (webhook is the fallback, `payment.captured` only)
- The webhook route is mounted with `express.raw()` **before** `express.json()` — keep it that way for HMAC verification

## Admin / QR Scanner

- Scanner uses `html5-qrcode` (Scan Mode on `/admin/events/[id]`); camera access requires **HTTPS** outside localhost
- Requirement: return clear errors for expired, invalid or already-used QR tokens. Only "already admitted" (409) and client-side "Invalid QR code" (unparseable) exist today — see tech debt #2
- Sequential duplicate scans are rejected with 409, but concurrent scans of the same ticket can both succeed — see tech debt #12
- Scanning currently requires a full admin account; there is no restricted door-staff role — see tech debt #13
- Admission is a single flag per ticket. Group bookings and partial admission ("2 of 3 entered") are not supported

## WhatsApp (WATI)

- Sends the pre-approved template `confirmation_message_5` (no parameters, no QR image)
- Phone numbers are sent without the leading `+`
- Missing `WATI_*` env vars ⇒ send is skipped with a warning, not an error

---

## Resend Integration Snippet

```typescript
import { Resend } from 'resend';
import crypto from 'crypto';
import redis from './redis';

const resend = new Resend(process.env.RESEND_API_KEY!);

// Send OTP
const otp = crypto.randomInt(100000, 1000000).toString();
await redis.set(`otp:${email}`, otp, 'EX', 300); // 5-min TTL
await resend.emails.send({
  from: process.env.EMAIL_FROM!,
  to: email,
  subject: 'Your HMO login code',
  text: `Your code is ${otp}. Valid for 5 minutes.`,
});

// Verify OTP
const stored = await redis.get(`otp:${email}`);
if (!stored || stored !== otp) throw new Error('Invalid OTP');
await redis.del(`otp:${email}`);
```

## Razorpay HMAC Verification

```typescript
import crypto from 'crypto';

const body = razorpay_order_id + '|' + razorpay_payment_id;
const expected = crypto
  .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
  .update(body)
  .digest('hex');

if (expected !== razorpay_signature) throw new Error('Invalid payment signature');
```

## QR Token Design

Generation matches the code. **Verification at admission is the intended design but is not implemented** (tech debt #2).

```typescript
// Generate (implemented — tickets.ts, webhooks.ts, admin.ts force-confirm)
const token = jwt.sign(
  { ticket_id, event_id, user_id, issued_at: Date.now() },
  process.env.QR_HMAC_SECRET,
  { expiresIn: '30d' }
);

// Verify at admission (NOT YET IMPLEMENTED)
const payload = jwt.verify(token, process.env.QR_HMAC_SECRET);
// Then: check DB that ticket exists + entry_status === 'not_entered'
```

---

## Current Status

Stack: Next.js 16.1.6 · React 19 · TypeScript · Tailwind CSS v4 · Express 4 · Drizzle ORM · Neon Postgres · Redis · Resend.

### Verified locally (2026-11-26)
- `npm ci` completed; lockfile unchanged
- Root `.env` in place; Redis running
- API on `:4000`, Next.js on `:3000`
- `GET /health` → `{"status":"ok"}`
- Anonymous `GET /events` → 200 (reads `events` from Neon)
- All five tables exist and are readable on `utkarsh-dev` (`br-divine-wind-ahmrj9u4`)

### Code present, not yet tested locally
- Email OTP login, complete profile, `/auth/me`
- Authenticated events listing (incl. auto-allowlisting)
- Ticket purchase: create-order, Razorpay confirm, webhook, dev-confirm
- QR display, ticket confirmation email, WATI WhatsApp
- Bookings page
- Admin console: login, events list/create/detail, stats, attendees (add, edit price/payment mode, CSV export), close ticketing, toggle waitlisting, waitlist + promote, force-confirm, Scan Mode
- Public waitlist page and endpoint
- Admin image upload (Cloudinary), Amplitude analytics

### Known gaps
- 🚨 `/tickets/dev-confirm` production protection unverified (tech debt #11)
- QR token verification at admission (tech debt #2)
- Unauthenticated `GET /qr/:ticket_id` (tech debt #1)
- Concurrent admission race (tech debt #12)
- No restricted door-staff role (tech debt #13)
- No admission audit log (tech debt #14)
- Waitlist rate limiting (tech debt #3)
- **Group bookings and partial admission are not implemented.** The schema and app support one ticket per user per event: no quantity on `event_allowlist` or `tickets`, `entry_status` is a single `not_entered`/`admitted` flag, and `POST /tickets/:id/admit` takes no count. A multi-ticket booking (up to 3 per QR, admitted across several scans) would need schema changes, which are blocked until the migration history is repaired
- WhatsApp message has no QR image header
- Migration history (tech debt #6)
- Active Sprint item below

**Running locally:**
```bash
brew services start redis   # Redis as a background service
brew services list          # check Redis shows "started"
npm run api:dev             # Terminal 1 — API (port 4000)
npm run dev                 # Terminal 2 — Next.js (port 3000)
# Alternative to brew services: run `redis-server` in its own terminal
```

## Active Sprint

For any non-upcoming event, if the URL doesn't exist, there's no feedback to the user. Add a toast message by re-using toast message components from other screens. If a user clicks on a past event which doesn't have a URL, this toast message should be displayed - "Full set coming soon".

_Status: not started. `app/(user)/events/page.tsx` (~line 298) only opens `youtubeUrl` when present and does nothing otherwise. `Toast` is currently used in `app/(user)/events/[id]/ticket/page.tsx`._
