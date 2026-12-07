# HMO Event Platform — CLAUDE.md

Ticketing for Hear Me Out (HMO) live music events: event pages, email-code login, Razorpay
checkout, one QR per booking, a door scanner, and an admin console. Everything runs in the
browser (Next.js); there is no native app.

**The code is the source of truth.** If this file and the code disagree, trust the code and
fix this file.

---

## Architecture

```
Browser ──► Next.js (repo root, :3000)          hosted on Netlify
              app/api/* route handlers forward to Express:
                customer pages → hmo_jwt cookie      → Authorization: Bearer
                admin console  → hmo_staff_jwt cookie (via /api/admin/[...path])
              app/api/admin/upload → Cloudinary (the only direct third-party call)
              ▼
            Express API (api/, :4000)            hosted on Railway
              ├─► Neon Postgres (Drizzle, lib/db)  — us-east-1
              ├─► Redis (login codes, rate limits)
              └─► Resend (email) · Razorpay (payments) · WATI (WhatsApp) · YouTube oEmbed (sets)
```

- Only Express talks to the database. `middleware.ts` only checks whether a cookie exists (UX
  redirects); every authorisation decision is made in Express.
- Logged-out visits to `/tickets`, `/bookings`, `/profile` and the old `/login` URL go to
  `/events`. Customers log in from the sheet on the events page; staff at `/admin/login`.
- Services: Netlify (web), Railway (API), Neon (DB), Redis, Resend, Razorpay, WATI, Cloudinary
  (posters), Amplitude (analytics), YouTube (past sets), Google Maps (venue links).

## Running locally

```bash
devup            # alias for scripts/local.sh (also: npm run local)
```
`devup` stops stale servers, frees :3000/:4000, starts Redis, checks `.env` (prints only
whether values are set), shows which Neon branch you're on (red banner for production), then
runs the API and Next.js together. Ctrl+C stops both.

- **Restart `devup` after API changes** — `tsx watch` does not reliably reload — and after
  switching networks (pooled DB connections from the old network hang).
- Local `.env` should point at a **test copy of production** (a Neon child branch), never
  production. Payments locally: Razorpay **test** keys (`rzp_test_…`), card 4111 1111 1111 1111.
- `ALLOW_DEV_CONFIRM=true` (local only) enables "Skip payment (dev)" at checkout: it books the
  real cart through the real booking path without Razorpay. The endpoint returns 404 unless that
  variable is exactly `true`, and always in `NODE_ENV=production`.
- From India each DB round trip is ~0.3 s, so local admin screens take 1–2 s. Production should
  be fast when Railway runs in the same region as Neon (us-east-1).

## Database and migrations

Neon project `hmo-app-new` (`cold-silence-33554324`). Production branch `br-misty-silence-aht8lejj`.

Migrations live in `infra/migrations/` and are tracked by Drizzle (`drizzle.__drizzle_migrations`):
- `0000_baseline` — production as it existed before migrations (9 tables). Guarded: a no-op on
  an existing HMO database, creates everything on an empty one, aborts on anything in between.
- `0001_event_config_staff_rbac` — event configuration, staff roles, admissions, audit log,
  notify list, past sets, booking-reference uniqueness, plus data carry-over. Additive only.

**Rules**
- Schema changes go through migrations only: edit `lib/db/schema.ts`, run `npm run db:generate`,
  review the SQL, commit it. No hand-written DDL on production.
- **Apply to a test copy first, then production**, with `node scripts/db-migrate-fast.mjs
  <endpoint-id> <expected-branch-id>`. It refuses any other branch, applies all pending
  migrations plus Drizzle's bookkeeping in one round trip (~0.6 s; `drizzle-kit migrate` from
  India holds table locks for ~30 s), and aborts after a 5 s lock wait.
  `scripts/db-migrate-branch.sh` runs plain `drizzle-kit migrate` on a named branch.
- Never `db:push`.
- Treat every copy of production as personal data: prefer counts and `information_schema`;
  don't select emails, phones, names or DOB.

## Ticketing model

- **Stages** (`ticket_stages`): sale phases with dates; the one whose dates include now is on sale.
- **Tickets** (`ticket_packages`): name, description, people per ticket (`attendee_count` > 1 =
  group pass).
- **Options** (`ticket_types`): optional variants of every ticket (e.g. À la carte / Unlimited).
  Simpler events just add "Unlimited" as its own ticket.
- **Prices** (`price_matrix`): stage × ticket × option → paise. With a price list, **only priced
  combinations are on sale** (shown and sellable); an empty price = not on sale in that stage.
  Events without any price list fall back to `events.default_ticket_price`.
- **Fees**: per event (`fee_type` none/flat/percent, `fee_value`, `gst_rate_bp`, …), default
  **no fee and no GST**. `lib/fees.ts` computes them for checkout display **and** the charge.

## Bookings, QR codes and entry

- One `tickets` row **per person**. Everything bought in one order is one **booking**: the rows
  share `razorpay_order_id` (`manual_<uuid>` for admin bookings, `dev_<uuid>` for dev-confirm);
  a group pass's rows also share `package_purchase_id`.
- **One QR per booking**, on the purchaser's row (`qr_code_token` is UNIQUE): an HS256 JWT signed
  with `QR_HMAC_SECRET`, expiring a day after the event ends.
- **Booking reference** `HMO-XXXXXXXX` = first 8 characters of the primary ticket id. Unique by a
  database index (`tickets_booking_ref_uq`); new bookings get a primary id whose reference is free.
- All confirmation goes through `confirmPaidOrder()` (`api/src/services/booking.ts`): used by
  `/tickets/confirm`, the Razorpay webhook, admin force-confirm, manual bookings and dev-confirm.
  It only matches pending rows, so concurrent calls can't double-confirm or double-email.
- **Scanner**: verifies the QR (signature, expiry, that it is the booking's current token, right
  event) or a typed booking reference. One person left → admitted on scan; several → staff pick
  how many. Admission locks rows (`FOR UPDATE SKIP LOCKED`) and records one `ticket_admissions`
  row per person (unique per ticket), so concurrent scans can never over-admit.
- Purchase rules (`prepareOrder()` in `api/src/routes/tickets.ts`): buyer has name + WhatsApp
  number, event published and sales open, buyer on the allowlist, not already booked, every
  ticket on sale; max 10 of one ticket per order. Amounts are always computed server-side.

## Auth and roles

- Login is by emailed 6-digit code (Redis, 5-minute TTL, 3 sends per email per 10 minutes).
  Accounts missing a name or WhatsApp number must complete them before buying (the sheet step
  can't be dismissed; create-order also refuses).
- JWTs carry identity only (`user_id`, `token_version`). Roles come from the database on every
  request. Separate audiences: customer (`hmo_jwt`, 30 days) and staff (`hmo_staff_jwt`, 12 h).
- Platform role `users.platform_role`: `user` | `hmo_admin` (set in the DB only; no endpoint).
  Event roles in `event_staff`: **partner** (names/quantities, export, stats, scanner, manage
  bouncers) and **bouncer** (scanner only, access ends 6 h after the event).
- Every `/admin/*` route uses `requireStaff` + `requirePermission(permission, eventSource)`;
  the permission matrix is `api/src/auth/permissions.ts`. Sensitive actions go to `audit_log`.
- Public routes use `optionalAuth`: an invalid or stale token is treated as logged out.

## Admin console (`/admin`)

Events list (create, delete with confirmation — refused when anyone holds a ticket), event
tabs: Overview · Details (Published switch with confirmation, featured, doors / last entry) ·
Venue · Page content (lineup, FAQs, terms, age limit) · Tickets (stages, tickets, options,
price grid, open/close sales) · Fees · Posters (portrait 1080×1351, landscape 3120×1200) ·
Bookings (manual bookings, QR, force-confirm with reason) · Scanner · Role Access.
Repeated fields (artists, FAQ questions, age limit, venue, area, city, stage / ticket / option
names) are "type or pick": suggestions = defaults in `api/src/routes/adminSuggestions.ts` plus
values already used on other events, A–Z.
Top level: Role Access, **Past sets** (standalone list for the home page, filled from a pasted
YouTube link), **Notify list** (one general list), Audit log.

## Customer app

`/events` home (featured event — or the next one not yet over — else "Notify me"; Past events =
the Past sets list), `/events/<slug>` (old id links redirect to the slug), ticket sheet,
`/events/<slug>/checkout`, `/tickets/:id` (one QR, booking reference, "Admits N").
Mobile first: 375 px baseline, 44 px touch targets, `min-h-dvh`. Reuse
`app/components/Toast.tsx` for short feedback.

## Environment variables (`.env` locally; Netlify / Railway settings in production)

| Variable | Used by |
|---|---|
| `DATABASE_URL` | API |
| `JWT_SECRET`, `QR_HMAC_SECRET` | API |
| `REDIS_URL` (or `REDIS_HOST`/`REDIS_PORT`) | API |
| `RESEND_API_KEY`, `EMAIL_FROM` (`noreply@hearmeoutcollective.in`) | API |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | API |
| `WATI_API_URL`, `WATI_API_TOKEN` (optional) | API |
| `CORS_ORIGIN`, `PORT`, `NODE_ENV=production` (prod) | API |
| `ALLOW_DEV_CONFIRM` — **local only, never in production** | API |
| `API_URL` (server) / `NEXT_PUBLIC_API_URL` | Next.js |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Next.js (uploads) |
| `NEXT_PUBLIC_AMPLITUDE_API_KEY` (optional) | Next.js |

Never print secret values in commands or logs; check presence/length only.

## Known gaps

- Capacity and "few left" are stored but not enforced or shown yet; sales open/close times are
  stored but the customer "Tickets drop soon" state isn't built.
- Remaining design work: ticket sheet grouped by stage, profile page, payment-failed screen.
- `events.youtube_url`, `events.is_upcoming`, `users.is_admin` are legacy columns kept for a
  later cleanup migration (`is_featured`, `past_sets`, `platform_role` replace them).
- `POST /waitlist` is public and has no rate limit.
- `npm audit` findings (incl. `next`, `proxy-addr`) not yet assessed — don't run `npm audit fix`
  blindly.
