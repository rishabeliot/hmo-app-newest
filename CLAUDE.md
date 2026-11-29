# HMO Event Platform — CLAUDE.md

## Project Overview

Browser-based ticketing platform for live music events. Handles email OTP auth, event discovery, Razorpay payments, QR-based venue entry (including group passes), configurable phases / ticket options / fees, and a role-based admin portal (HMO admin, partner, bouncer). All user-facing and admin flows run in the browser via Next.js — no native app.

**The codebase is the source of truth.** If this file disagrees with the code, trust the code and flag the discrepancy. Do not describe a feature or security control as implemented unless you have confirmed it in code.

---

## Architecture

```
Browser ──► Next.js (repo root, port 3000)
              │  customer routes read the httpOnly `hmo_jwt` cookie,
              │  staff routes (/api/admin/*, /api/auth/staff/*) read `hmo_staff_jwt`,
              │  and forward it to Express as `Authorization: Bearer <jwt>`
              ▼
            Express API (api/, port 4000) ──► Neon Postgres (Drizzle, lib/db)
              │                            └► Redis (OTP + OTP rate limits only)
              └► Resend · Razorpay · WATI
```

- Only the Express API imports `lib/db`. Next.js does not query the database. Exception: `app/api/admin/upload` uploads to Cloudinary directly, after an explicit `GET /admin/authz?permission=events.update` check.
- **Express is the security boundary.** JWTs are identity-only (`{ user_id, token_version }`). Platform role and event assignments are loaded from the database on every request (`requireStaff`), and every staff route calls `requirePermission(permission, eventSource)` against the permission matrix in `api/src/auth/permissions.ts`.
- `middleware.ts` only checks whether a cookie **exists** (UX redirects). The staff console layout (`app/(admin)/admin/(console)/layout.tsx`) verifies the session server-side via `GET /admin/me` on each navigation; the client then hides what the user cannot use. Hiding UI is not a control — Express rejects the calls.
- `/api/admin/[...path]` is a single pass-through proxy; it makes no authorisation decisions.
- Express is an npm workspace (`api/`, package `@hmo/api`) and imports the shared schema by relative path (`../../../lib/db`). `api/src/app.ts` builds the app (used by tests); `api/src/index.ts` only listens.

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
    (admin)/admin/
      login/         # /admin/login — staff OTP login (outside the guarded layout)
      (console)/     # guarded by layout.tsx (server-side GET /admin/me)
        page.tsx               # /admin → role home
        events/                # list, new, [id] (dashboard), [id]/edit, [id]/scan
        scan/                  # event picker for door staff with several events
        staff/ · audit/        # HMO admin only
      _components/   # staff context, Scanner, StaffPanel (Role Access), Gate, api, ui, form kit, ImageUpload
        event/       # event console tabs: Details, Venue, Content, Tickets, Fees, Media, Sets, Bookings, Notify, Overview
    api/
      _lib/backend.ts          # apiUrl, STAFF_COOKIE, cookie helpers
      admin/[...path]/         # catch-all proxy → Express /admin/*
      admin/upload/            # Cloudinary upload (validated)
      auth/staff/              # send-otp, verify-otp (sets hmo_staff_jwt), logout
      ...                      # customer proxies (auth, events, tickets, waitlist)
    components/      # AmplitudeProvider, AuthBottomSheet, Toast
  middleware.ts      # Cookie-presence redirects only
  api/
    src/
      app.ts         # Express app (createApp) + route mounting
      index.ts       # listen()
      auth/          # tokens.ts (JWT), permissions.ts (matrix + expiry), access.ts (DB resolution)
      routes/        # auth, staffAuth, profile, events, tickets, webhooks, waitlist, qr,
                     # admin, adminScanner, adminStaff, adminTicketing, adminBookings, adminSets
      services/      # mailer, otp, redis, whatsapp, audit, qrToken, ticketing (availability),
                     # orders (manual bookings + legacy bridge), eventInput (validation + field permissions)
      middleware/    # auth.ts — requireAuth / optionalAuth (customer), requireStaff / requirePermission (staff)
      lib/           # http.ts (errors, async wrapper, UUID checks), constants.ts
    test/            # node:test suites (PGlite + Redis); helpers/
  lib/
    db/              # schema.ts, schema.types.ts, index.ts (Drizzle client)
    pricing.ts       # fee/GST maths and "₹X onwards" — shared by API and admin UI
    analytics.ts     # Amplitude track/identify
    terms.ts         # Booking T&Cs copy
  infra/
    migrations/      # Drizzle migrations (0000_baseline, 0001_…, 0002_…) + meta/ + legacy/
  public/            # Static assets (images, fonts)
```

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

### Schema (from `lib/db/schema.ts`; matches `utkarsh-dev` after migration 0002, verified 2026-11-29)

All timestamps are `timestamptz`. All money values are **in paise (INR × 100)**.

#### users (10 columns)
| Field | Type | Notes |
|---|---|---|
| id | UUID PK | `defaultRandom()` |
| email | VARCHAR(150) UNIQUE NOT NULL | Primary identifier for OTP auth; row created on first `verify-otp` |
| name | VARCHAR(100) NULL | `NULL` ⇒ `is_new_user: true` on login |
| ig_handle | VARCHAR(80) NULL | |
| phone_number | VARCHAR(20) NULL | Collected at profile completion |
| date_of_birth | DATE NULL | |
| is_admin | BOOLEAN NOT NULL DEFAULT false | **Deprecated — not read by any code.** Kept for rollback; drop in a later contract migration. Setting it grants nothing |
| platform_role | ENUM `platform_role` (`user` · `hmo_admin`) NOT NULL DEFAULT `user` | **Source of truth for HMO admin. DB-only — no endpoint writes it.** Backfilled from `is_admin` |
| token_version | INTEGER NOT NULL DEFAULT 0 | Embedded in every JWT; bumping it logs the user out everywhere |
| created_at | TIMESTAMPTZ NOT NULL DEFAULT now() | |

#### events (50 columns — original 23 plus migration 0002)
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
| ends_at | TIMESTAMPTZ NULL | Optional end time. Drives bouncer access expiry and QR token expiry |
| created_at | TIMESTAMPTZ NOT NULL | |

Added by 0002 (all edited from the admin event console):

| Group | Columns | Notes |
|---|---|---|
| Basics | `slug` (UNIQUE NOT NULL), `status` ENUM `event_status` (`draft` · `published` · `ended`, default `draft`), `is_featured` (partial unique index: at most one `true`), `short_description` (≤160; UI asks for ~140), `doors_open_at`, `starts_at` | `description` is the long "About". Customers never see `draft`. Admin shows `published` past events as Ended |
| Venue | `address`, `city` | `venue` = venue name, `location` = area text (existing columns reused) |
| Page content | `lineup` JSONB `[{name, role?, setTime?, link?}]`, `things_to_know` JSONB `string[]`, `faqs` JSONB `[{question, answer}]`, `age_limit`, `dress_code`, `terms` | List order = display order. Empty ⇒ section hidden |
| Sales | `sales_open_at`, `sales_close_at`, `few_left_threshold` | `is_ticketing_closed` is the manual "close all sales" switch; `capacity` (people) is **enforced** |
| Fees | `fee_type` (none · flat · percent), `fee_value` (paise if flat, basis points if percent), `fee_applies` (per_pass · per_order), `gst_rate_bp`, `gst_applies_to` (fee · ticket_and_fee), `price_display` (separate · included) | Maths in `lib/pricing.ts` |
| Media | `hero_mobile_image_url`, `artwork_treatment` (original · grain · halftone · heatmap · dithering) | `background_image_url` = hero artwork; `ticket_visual_url` = ticket/confirmation visual |

**Legacy columns kept for the old customer app until stage C** (not edited in the admin any more): `is_upcoming` (kept equal to `is_featured`), `time_display` (derived from doors/start in IST on save), `waitlisting_enabled`, `default_ticket_price`, `pricing_info`, `youtube_url`, `greeting_image_url`, `checkout_image_url`, `confirmation_image_url`, `razorpay_item_id`.

#### event_allowlist (6 columns) — PK (event_id, user_id)
| Field | Type | Notes |
|---|---|---|
| event_id | UUID FK → events | |
| user_id | UUID FK → users | |
| ticket_price | INTEGER NOT NULL | Paise. **This is the amount charged** — per user |
| payment_mode | VARCHAR(20) NOT NULL | `razorpay` · `cash_*` (plain string, not an enum) |
| booking_status | VARCHAR(20) NOT NULL DEFAULT `invited` | `invited` → `Booked` (capital B; plain string). Dev data also contains `Allowlisted` |
| ticket_quantity | INTEGER NOT NULL DEFAULT 1, CHECK ≥ 1 | Group size; copied to `tickets.quantity` at order creation. `ticket_price` is the total |

#### tickets (16 columns)
| Field | Type | Notes |
|---|---|---|
| id | UUID PK | Also the Ticket ID |
| event_id | UUID FK NOT NULL | |
| user_id | UUID FK NOT NULL | |
| booking_status | ENUM `booking_status` NOT NULL | `pending` · `confirmed` · `cancelled` |
| razorpay_order_id | VARCHAR(100) | |
| razorpay_payment_id | VARCHAR(100) | |
| qr_code_token | TEXT UNIQUE | Signed JWT (see QR Token Design) |
| entry_status | ENUM `entry_status` NOT NULL DEFAULT `not_entered` | `admitted` only when `admitted_count = quantity`; partial entry stays `not_entered` |
| quantity | INTEGER NOT NULL DEFAULT 1, CHECK ≥ 1 | Entries covered by this QR |
| admitted_count | INTEGER NOT NULL DEFAULT 0, CHECK 0 ≤ x ≤ quantity | Entries admitted. The CHECK makes over-admission impossible |
| order_id / order_item_id / ticket_option_id | UUID FK NULL (order_item_id UNIQUE) | **One ticket (QR) per order line.** All existing tickets are linked (migration 0002) |
| entry_from / entry_until | TIMESTAMPTZ NULL | Copied from the ticket option at purchase. Stored; **not yet enforced by the scanner** |
| created_at | TIMESTAMPTZ NOT NULL | |

There is **no `payment_mode` on `tickets`** — it lives on `event_allowlist`. A `pending` ticket row is created at order creation, before payment. Index: `tickets_event_id_idx`.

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

#### event_staff — event-level staff assignment
| Field | Type | Notes |
|---|---|---|
| id | UUID PK | |
| user_id | UUID FK → users NOT NULL | |
| event_id | UUID FK → events NOT NULL | |
| role | ENUM `staff_role` (`partner` · `bouncer`) | |
| invited_by | UUID FK → users NULL | |
| invitation_id | UUID NULL | The accepted `staff_invitations` row |
| created_at | TIMESTAMPTZ | |
| expires_at | TIMESTAMPTZ NULL | Explicit expiry. Bouncers also expire automatically (see Staff roles) |
| revoked_at / revoked_by | TIMESTAMPTZ / UUID FK NULL | Revoked rows grant nothing |

Partial unique index: one live (`revoked_at IS NULL`) assignment per (user, event). A user may hold different roles on different events.

#### staff_invitations
`id`, `event_id`, `role`, `identifier_type` (`email` · `phone`, CHECK), `identifier` (lower-cased email), `invited_by`, `access_expires_at` (optional, copied to the assignment), `invite_expires_at` (7 days), `accepted_at`, `accepted_user_id`, `revoked_at`, `revoked_by`, `created_at`. Partial unique index: one open invitation per (event, identifier).

#### ticket_admissions — one row per admit action
`id`, `ticket_id`, `event_id`, `quantity` (CHECK ≥ 1), `admitted_by` (staff user), `method` (`qr` · `manual`), `device_id` (random per-browser id from the scanner), `created_at`.

#### audit_log — append-only
`id`, `actor_user_id`, `action`, `event_id`, `target_type`, `target_id`, `details` (JSONB), `created_at`. Stores ids and changed values only — never customer emails, phones, names or DOB (staff invite emails are masked).

#### Ticketing tables (migration 0002)

| Table | Columns / rules |
|---|---|
| `ticket_phases` | `event_id`, `name`, `sort_order`, `starts_at` / `ends_at`, `status` ENUM `sale_status` (open · closed), `pass_cap` (passes, optional), `auto_open_next`, `auto_advanced_at` (set once the auto-open fired) |
| `ticket_options` | `event_id`, `phase_id`, `name`, `description` (≤200; UI asks ≤120 ≈ 2 lines), `people_per_pass` ≥1, `price_paise`, `quantity` (passes; NULL = no option limit), `entry_from` / `entry_until`, `min_per_order` / `max_per_order`, `sort_order`, `visibility` (visible · hidden), `status` (open · closed). CHECKs on all ranges |
| `orders` | `event_id`, `user_id`, `status` (pending · confirmed · cancelled · expired), `source` (online · manual), `payment_mode` (razorpay · cash · upi · complimentary), Razorpay ids (order id UNIQUE), `subtotal_paise` / `fee_paise` / `gst_paise` / `total_paise`, `pricing_snapshot` (fee config at purchase), `hold_expires_at`, `created_by`, `note`, `confirmed_at` |
| `order_items` | `order_id`, `ticket_option_id`, `phase_id`, **copies at purchase**: `option_name`, `passes`, `people_per_pass`, `unit_price_paise`, `unit_fee_paise`, `unit_gst_paise`, `entry_from` / `entry_until` |
| `event_sets` | Past Events sets: `title`, `artist`, `youtube_url`, `audio_url`, `duration_seconds`, `thumbnail_treatment`, `sort_order`, `is_published` |
| `notify_signups` | Per-event notify-me: `event_id` NOT NULL, `name`, `email` (lower-cased; UNIQUE per event), `phone_number`, `user_id`. **HMO admin only** |

### Migrations — repaired 2026-11-29

`infra/migrations/` now holds a consistent Drizzle history:

| Migration | What it does |
|---|---|
| `0000_baseline.sql` | Guarded baseline of the pre-existing schema (generated from `schema.ts` at `fe8d0de`, checked against live `utkarsh-dev`). On a DB that already has all 5 original tables it does nothing; on an empty DB it creates them; on a partial schema it raises an error |
| `0001_staff_rbac_group_admission.sql` | Additive only: `platform_role`, `token_version`, `ends_at`, `ticket_quantity`, `quantity`, `admitted_count`, the four new tables, indexes and CHECKs. Hand-written backfill: `is_admin → platform_role = 'hmo_admin'`; admitted tickets get `admitted_count = 1` |
| `0002_event_ticketing_config.sql` | Additive only (stage A). New event columns and the six ticketing tables. Hand-written carry-over: slugs from titles (`-2` on clashes); status `published`/`ended`; `is_featured` from the newest `is_upcoming`; confirmation image → ticket visual if empty; each event gets **Phase 1 → "Standard"** (1 person, `default_ticket_price`, no limit; closed for ended events); **every ticket → an order + order line** (ids reuse the ticket id; amount = the person's allowlist price; `cash_*` → `cash`; confirmed/cancelled kept, pending → expired); `youtube_url` → one published set; event waitlist rows with an email → `notify_signups` (deduped). `slug` is added nullable, filled, then made NOT NULL |
| `legacy/` | The stale `0000_brave_klaw` snapshot/journal and the untracked `010_events_waitlisting_config.sql`, kept for reference. Not applied |

- `drizzle-kit migrate` applies all pending migrations in **one transaction** and records them in `drizzle.__drizzle_migrations`.
- **0000 + 0001 applied to `utkarsh-dev` (`br-divine-wind-ahmrj9u4`) on 2026-11-29.** Verified: row counts unchanged (396 users, 197 tickets, 8 events, 466 allowlist rows); 5 `is_admin` users → 5 `hmo_admin`, 0 mismatches; 76 admitted tickets → `admitted_count = 1`; a second `migrate` is a no-op.
- **0002 applied to `utkarsh-dev` on 2026-11-29.** Verified: 3 migrations recorded; 9 events (8 + one created in the admin) all with unique slugs, 1 featured; 9 phases / 9 "Standard" options; **197/197 tickets linked** to 197 orders (148 confirmed, 49 expired); **0 order totals differ** from the allowlist price paid; 148 confirmed people in orders = 148 in tickets; 6 sets; 62 notify signups (68 waitlist rows − 3 without email − 2 general − 1 duplicate); `drizzle-kit generate` reports no pending changes; old tables untouched.
- **Not applied to production.** Production should be in the same pre-Drizzle state dev was, so the same two migrations should apply the same way — verify that first (no `drizzle` schema, 5 tables) and get explicit approval. 0001 is additive, so the currently deployed API keeps working after it; the new API requires it.
- Migration safety is covered by `api/test/migrations.test.ts` (fresh DB; legacy DB with data → 0001 backfill and every 0002 carry-over rule; idempotency; partial-schema refusal).

Workflow: edit `schema.ts` → `npm run db:generate` (offline) → review/hand-edit the SQL (backfills, guards) → test with `npm test --workspace=api` → `db:migrate` on the dev branch with approval. **Never `db:push`.**

### The `*.sql` gitignore rule

`.gitignore` still ignores `*.sql` (DB dumps, since `a60da78`), but now has negations so migrations are committed normally:

```
*.sql
!infra/migrations/*.sql
!infra/migrations/legacy/*.sql
```

That unanchored rule is how `0000_brave_klaw.sql` was lost. Dumps elsewhere remain ignored (verified with `git check-ignore`).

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
GET  /events                 # optionalAuth → { upcoming, past }. Draft events are never returned.
                             # Anonymous: read-only. Authenticated: may INSERT event_allowlist rows.
```

### Tickets & payments
```
POST /tickets/create-order   # Requires allowlist row; amount = event_allowlist.ticket_price; pending ticket gets quantity = ticket_quantity
POST /tickets/confirm        # Verify Razorpay HMAC → confirm ticket → QR → email + WhatsApp
POST /tickets/dev-confirm    # BYPASSES PAYMENT. Disabled only when NODE_ENV === 'production' (404); see tech debt #11
GET  /tickets                # Current user's tickets (incl. quantity, admittedCount)
GET  /tickets/:id            # Owner or hmo_admin (role read from DB)
GET  /tickets/:id/qr         # QR PNG — owner or hmo_admin
POST /webhooks/razorpay      # Backup path; verifies webhook HMAC; handles payment.captured only
```
`POST /tickets/:id/admit` was **removed**; admission is `POST /admin/events/:id/scan/admit`.

### QR helpers (no auth — see Security and Technical Debt)
```
GET  /qr-image/:token        # Renders a QR PNG for any token string
GET  /qr/:ticket_id          # Returns the ticket's qr_code_token if confirmed
```

### Staff auth (`api/src/routes/staffAuth.ts`)
```
POST /auth/staff/send-otp    # Sends a code only to staff (hmo_admin, live assignment, open invitation); same response either way. 3/email/10min
POST /auth/staff/verify-otp  # Accepts open invitations, then issues a 12h staff token. No customer side effects
```

### Admin (all under `requireStaff`; each route `requirePermission(…)`)
```
GET    /admin/me                                         # identity, platform role, live assignments + per-event permissions
GET    /admin/authz?permission=&event_id=               # 204 / 403 (used by the upload route)
GET    /admin/events                                     # events.read_all → all; else assigned (events.read_assigned)
POST   /admin/events                                     # events.create
GET    /admin/events/:id                                 # events.read_assigned (+ caller's permissions, effectiveStatus)
PATCH  /admin/events/:id                                 # per field (FIELD_PERMISSION): content → events.update,
                                                         #   sales settings → tickets.manage, fees → payments.manage
PATCH  /admin/events/:id/ticketing {is_ticketing_closed} # tickets.manage — open or close
PATCH  /admin/events/:id/close-ticketing                 # tickets.manage (compat alias)
PATCH  /admin/events/:id/toggle-waitlisting              # events.update (legacy; no admin UI)
GET    /admin/events/:id/ticketing                       # events.read_assigned — phases/options with sold, remaining, state, customer price, "onwards"
POST   /admin/events/:id/phases                          # tickets.manage
PATCH  /admin/phases/:phaseId · DELETE                   # tickets.manage (delete only if never sold)
POST   /admin/phases/:phaseId/options                    # tickets.manage
PATCH  /admin/options/:optionId · DELETE                 # tickets.manage (quantity ≥ sold; delete only if never sold)
GET    /admin/events/:id/bookings?search=&status=        # attendees.read_limited (full detail with attendees.read_full)
GET    /admin/events/:id/bookings/export                 # attendees.export — columns by permission
POST   /admin/events/:id/bookings                        # payments.manage — manual booking (cash · upi · complimentary)
GET    /admin/events/:id/notify · /notify/export         # notify.read (HMO admin only)
GET    /admin/events/:id/sets · POST                     # read: events.read_assigned · create: events.update
PATCH  /admin/sets/:setId · DELETE                       # events.update
GET    /admin/events/:id/stats                           # analytics.read — from confirmed orders: bookings, passes, people,
                                                         #   revenue (total, tickets, fees, GST, by payment mode), entries
# Legacy allowlist endpoints — no admin UI since stage A, kept until stage C:
GET    /admin/events/:id/attendees · /attendees/export   # partners: names + quantities only
POST   /admin/events/:id/attendees · PATCH …/payment-mode · …/ticket-price · …/quantity
GET    /admin/events/:id/waitlist · POST /admin/waitlist/:id/promote
POST   /admin/tickets/:id/force-confirm {reason}         # payments.force_confirm; event taken from the ticket
POST   /admin/events/:id/scan/lookup {qr_token|ticket_id}# scanner.access
POST   /admin/events/:id/scan/admit {ticket_id,quantity,method,device_id?} # scanner.admit
GET    /admin/events/:id/scan/attendees                  # scanner.attendee_list — names + quantities only
GET    /admin/events/:id/entry-stats                     # scanner.entry_stats
GET    /admin/events/:id/staff                           # staff.read
POST   /admin/events/:id/staff/invitations               # staff.invite_partner | staff.invite_bouncer
DELETE /admin/events/:id/staff/invitations/:invitationId # staff.revoke + invite permission for that role
DELETE /admin/events/:id/staff/:assignmentId             # staff.revoke + invite permission for that role
GET    /admin/staff                                      # platform.manage — all assignments + invitations
POST   /admin/users/:userId/force-logout                 # platform.manage — bumps token_version
POST   /admin/me/logout-all                              # self
GET    /admin/audit?event_id=&action=&before=&limit=     # audit.read
```
Errors are `{ error, code }`. Event ids come from the URL or are derived from the target record (ticket, waitlist entry) — never trusted from a body field alone.

### Waitlist (public — no auth)
```
POST /waitlist               # name + email (+ ig_handle, event_id) → insert waitlist row
```

Next.js mirrors customer routes under `app/api/*` as thin proxies; all `/admin/*` routes go through `app/api/admin/[...path]`.

---

## Environment Variables

**Single file: `.env` at the repo root.** Read by the API (`tsx watch --env-file=../.env`), Next.js (automatic) and Drizzle Kit. Template: `.env.example` (placeholders only). `.gitignore` ignores `.env*` except `.env.example`. There is no `api/.env`.

| Variable | Used by | Required? |
|---|---|---|
| `DATABASE_URL` | API, Drizzle Kit | Yes — `utkarsh-dev` branch locally |
| `RESEND_API_KEY` | API | **Yes, at startup** — `new Resend()` throws on import if empty |
| `EMAIL_FROM` | API | For sending any email |
| `JWT_SECRET` | API | For login / any authed route (customer and staff tokens; different audiences) |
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
| `ADMIN_APP_URL` | API | Optional — login link in staff invitation emails (falls back to `CORS_ORIGIN`) |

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
npm test --workspace=api    # API integration + migration tests (PGlite + local Redis DB 15; no Neon, no email)
npm run typecheck --workspace=api
npm run db:studio           # Browse DB (writes only if you edit in the UI)
npm run db:generate         # Offline: new migration from schema.ts — review before applying
npm run db:migrate          # Dev branch only, with explicit approval
# NEVER: npm run db:push
```

Smoke tests: `curl localhost:4000/health` (no DB) and anonymous `curl localhost:4000/events` (read-only).

## Database Safety Rules

- **Never run `db:migrate`, raw DDL or bulk writes** without explicit user approval — and never against the `production` branch. **Never run `db:push`.** `db:generate` is offline and safe, but its output must be reviewed.
- Before any DB write, confirm the connection is on `utkarsh-dev` (`neon.branch_id` = `br-divine-wind-ahmrj9u4`). Never print the connection string or credentials.
- When using the Neon MCP server, always pass branch ID `br-divine-wind-ahmrj9u4` explicitly; the MCP default branch is `production` (see Neon MCP).
- Use read-only transactions (`BEGIN READ ONLY` / `sql.begin('read only', …)`) for inspection. Do not select personal data (emails, phones, names, DOB, IG handles) — prefer `information_schema`, `LIMIT 0` and aggregate checks.
- Remember that normal app usage writes: `verify-otp` creates a `users` row and allowlist rows; authenticated `GET /events` inserts allowlist rows; `create-order` inserts a pending ticket. Staff login writes only when accepting an invitation (`users`, `event_staff`, `audit_log`); scanning writes `tickets`, `ticket_admissions`, `audit_log`.
- Granting HMO admin is raw SQL on the dev branch only: `UPDATE users SET platform_role = 'hmo_admin' WHERE email = …`. `is_admin` is ignored.
- Tests never touch Neon: they use PGlite. Do not run tests against `utkarsh-dev`.
- `utkarsh-dev` was branched from `production`, so it contains copies of real customer data. Treat it as sensitive.

---

## Security Requirements

These are the project's rules. The status column records what has been confirmed in code and tests (`api/test/rbac.test.ts`).

| Rule | Status in code |
|---|---|
| HMO admin (`platform_role`) is **only set via raw SQL** — never add an endpoint for it | ✅ No code path writes `platformRole` (or `is_admin`) |
| Roles are resolved from the DB, never from the JWT | ✅ Tokens carry `{ user_id, token_version }` only; `requireStaff` / `requireAuth` load the user per request. Legacy customer tokens with `is_admin` are accepted as customers and the claim is ignored (tested) |
| Every admin route is authorised server-side via the permission matrix | ✅ All `/admin/*` routes pass `requireStaff` + `requirePermission`; tested per role (403s for partner/bouncer on every mutation) |
| Event isolation: changing an id cannot reach another event | ✅ Event comes from the URL or the target record; promote rejects a mismatched body `event_id`; tested for partner and bouncer |
| Revoked / expired assignments grant nothing; revocation is immediate | ✅ Resolved per request (no cache); tested |
| Forced logout | ✅ `token_version` bump invalidates all sessions; tested |
| Staff sessions are short and separate from customer sessions | ✅ `hmo_staff_jwt`, 12h, `hmo-staff` audience; cross-use rejected (tested) |
| Staff login has no customer side effects | ✅ No auto-allowlisting (tested) |
| `event_allowlist` rows are the **sole source of truth** for purchase eligibility and price | ✅ Verified in `create-order`. Note: allowlist rows are auto-created for open events |
| Create Razorpay orders server-side — **never trust the amount from the client** | ✅ Verified |
| Verify Razorpay HMAC before confirming a ticket | ✅ Verified (`!==`, not `timingSafeEqual` — tech debt #8) |
| Store OTPs in Redis with 5-min TTL — never in JWT claims | ✅ Customer `otp:{email}`, staff `staff_otp:{email}` (separate namespaces); staff codes are discarded after 5 wrong guesses |
| Rate-limit send-OTP to 3 per email per 10 minutes | ✅ Customer and staff (tested for staff) |
| QR admission prevents double entry, including concurrent scans | ✅ Single conditional `UPDATE … WHERE admitted_count + n <= quantity` in a transaction + DB CHECK. Tested with 8 simultaneous requests (see Group-pass admission for test limits) |
| QR tokens verified server-side (signature, expiry, stored token, event, status) with clear errors | ✅ `qr_invalid`, `qr_expired` (410), `qr_superseded`, `wrong_event`, `not_confirmed`, `fully_admitted`, `exceeds_remaining` — all tested |
| Door staff have only scanner access | ✅ Bouncer role (tested) |
| Admissions are auditable (who, when, device, quantity) | ✅ `ticket_admissions` + `audit_log` |
| Partners see names and pass quantities only (no email, phone, DOB, amounts or payment mode); export limited accordingly; no notify list | ✅ Tested (bookings + attendee keys, CSV headers, 403 on notify) |
| Each event field needs its own permission (content / sales / fees) | ✅ `FIELD_PERMISSION` in `services/eventInput.ts`; tested (partner 403 on each group) |
| Upload validates type and size | ✅ Magic-byte sniffing (JPEG/PNG/WebP/GIF/AVIF; no SVG), 8 MB cap. Not covered by automated tests |
| `/waitlist` must remain fully public — no auth required | ✅ Unchanged |
| Rate-limit the waitlist endpoint | ❌ **Not implemented** — tech debt #3 |

## Security and Technical Debt

> 🚨 **Critical item to verify: `/tickets/dev-confirm` (#11).** This endpoint creates a confirmed ticket with a valid QR **without payment**. It is disabled only when `NODE_ENV === 'production'`. Neither `railway.json` nor `api/package.json` sets `NODE_ENV`, and the production deployment configuration **has not been verified**. If production runs without `NODE_ENV=production`, any logged-in user can get a free ticket.

| # | Issue | Status |
|---|---|---|
| 1 | **`GET /qr/:ticket_id` is unauthenticated** and returns a confirmed ticket's QR to anyone with the ticket UUID. Admission now verifies the token, but a stolen ticket ID still yields a valid, admissible QR (and the scanner's manual entry accepts a ticket ID). Group-pass counts cap misuse at the booked quantity. | 🔍 **Open — security investigation required** |
| 2 | QR tokens not verified at admission | ✅ **Fixed 2026-11-29** — server-side `jwt.verify` + stored-token match + event + status checks. New tokens expire 1 day after the event ends (was 30 days after issue) |
| 3 | **`POST /waitlist` has no rate limiting.** | 🔍 Open |
| 4 | **`GET /events` writes when authenticated** (auto-allowlisting). Customer `verify-otp` does the same. Staff login does not. | 🔍 Review required |
| 5 | **Dependency vulnerabilities** (`npm audit`, 2026-11-26: 36 — 2 critical, incl. `next`, `proxy-addr`). Not assessed. Do not `npm audit fix` without review. | 🔍 Open |
| 6 | Migration history broken | ✅ **Fixed 2026-11-29** — see Migrations |
| 7 | `*.sql` gitignore rule hid migrations | ✅ **Fixed** — negation added |
| 8 | Razorpay signature comparisons use `!==` instead of `crypto.timingSafeEqual`. | Low priority, open |
| 9 | `middleware.ts` only checks cookie presence. | By design — enforcement is in Express; the console layout verifies the session server-side |
| 10 | `npm ci` on npm 11.20 skipped install scripts for `esbuild`, `sharp`, `fsevents`, `unrs-resolver`. Runtime and builds work locally. | Monitor |
| 11 | **`POST /tickets/dev-confirm` bypasses payment**; fails open if `NODE_ENV` is not `production`. | 🚨 **Critical — verify production config** |
| 12 | Concurrent admission race | ✅ **Fixed** — atomic conditional update + CHECK |
| 13 | No restricted door-staff role | ✅ **Fixed** — bouncer role; `is_admin` no longer read from the JWT |
| 14 | No admission audit log | ✅ **Fixed** — `ticket_admissions`, `audit_log`; force-confirm requires a reason |
| 15 | **Phone OTP / phone invitations not implemented.** No SMS/WhatsApp OTP provider is configured, and `users.email` is `NOT NULL UNIQUE`, so a phone-only staff identity has nowhere to live. `POST …/staff/invitations` with `identifier_type: 'phone'` returns 501. | ⏸ Needs a decision (provider; identity model) |
| 16 | **Customer OTP verify has no per-code attempt cap** (staff OTP has one: 5). | 🔍 Open |
| 17 | **Remaining customer routes can crash the API on DB errors.** Express 4 does not catch async rejections and most customer routes have no try/catch. UUID guards were added to `/tickets/:id`, `/tickets/:id/qr`, `/qr/:ticket_id`; all `/admin` and staff routes use the `ah()` wrapper + error handler. | 🔍 Open for remaining customer routes |
| 18 | **Next 16 deprecation:** `middleware.ts` should become `proxy.ts`. Works today (build warning). | Low |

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

## Staff roles and permissions

Defined in one place: `api/src/auth/permissions.ts`. Handlers never check roles.

| Permission | HMO admin | Partner (own event) | Bouncer (own event) |
|---|:-:|:-:|:-:|
| events.read_all · events.create · audit.read · platform.manage (platform-only) | ✅ | — | — |
| events.read_assigned · analytics.read | ✅ | ✅ | — |
| events.update · tickets.manage · payments.manage · payments.force_confirm | ✅ | — | — |
| attendees.read_full (price, payment mode, ticket status) | ✅ | — | — |
| attendees.read_limited (names, pass quantities, entry; confirmed only — **no email/phone**) · attendees.export (same columns) | ✅ | ✅ | — |
| waitlist.read · waitlist.manage (legacy) · notify.read (notify-me list: contact details) | ✅ | — | — |
| scanner.access · scanner.admit · scanner.attendee_list · scanner.entry_stats | ✅ | ✅ | ✅ |
| staff.read · staff.invite_bouncer · staff.revoke (bouncers only) | ✅ | ✅ | — |
| staff.invite_partner (and revoking partners) | ✅ | — | — |

- Event roles grant nothing implicitly; a module-load check forbids an event role from holding a platform-only permission.
- HMO admins hold every permission on every event. Assignments are per (user, event); a user can be a bouncer on A and a partner on B.
- **Bouncer expiry:** effective expiry = earliest of `expires_at` and (`events.ends_at` + 6h, or `event_date` + 36h when `ends_at` is NULL — `event_date` is often local midnight). Partners expire only via `expires_at` or revocation.
- **Counting:** stats, attendee lists, exports, entry counts and the bouncer list include customer accounts only (`platform_role = 'user'`); HMO admin accounts are excluded everywhere (previously only stats excluded them). Scanning works for any ticket.
- No permission cache: correctness over speed (≈2 small queries per staff request).

## Staff invitations (email OTP)

1. HMO admin (partners and bouncers) or partner (bouncers, own events) → event **Staff** tab → `POST /admin/events/:id/staff/invitations { email, role, access_expires_at? }`. Invite email sent best-effort (`email_sent` in response); invitation valid 7 days.
2. Invitee opens `/admin/login`, enters the email. `send-otp` only sends to emails with staff standing and responds identically otherwise.
3. `verify-otp` with a valid code accepts every open invitation for that email in one transaction: creates the `users` row if needed (no allowlisting), replaces any live assignment on that event, writes `event_staff` + audit. Then issues the staff session.
4. Revoking (assignment or pending invitation) takes effect on the next request. Re-inviting with the same role → 409; a different role replaces the old one on acceptance.
5. **Phone invitations are not implemented** (tech debt #15).

## Group-pass admission

- A ticket covers `tickets.quantity` entries (from `event_allowlist.ticket_quantity`, set by an HMO admin when adding, promoting or editing an attendee). **Customers cannot choose a quantity at checkout** — that flow does not exist.
- Scanner flow: decode → `scan/lookup` (server verifies token signature + expiry, token = stored token, ticket's event = URL event, `confirmed`) → quantity picker (1…remaining; nothing preselected when more than 1 remains) → `scan/admit { quantity }` → remaining shown. Lookup never admits.
- Admit is one `UPDATE tickets SET admitted_count = admitted_count + n … WHERE id = … AND event_id = … AND booking_status = 'confirmed' AND admitted_count + n <= quantity`, plus `ticket_admissions` and `audit_log` inserts, in a single transaction. Under concurrency Postgres re-evaluates the WHERE against the latest row, so totals cannot exceed `quantity`; the `tickets_admitted_count_range` CHECK is the backstop.
- **Test limits:** the concurrency test fires 8 simultaneous admits at a 3-entry ticket (exactly 3 succeed). PGlite serves one connection, so it proves the application-level race is gone and the SQL is correct; it does not exercise true multi-connection row locking, which relies on documented Postgres semantics.
- Reducing a group below its admitted count is rejected (`below_admitted`).

## Ticketing (stage A — admin side built 2026-11-29)

- **Plan:** A = schema + admin console (done, on dev). B = new customer flow (event page, checkout with ticket options, fees, holds). C = contract migration dropping `event_allowlist`, `waitlist` and the legacy `events` columns. **Until B ships, the live customer checkout still uses the allowlist + `default_ticket_price`**, so phases/options/fees configured in the admin are not yet sold online.
- **Availability** (`api/src/services/ticketing.ts`): sold = confirmed orders + pending orders whose `hold_expires_at` (15 min) hasn't passed. Event state: draft · ended (status or past end) · closed (manual switch) · not_started / sales_ended (sales window) · sold_out (capacity) · on_sale. Phase state: closed · not_started · ended · sold_out (cap, or all options sold out) · open. Option: hidden · closed · sold_out · unavailable (phase/event not open) · open. Remaining passes = min(option quantity − sold, phase cap − phase sold, ⌊capacity remaining ÷ people per pass⌋).
- **"₹X onwards"**: cheapest available, visible 1-person pass as displayed (incl. fees when display = included); else cheapest available pass.
- **Fees** (`lib/pricing.ts`): per-pass fee = flat or % of price; GST on fee only or on ticket + fee; rounding per pass (half-up paise). A per-order fee is charged once (flat, or % of the ticket subtotal), always shown as its own line, GST applied to it. Complimentary bookings carry no fees.
- **Auto-open next phase**: when a phase with `auto_open_next` sells out or ends, the next phase (sort order) is opened once (`auto_advanced_at`), lazily on the next ticketing read or booking; audited as `phase.auto_opened` with no actor. Editing the trigger re-arms it.
- **Manual bookings** (`services/orders.ts`): lock the event row, check option quantity / phase cap / capacity (can't oversell), may use closed or hidden options (e.g. comps), create the user if new (no allowlisting), write order + items + one ticket (QR) per line, email the tickets (best-effort), and mark the person `Booked` on the allowlist so the old customer app shows them as booked.
- **Rules enforced**: prices/fees/people-per-pass copied onto order lines (later edits never change bookings — tested); options/phases with any order line can't be deleted (close or hide); quantity, phase cap and capacity can't go below sold; every change audited (`phase.*`, `option.*`, `ticketing.settings_changed`, `fees.changed`, `booking.manual_create`, `set.*`, `event.update`).
- **Old-checkout bridge**: `confirm`, `webhook`, `dev-confirm` and force-confirm call `syncLegacyOrder` so each old-flow ticket gets a matching order (amount from the allowlist). Old pending tickets do **not** hold inventory, and the old checkout does not check the new capacity/phase rules — a stage-A gap that closes with stage B.
- **Not built yet**: customer-facing pages for all of this; scanner enforcement of entry windows; public notify-me signup endpoint (the list currently holds migrated waitlist rows); refunds/cancellations.

## Admin / QR Scanner

- Scanner uses `html5-qrcode` (`/admin/events/[id]/scan`, and the Scanner tab); the camera requires **HTTPS** outside localhost. Manual ticket-ID entry goes through the same lookup.
- The old "Scan Mode" (React state masking stats, OTP to exit) was removed — it was not a security control. Door devices should log in as bouncers.
- Bouncers: `/admin` routes them straight to their event's scanner (or `/admin/scan` if they have several). The attendee utility (☰) shows names + `admitted/quantity` only.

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

Implemented 2026-11-29.

```typescript
// api/src/services/qrToken.ts — used by confirm, dev-confirm, webhook, force-confirm
signQrToken(ticket, event)  // HS256 { ticket_id, event_id, user_id, issued_at, exp }
                            // exp = max(event end + 1 day, now + 1 day); event end = ends_at ?? event_date + 36h
verifyQrToken(token)        // jwt.verify(…, QR_HMAC_SECRET) → ok | qr_expired | qr_invalid
// scan/lookup then requires tickets.qr_code_token === token, matching event, confirmed, remaining > 0
```
Tokens issued before this change (30-day expiry) are verified the same way; all current dev tickets belong to past events.

---

## Current Status

Stack: Next.js 16.1.6 · React 19 · TypeScript · Tailwind CSS v4 · Express 4 · Drizzle ORM · Neon Postgres · Redis · Resend.

### Verified (2026-11-29)
- **API: 72 automated tests pass** (`npm test --workspace=api`, files run one at a time): migrations incl. 0002 carry-over (3); roles/permissions/isolation/invitations/revocation/expiry/forced logout/group admission/robustness (46); ticketing — pricing maths, event config, slugs, featured, drafts, phases/options, availability, manual bookings, overselling, frozen prices, auto-open, audit, partner limits, sets, old-checkout bridge (23). PGlite with real migrations + local Redis.
- `npm run typecheck --workspace=api`, root `tsc --noEmit`, `npm run build` and `npm run api:build` succeed. `npm run lint`: one pre-existing error in `app/(auth)/complete-profile/page.tsx` (setState in effect), untouched.
- Migrations 0000, 0001 and 0002 applied to `utkarsh-dev` and verified (see Migrations).
- The API boots against `utkarsh-dev`: `/health`, anonymous `/events` (200), unauthenticated `/admin/*` → 401, malformed ids → 404 without crashing.

### Code present, not yet exercised in a browser
- The admin event console (all tabs: Details, Venue, Page content, Tickets & phases, Fees, Media, After the event, Bookings, Notify list), the create page, and the earlier staff portal screens. They type-check, lint and build; the role-access screens have been used by the owner locally; the new tabs have **not** been clicked through yet.
- Staff invitation and manual-booking emails via Resend; Cloudinary upload validation.
- Customer flows (unchanged apart from token format, quantity plumbing, the order bridge and hidden drafts): login, purchase, Razorpay confirm/webhook, QR display, emails, WhatsApp.

### Known gaps
- 🚨 `/tickets/dev-confirm` production protection unverified (#11)
- Unauthenticated `GET /qr/:ticket_id` (#1)
- Phone OTP invitations (#15); waitlist rate limiting (#3); customer OTP attempt cap (#16)
- Stage B (customer pages for phases/options/fees/holds/notify-me) and stage C (drop legacy tables/columns) not started
- Production migration and deploy not done
- WhatsApp message has no QR image header
- Active Sprint item below

## Active Sprint

For any non-upcoming event, if the URL doesn't exist, there's no feedback to the user. Add a toast message by re-using toast message components from other screens. If a user clicks on a past event which doesn't have a URL, this toast message should be displayed - "Full set coming soon".

_Status: not started. `app/(user)/events/page.tsx` (~line 298) only opens `youtubeUrl` when present and does nothing otherwise. `Toast` is currently used in `app/(user)/events/[id]/ticket/page.tsx`. Note: sets now live in `event_sets` (several per event); `events.youtube_url` is legacy and no longer edited in the admin._
