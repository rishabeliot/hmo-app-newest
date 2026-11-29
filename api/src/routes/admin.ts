/**
 * Admin portal API: events, attendees, payments, waitlist, force-confirm.
 * Scanner routes live in adminScanner.ts; staff management and audit in adminStaff.ts.
 *
 * Every route runs requireStaff (DB-resolved identity + live assignments) and then
 * requirePermission(permission, eventSource). No handler checks a role directly.
 */
import { Router, type Request } from 'express';
import QRCode from 'qrcode';
import { and, desc, eq, ilike, inArray, like, ne, or, sql } from 'drizzle-orm';
import { db } from '../../../lib/db';
import { eventAllowlist, events, orderItems, orders, tickets, users, waitlist } from '../../../lib/db/schema';
import { assertPermission, requirePermission } from '../middleware/auth';
import { can, permissionsFor, PERMISSIONS, type Permission } from '../auth/permissions';
import { ah, badRequest, HttpError, isUuid, notFound, requireUuid } from '../lib/http';
import { isPaymentMode, MAX_TICKET_QUANTITY, PAYMENT_MODES } from '../lib/constants';
import { audit, type AuditAction } from '../services/audit';
import { FEE_FIELDS, FIELD_PERMISSION, parseEventInput, SALES_FIELDS, slugify, timeDisplayFor, validateMergedEvent } from '../services/eventInput';
import { isEventOver, soldByOption } from '../services/ticketing';
import { syncLegacyOrder } from '../services/orders';
import { signQrToken } from '../services/qrToken';
import { sendTicketConfirmation } from '../services/mailer';
import { sendWhatsAppTicketConfirmation } from '../services/whatsapp';

// requireStaff is mounted once for all /admin routers in app.ts.
const router = Router();

const byEventParam = { param: 'id' } as const;

/**
 * Aggregates and attendee lists count customer accounts only (platform_role = 'user').
 * HMO admin accounts are excluded everywhere — previously stats excluded them but the
 * attendee list and export did not.
 */
const customersOnly = eq(users.platformRole, 'user');

// ─── Session / authorisation introspection ───────────────────────────────────

// GET /admin/me — who am I, and what can I do (drives the portal's navigation)
router.get(
  '/me',
  ah(async (req, res) => {
    const s = req.staff!;
    res.json({
      user: { id: s.userId, email: s.email, name: s.name },
      platformRole: s.platformRole,
      platformPermissions: PERMISSIONS.filter((p) => can(s, p)),
      assignments: s.assignments.map((a) => ({
        assignmentId: a.id,
        eventId: a.eventId,
        eventTitle: a.eventTitle,
        eventDate: a.eventDate,
        role: a.role,
        expiresAt: a.expiresAt,
        permissions: permissionsFor(s, a.eventId),
      })),
    });
  })
);

// GET /admin/authz?permission=…&event_id=… — 204 if allowed (used by the Next.js upload route)
router.get(
  '/authz',
  ah(async (req, res) => {
    const permission = req.query.permission as Permission;
    const eventId = req.query.event_id;
    if (!PERMISSIONS.includes(permission)) badRequest('Unknown permission');
    if (eventId !== undefined && !isUuid(eventId)) badRequest('event_id must be a UUID');
    if (!can(req.staff!, permission, (eventId as string | undefined) ?? null)) {
      throw new HttpError(403, 'forbidden', 'You do not have permission to do this');
    }
    res.status(204).end();
  })
);

// ─── Events ──────────────────────────────────────────────────────────────────

const eventSummary = {
  id: events.id,
  title: events.title,
  slug: events.slug,
  status: events.status,
  isFeatured: events.isFeatured,
  eventDate: events.eventDate,
  endsAt: events.endsAt,
  venue: events.venue,
  isTicketingClosed: events.isTicketingClosed,
  isUpcoming: events.isUpcoming,
};

// GET /admin/events — all events for HMO admins; assigned events for partners
router.get(
  '/events',
  ah(async (req, res) => {
    const s = req.staff!;
    if (can(s, 'events.read_all')) {
      res.json({ events: await db.select(eventSummary).from(events).orderBy(desc(events.eventDate)) });
      return;
    }
    const ids = s.assignments.filter((a) => can(s, 'events.read_assigned', a.eventId)).map((a) => a.eventId);
    const rows = ids.length
      ? await db.select(eventSummary).from(events).where(inArray(events.id, ids)).orderBy(desc(events.eventDate))
      : [];
    res.json({ events: rows });
  })
);

// POST /admin/events — minimal create; everything else is configured on the event's tabs.
// New events start as drafts (hidden from customers).
router.post(
  '/events',
  requirePermission('events.create'),
  ah(async (req, res) => {
    const input = parseEventInput(req.body ?? {});
    if (!input.title || !input.eventDate) badRequest('Title and event date are required');
    validateMergedEvent({
      eventDate: input.eventDate,
      doorsOpenAt: input.doorsOpenAt ?? null,
      startsAt: input.startsAt ?? null,
      endsAt: input.endsAt ?? null,
      salesOpenAt: input.salesOpenAt ?? null,
      salesCloseAt: input.salesCloseAt ?? null,
      feeType: input.feeType ?? 'none',
      feeValue: input.feeValue ?? 0,
    });
    const event = await db.transaction(async (tx) => {
      const slug = input.slug ?? (await uniqueSlug(tx, slugify(input.title!)));
      await assertSlugFree(tx, slug, null);
      if (input.isFeatured) await unfeatureOthers(tx, null);
      const [created] = await tx
        .insert(events)
        .values({
          ...input,
          title: input.title!,
          eventDate: input.eventDate!,
          slug,
          status: input.status ?? 'draft',
          isUpcoming: input.isFeatured ?? false,
          timeDisplay: timeDisplayFor(input.doorsOpenAt ?? null, input.startsAt ?? null),
        })
        .returning();
      await audit(tx, {
        actorUserId: req.staff!.userId,
        action: 'event.create',
        eventId: created.id,
        targetType: 'event',
        targetId: created.id,
        details: { title: created.title, slug: created.slug },
      });
      return created;
    });
    res.status(201).json({ event });
  })
);

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function uniqueSlug(tx: Tx, base: string): Promise<string> {
  const taken = new Set(
    (await tx.select({ slug: events.slug }).from(events).where(like(events.slug, `${base}%`))).map((r) => r.slug)
  );
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
}

async function assertSlugFree(tx: Tx, slug: string, exceptId: string | null) {
  const [row] = await tx.select({ id: events.id }).from(events).where(eq(events.slug, slug));
  if (row && row.id !== exceptId) throw new HttpError(409, 'slug_taken', 'Another event already uses this URL slug');
}

/** Only one featured event: turning one on turns the others off (and keeps the old is_upcoming in step). */
async function unfeatureOthers(tx: Tx, keepId: string | null) {
  await tx
    .update(events)
    .set({ isFeatured: false, isUpcoming: false })
    .where(keepId ? and(eq(events.isFeatured, true), ne(events.id, keepId)) : eq(events.isFeatured, true));
}

// GET /admin/events/:id — event detail + the caller's permissions on it
router.get(
  '/events/:id',
  requirePermission('events.read_assigned', byEventParam),
  ah(async (req, res) => {
    const [event] = await db.select().from(events).where(eq(events.id, req.eventId!));
    if (!event) notFound('Event not found');
    const s = req.staff!;
    // Partners see display fields only; internal payment config stays with HMO admins.
    const publicFields = { ...event, razorpayItemId: undefined }; // dropped from the JSON
    res.json({
      event: can(s, 'events.update', event.id) ? event : publicFields,
      effectiveStatus: event.status === 'published' && isEventOver(event) ? 'ended' : event.status,
      permissions: permissionsFor(s, event.id),
      role: s.platformRole === 'hmo_admin' ? 'hmo_admin' : s.assignments.find((a) => a.eventId === event.id)?.role,
      paymentModes: PAYMENT_MODES,
    });
  })
);

/** Fields whose change is logged as old → new. Long texts and lists are logged as "changed". */
const AUDITED_VALUE_FIELDS = new Set([
  'title', 'slug', 'status', 'isFeatured', 'eventDate', 'doorsOpenAt', 'startsAt', 'endsAt', 'venue', 'location',
  'city', 'ageLimit', 'salesOpenAt', 'salesCloseAt', 'isTicketingClosed', 'capacity', 'fewLeftThreshold',
  'feeType', 'feeValue', 'feeApplies', 'gstRateBp', 'gstAppliesTo', 'priceDisplay', 'artworkTreatment',
]);

// PATCH /admin/events/:id — edit any tab. Each field needs its own permission
// (FIELD_PERMISSION): content → events.update, sales → tickets.manage, fees → payments.manage.
router.patch(
  '/events/:id',
  requirePermission('events.read_assigned', byEventParam),
  ah(async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const input = parseEventInput(body);
    const fields = Object.keys(input);
    if (fields.length === 0) badRequest('No editable fields supplied');
    for (const perm of new Set(fields.map((f) => FIELD_PERMISSION[f]))) assertPermission(req, perm, req.eventId);

    const updated = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(events).where(eq(events.id, req.eventId!)).for('update');
      if (!before) notFound('Event not found');
      const merged = { ...before, ...input };
      validateMergedEvent(merged);

      if (input.slug && input.slug !== before.slug) await assertSlugFree(tx, input.slug, before.id);
      if (input.capacity != null) {
        const sold = await soldByOption(tx, before.id);
        if (input.capacity < sold.people) {
          throw new HttpError(409, 'below_sold', `Capacity can't be lower than the ${sold.people} people already booked`);
        }
      }
      const extra: Partial<typeof before> = {};
      if (input.isFeatured !== undefined) {
        if (input.isFeatured) await unfeatureOthers(tx, before.id);
        extra.isUpcoming = input.isFeatured; // old customer app reads is_upcoming
      }
      if (input.doorsOpenAt !== undefined || input.startsAt !== undefined) {
        extra.timeDisplay = timeDisplayFor(merged.doorsOpenAt, merged.startsAt);
      }
      const [after] = await tx.update(events).set({ ...input, ...extra }).where(eq(events.id, before.id)).returning();

      const changes: Record<string, unknown> = {};
      for (const k of fields) {
        const a = (before as Record<string, unknown>)[k];
        const b = (after as Record<string, unknown>)[k];
        if (JSON.stringify(a) === JSON.stringify(b)) continue;
        changes[k] = AUDITED_VALUE_FIELDS.has(k) ? { from: a, to: b } : 'changed';
      }
      const groups: [AuditAction, (k: string) => boolean][] = [
        ['fees.changed', (k) => FEE_FIELDS.has(k)],
        ['ticketing.settings_changed', (k) => SALES_FIELDS.has(k)],
        ['event.update', (k) => !FEE_FIELDS.has(k) && !SALES_FIELDS.has(k)],
      ];
      for (const [action, match] of groups) {
        const part = Object.fromEntries(Object.entries(changes).filter(([k]) => match(k)));
        if (Object.keys(part).length === 0) continue;
        await audit(tx, {
          actorUserId: req.staff!.userId,
          action,
          eventId: before.id,
          targetType: 'event',
          targetId: before.id,
          details: { changes: part },
        });
      }
      return after;
    });
    res.json({ event: updated });
  })
);

async function setTicketingClosed(req: Request, closed: boolean) {
  await db.transaction(async (tx) => {
    const [before] = await tx
      .select({ v: events.isTicketingClosed })
      .from(events)
      .where(eq(events.id, req.eventId!))
      .for('update');
    if (!before) notFound('Event not found');
    await tx.update(events).set({ isTicketingClosed: closed }).where(eq(events.id, req.eventId!));
    await audit(tx, {
      actorUserId: req.staff!.userId,
      action: 'event.ticketing_changed',
      eventId: req.eventId,
      targetType: 'event',
      targetId: req.eventId,
      details: { from: before.v ? 'closed' : 'open', to: closed ? 'closed' : 'open' },
    });
  });
}

// PATCH /admin/events/:id/ticketing { is_ticketing_closed } — open or close ticketing
router.patch(
  '/events/:id/ticketing',
  requirePermission('tickets.manage', byEventParam),
  ah(async (req, res) => {
    const closed = req.body?.is_ticketing_closed;
    if (typeof closed !== 'boolean') badRequest('is_ticketing_closed must be a boolean');
    await setTicketingClosed(req, closed);
    res.json({ ok: true, is_ticketing_closed: closed });
  })
);

// PATCH /admin/events/:id/close-ticketing — kept for compatibility
router.patch(
  '/events/:id/close-ticketing',
  requirePermission('tickets.manage', byEventParam),
  ah(async (req, res) => {
    await setTicketingClosed(req, true);
    res.json({ ok: true });
  })
);

// PATCH /admin/events/:id/toggle-waitlisting { waitlisting_enabled }
router.patch(
  '/events/:id/toggle-waitlisting',
  requirePermission('events.update', byEventParam),
  ah(async (req, res) => {
    const enabled = req.body?.waitlisting_enabled;
    if (typeof enabled !== 'boolean') badRequest('waitlisting_enabled must be a boolean');
    await db.transaction(async (tx) => {
      const [before] = await tx
        .select({ v: events.waitlistingEnabled })
        .from(events)
        .where(eq(events.id, req.eventId!))
        .for('update');
      if (!before) notFound('Event not found');
      await tx.update(events).set({ waitlistingEnabled: enabled }).where(eq(events.id, req.eventId!));
      await audit(tx, {
        actorUserId: req.staff!.userId,
        action: 'event.waitlisting_changed',
        eventId: req.eventId,
        targetType: 'event',
        targetId: req.eventId,
        details: { from: before.v, to: enabled },
      });
    });
    res.json({ ok: true });
  })
);

// ─── Stats ───────────────────────────────────────────────────────────────────

// GET /admin/events/:id/stats — bookings, revenue, entry progress
router.get(
  '/events/:id/stats',
  requirePermission('analytics.read', byEventParam),
  ah(async (req, res) => {
    const eventId = req.eventId!;
    // Confirmed orders (all prices frozen at purchase), customer accounts only.
    const [booking] = await db
      .select({
        total_booked: sql<number>`COUNT(*)`.mapWith(Number),
        total_revenue: sql<number>`COALESCE(SUM(${orders.totalPaise}), 0)`.mapWith(Number),
        ticket_revenue: sql<number>`COALESCE(SUM(${orders.subtotalPaise}), 0)`.mapWith(Number),
        fee_revenue: sql<number>`COALESCE(SUM(${orders.feePaise}), 0)`.mapWith(Number),
        gst_collected: sql<number>`COALESCE(SUM(${orders.gstPaise}), 0)`.mapWith(Number),
        revenue_razorpay: sql<number>`COALESCE(SUM(${orders.totalPaise}) FILTER (WHERE ${orders.paymentMode} = 'razorpay'), 0)`.mapWith(Number),
        revenue_cash: sql<number>`COALESCE(SUM(${orders.totalPaise}) FILTER (WHERE ${orders.paymentMode} = 'cash'), 0)`.mapWith(Number),
        revenue_upi: sql<number>`COALESCE(SUM(${orders.totalPaise}) FILTER (WHERE ${orders.paymentMode} = 'upi'), 0)`.mapWith(Number),
        complimentary_bookings: sql<number>`COUNT(*) FILTER (WHERE ${orders.paymentMode} = 'complimentary')`.mapWith(Number),
      })
      .from(orders)
      .innerJoin(users, eq(orders.userId, users.id))
      .where(and(eq(orders.eventId, eventId), eq(orders.status, 'confirmed'), customersOnly));
    const [sold] = await db
      .select({
        passes_sold: sql<number>`COALESCE(SUM(${orderItems.passes}), 0)`.mapWith(Number),
        people_booked: sql<number>`COALESCE(SUM(${orderItems.passes} * ${orderItems.peoplePerPass}), 0)`.mapWith(Number),
      })
      .from(orderItems)
      .innerJoin(orders, eq(orders.id, orderItems.orderId))
      .innerJoin(users, eq(orders.userId, users.id))
      .where(and(eq(orders.eventId, eventId), eq(orders.status, 'confirmed'), customersOnly));
    const [event] = await db.select({ capacity: events.capacity }).from(events).where(eq(events.id, eventId));
    const entry = await entryStats(eventId);
    res.json({ stats: { ...booking, ...sold, capacity: event?.capacity ?? null, ...entry } });
  })
);

/** Shared with the scanner's entry counter. Confirmed tickets, customer accounts only. */
export async function entryStats(eventId: string) {
  const [row] = await db
    .select({
      confirmed_tickets: sql<number>`COUNT(*)`.mapWith(Number),
      total_entries: sql<number>`COALESCE(SUM(${tickets.quantity}), 0)`.mapWith(Number),
      admitted_entries: sql<number>`COALESCE(SUM(${tickets.admittedCount}), 0)`.mapWith(Number),
    })
    .from(tickets)
    .innerJoin(users, eq(tickets.userId, users.id))
    .where(and(eq(tickets.eventId, eventId), eq(tickets.bookingStatus, 'confirmed'), customersOnly));
  return { ...row, remaining_entries: row.total_entries - row.admitted_entries };
}

// ─── Attendees ───────────────────────────────────────────────────────────────

type AttendeeLevel = 'full' | 'limited';

function attendeeLevel(req: Request): AttendeeLevel {
  return can(req.staff!, 'attendees.read_full', req.eventId) ? 'full' : 'limited';
}

/**
 * full    (HMO admin): every allowlist row, with price, payment mode, booking + ticket status.
 * limited (partner):   confirmed bookings only; name and contact details as provided at
 *                      booking, quantities and entry. Never DOB, price or payment data.
 */
async function queryAttendeesFull(eventId: string, opts: { confirmedOnly: boolean; search?: string }) {
  const { search } = opts;
  const conditions = [eq(eventAllowlist.eventId, eventId), customersOnly];
  if (opts.confirmedOnly) conditions.push(eq(tickets.bookingStatus, 'confirmed'));
  if (search) {
    const pattern = `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    conditions.push(or(ilike(sql`COALESCE(${users.name}, '')`, pattern), ilike(users.email, pattern))!);
  }
  const rows = await db
    .select({
      user_id: users.id,
      name: users.name,
      email: users.email,
      phone_number: users.phoneNumber,
      ticket_price: eventAllowlist.ticketPrice,
      payment_mode: eventAllowlist.paymentMode,
      booking_status: eventAllowlist.bookingStatus,
      ticket_id: tickets.id,
      ticket_status: tickets.bookingStatus,
      quantity: sql<number>`COALESCE(${tickets.quantity}, ${eventAllowlist.ticketQuantity})`.mapWith(Number),
      admitted_count: sql<number>`COALESCE(${tickets.admittedCount}, 0)`.mapWith(Number),
      entry_status: tickets.entryStatus,
    })
    .from(eventAllowlist)
    .innerJoin(users, eq(eventAllowlist.userId, users.id))
    .leftJoin(tickets, and(eq(tickets.eventId, eventAllowlist.eventId), eq(tickets.userId, eventAllowlist.userId)))
    .where(and(...conditions));
  return rows;
}

async function queryAttendees(eventId: string, level: AttendeeLevel, search?: string) {
  const rows = await queryAttendeesFull(eventId, { confirmedOnly: level === 'limited', search });
  if (level === 'full') return rows;
  // Partners: names and quantities only — no contact details.
  return rows.map((r) => ({
    user_id: r.user_id,
    name: r.name,
    booking_status: r.booking_status,
    quantity: r.quantity,
    admitted_count: r.admitted_count,
    entry_status: r.entry_status,
  }));
}

const NUMERIC_SORT = new Set(['ticket_price', 'quantity', 'admitted_count']);
const SORTABLE: Record<AttendeeLevel, Set<string>> = {
  full: new Set(['name', 'email', 'phone_number', 'ticket_price', 'payment_mode', 'booking_status', 'quantity', 'admitted_count', 'entry_status']),
  limited: new Set(['name', 'booking_status', 'quantity', 'admitted_count', 'entry_status']),
};

function sortRows<T extends Record<string, unknown>>(rows: T[], key: string, desc: boolean): T[] {
  const dir = desc ? -1 : 1;
  return [...rows].sort((a, b) => {
    const av = a[key];
    const bv = b[key];
    if (av == null && bv == null) return 0;
    if (av == null) return 1; // nulls last
    if (bv == null) return -1;
    if (NUMERIC_SORT.has(key)) return (Number(av) - Number(bv)) * dir;
    return String(av).localeCompare(String(bv), 'en', { sensitivity: 'base' }) * dir;
  });
}

// GET /admin/events/:id/attendees?search=&sort=&order=
router.get(
  '/events/:id/attendees',
  requirePermission('attendees.read_limited', byEventParam),
  ah(async (req, res) => {
    const level = attendeeLevel(req);
    const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : undefined;
    let rows: Record<string, unknown>[] = await queryAttendees(req.eventId!, level, search || undefined);
    const sort = typeof req.query.sort === 'string' ? req.query.sort : 'name';
    if (SORTABLE[level].has(sort)) rows = sortRows(rows, sort, req.query.order === 'desc');
    res.json({ attendees: rows, level });
  })
);

/** CSV cell: quoted, and neutralised against spreadsheet formula injection. */
function csvCell(v: unknown): string {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

// GET /admin/events/:id/attendees/export — confirmed bookings, columns by permission
router.get(
  '/events/:id/attendees/export',
  requirePermission('attendees.export', byEventParam),
  ah(async (req, res) => {
    const level = attendeeLevel(req);
    const rows = await queryAttendeesFull(req.eventId!, { confirmedOnly: true });
    const columns: [string, (r: (typeof rows)[number]) => unknown][] = [
      ['Name', (r) => r.name],
      ['Quantity', (r) => r.quantity],
      ['Admitted', (r) => r.admitted_count],
      ['Entry Status', (r) => r.entry_status ?? 'not_entered'],
    ];
    if (level === 'full') {
      columns.splice(1, 0, ['Email', (r) => r.email], ['Phone', (r) => r.phone_number]);
      columns.push(
        ['Ticket Price (INR)', (r) => (r.ticket_price / 100).toFixed(2)],
        ['Payment Mode', (r) => r.payment_mode],
        ['Booking Status', (r) => r.ticket_status]
      );
    }
    const csv = [
      columns.map(([h]) => csvCell(h)).join(','),
      ...sortRows(rows, 'name', false).map((r) => columns.map(([, get]) => csvCell(get(r))).join(',')),
    ].join('\n');

    await audit(db, {
      actorUserId: req.staff!.userId,
      action: 'attendees.export',
      eventId: req.eventId,
      targetType: 'event',
      targetId: req.eventId,
      details: { level, rows: rows.length },
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="attendees-${req.eventId}.csv"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(csv);
  })
);

function parsePricePaise(v: unknown): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 100_000_000) {
    badRequest('ticket_price must be a non-negative integer (in paise)');
  }
  return v;
}

function parseQuantity(v: unknown, field = 'ticket_quantity'): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > MAX_TICKET_QUANTITY) {
    badRequest(`${field} must be an integer between 1 and ${MAX_TICKET_QUANTITY}`);
  }
  return v;
}

function parsePaymentMode(v: unknown) {
  if (!isPaymentMode(v)) badRequest(`payment_mode must be one of: ${PAYMENT_MODES.join(', ')}`);
  return v;
}

// POST /admin/events/:id/attendees { email, ticket_price, payment_mode, ticket_quantity? }
router.post(
  '/events/:id/attendees',
  requirePermission('tickets.manage', byEventParam),
  ah(async (req, res) => {
    const eventId = req.eventId!;
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!email) badRequest('email, ticket_price, and payment_mode are required');
    const ticketPrice = parsePricePaise(req.body?.ticket_price);
    const paymentMode = parsePaymentMode(req.body?.payment_mode);
    const quantity = req.body?.ticket_quantity === undefined ? 1 : parseQuantity(req.body.ticket_quantity);

    const [user] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
    if (!user) notFound('User not found');

    await db.transaction(async (tx) => {
      const inserted = await tx
        .insert(eventAllowlist)
        .values({ eventId, userId: user.id, ticketPrice, paymentMode, ticketQuantity: quantity, bookingStatus: 'invited' })
        .onConflictDoNothing()
        .returning({ userId: eventAllowlist.userId });
      if (inserted.length === 0) throw new HttpError(409, 'conflict', 'User already on allowlist for this event');
      await audit(tx, {
        actorUserId: req.staff!.userId,
        action: 'attendee.add',
        eventId,
        targetType: 'user',
        targetId: user.id,
        details: { ticket_price: ticketPrice, payment_mode: paymentMode, ticket_quantity: quantity },
      });
    });
    res.status(201).json({ ok: true });
  })
);

/** Locks and returns the allowlist row for (event, user), or 404s. */
async function lockAllowlistRow(tx: Pick<typeof db, 'select'>, eventId: string, userId: string) {
  const [row] = await tx
    .select()
    .from(eventAllowlist)
    .where(and(eq(eventAllowlist.eventId, eventId), eq(eventAllowlist.userId, userId)))
    .for('update');
  if (!row) notFound('Attendee not found for this event');
  return row;
}

// PATCH /admin/events/:id/attendees/:userId/payment-mode { payment_mode }
router.patch(
  '/events/:id/attendees/:userId/payment-mode',
  requirePermission('payments.manage', byEventParam),
  ah(async (req, res) => {
    const userId = requireUuid(req.params.userId, 'userId');
    const paymentMode = parsePaymentMode(req.body?.payment_mode);
    await db.transaction(async (tx) => {
      const before = await lockAllowlistRow(tx, req.eventId!, userId);
      await tx
        .update(eventAllowlist)
        .set({ paymentMode })
        .where(and(eq(eventAllowlist.eventId, req.eventId!), eq(eventAllowlist.userId, userId)));
      await audit(tx, {
        actorUserId: req.staff!.userId,
        action: 'attendee.payment_mode_changed',
        eventId: req.eventId,
        targetType: 'user',
        targetId: userId,
        details: { from: before.paymentMode, to: paymentMode },
      });
    });
    res.json({ ok: true });
  })
);

// PATCH /admin/events/:id/attendees/:userId/ticket-price { ticket_price } (paise)
router.patch(
  '/events/:id/attendees/:userId/ticket-price',
  requirePermission('payments.manage', byEventParam),
  ah(async (req, res) => {
    const userId = requireUuid(req.params.userId, 'userId');
    const ticketPrice = parsePricePaise(req.body?.ticket_price);
    await db.transaction(async (tx) => {
      const before = await lockAllowlistRow(tx, req.eventId!, userId);
      await tx
        .update(eventAllowlist)
        .set({ ticketPrice })
        .where(and(eq(eventAllowlist.eventId, req.eventId!), eq(eventAllowlist.userId, userId)));
      await audit(tx, {
        actorUserId: req.staff!.userId,
        action: 'attendee.price_changed',
        eventId: req.eventId,
        targetType: 'user',
        targetId: userId,
        details: { from: before.ticketPrice, to: ticketPrice },
      });
    });
    res.json({ ok: true });
  })
);

// PATCH /admin/events/:id/attendees/:userId/quantity { ticket_quantity } — group size
router.patch(
  '/events/:id/attendees/:userId/quantity',
  requirePermission('tickets.manage', byEventParam),
  ah(async (req, res) => {
    const userId = requireUuid(req.params.userId, 'userId');
    const quantity = parseQuantity(req.body?.ticket_quantity);
    await db.transaction(async (tx) => {
      const before = await lockAllowlistRow(tx, req.eventId!, userId);
      const [ticket] = await tx
        .select()
        .from(tickets)
        .where(and(eq(tickets.eventId, req.eventId!), eq(tickets.userId, userId)))
        .for('update');
      if (ticket && ticket.admittedCount > quantity) {
        throw new HttpError(409, 'below_admitted', `${ticket.admittedCount} entries are already admitted on this ticket`);
      }
      await tx
        .update(eventAllowlist)
        .set({ ticketQuantity: quantity })
        .where(and(eq(eventAllowlist.eventId, req.eventId!), eq(eventAllowlist.userId, userId)));
      if (ticket) {
        await tx
          .update(tickets)
          .set({ quantity, entryStatus: ticket.admittedCount >= quantity ? 'admitted' : 'not_entered' })
          .where(eq(tickets.id, ticket.id));
      }
      await audit(tx, {
        actorUserId: req.staff!.userId,
        action: 'attendee.quantity_changed',
        eventId: req.eventId,
        targetType: 'user',
        targetId: userId,
        details: { from: ticket?.quantity ?? before.ticketQuantity, to: quantity, ticket_id: ticket?.id ?? null },
      });
    });
    res.json({ ok: true });
  })
);

// ─── Waitlist ────────────────────────────────────────────────────────────────

// GET /admin/events/:id/waitlist
router.get(
  '/events/:id/waitlist',
  requirePermission('waitlist.read', byEventParam),
  ah(async (req, res) => {
    const entries = await db
      .select({
        id: waitlist.id,
        name: waitlist.name,
        email: waitlist.email,
        ig_handle: waitlist.igHandle,
        added_to_event: waitlist.addedToEvent,
        created_at: waitlist.createdAt,
      })
      .from(waitlist)
      .where(eq(waitlist.eventId, req.eventId!))
      .orderBy(waitlist.createdAt);
    res.json({ waitlist: entries });
  })
);

/**
 * The promote target event comes from the waitlist entry itself. For general-waitlist
 * entries (event_id NULL) the body's event_id is used; a body event_id that disagrees
 * with the entry's event is rejected.
 */
async function waitlistEntryEvent(req: Request): Promise<string | null> {
  const entryId = req.params.id;
  if (!isUuid(entryId)) return null;
  const [entry] = await db.select({ eventId: waitlist.eventId }).from(waitlist).where(eq(waitlist.id, entryId));
  if (!entry) return null;
  const bodyEvent = req.body?.event_id;
  if (bodyEvent !== undefined && !isUuid(bodyEvent)) badRequest('event_id must be a UUID');
  if (entry.eventId && bodyEvent && bodyEvent !== entry.eventId) {
    badRequest('event_id does not match the waitlist entry');
  }
  return entry.eventId ?? (bodyEvent as string | undefined) ?? null;
}

// POST /admin/waitlist/:id/promote { event_id, ticket_price, payment_mode, ticket_quantity? }
router.post(
  '/waitlist/:id/promote',
  requirePermission('waitlist.manage', waitlistEntryEvent),
  ah(async (req, res) => {
    const eventId = req.eventId!;
    const entryId = req.params.id as string;
    const ticketPrice = parsePricePaise(req.body?.ticket_price);
    const paymentMode = parsePaymentMode(req.body?.payment_mode);
    const quantity = req.body?.ticket_quantity === undefined ? 1 : parseQuantity(req.body.ticket_quantity);

    const [event] = await db.select({ id: events.id }).from(events).where(eq(events.id, eventId));
    if (!event) notFound('Event not found');

    await db.transaction(async (tx) => {
      const [entry] = await tx.select().from(waitlist).where(eq(waitlist.id, entryId)).for('update');
      if (!entry) notFound('Waitlist entry not found');
      if (entry.addedToEvent) throw new HttpError(409, 'conflict', 'Waitlist entry was already promoted');
      if (!entry.email) {
        throw new HttpError(422, 'no_email', 'Waitlist entry has no email — cannot link to a user account');
      }
      const [user] = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, entry.email.trim().toLowerCase()));
      if (!user) notFound('No user found with this email');

      const inserted = await tx
        .insert(eventAllowlist)
        .values({ eventId, userId: user.id, ticketPrice, paymentMode, ticketQuantity: quantity, bookingStatus: 'invited' })
        .onConflictDoNothing()
        .returning({ userId: eventAllowlist.userId });
      if (inserted.length === 0) throw new HttpError(409, 'conflict', 'User already on allowlist for this event');

      await tx.update(waitlist).set({ addedToEvent: true }).where(eq(waitlist.id, entryId));
      await audit(tx, {
        actorUserId: req.staff!.userId,
        action: 'waitlist.promote',
        eventId,
        targetType: 'waitlist',
        targetId: entryId,
        details: { user_id: user.id, ticket_price: ticketPrice, payment_mode: paymentMode, ticket_quantity: quantity },
      });
    });
    res.json({ ok: true });
  })
);

// ─── Force-confirm ───────────────────────────────────────────────────────────

async function ticketEvent(req: Request): Promise<string | null> {
  if (!isUuid(req.params.id)) return null;
  const [t] = await db.select({ eventId: tickets.eventId }).from(tickets).where(eq(tickets.id, req.params.id));
  return t?.eventId ?? null;
}

// POST /admin/tickets/:id/force-confirm { reason, razorpay_payment_id? }
// Runs the confirm flow (QR + email) for a stuck pending ticket.
router.post(
  '/tickets/:id/force-confirm',
  requirePermission('payments.force_confirm', ticketEvent),
  ah(async (req, res) => {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (reason.length < 3 || reason.length > 500) badRequest('reason is required (3–500 characters)');
    const paymentId = req.body?.razorpay_payment_id;
    if (paymentId !== undefined && paymentId !== null && (typeof paymentId !== 'string' || paymentId.length > 100)) {
      badRequest('razorpay_payment_id must be a string');
    }

    const result = await db.transaction(async (tx) => {
      const [ticket] = await tx.select().from(tickets).where(eq(tickets.id, req.params.id as string)).for('update');
      if (!ticket) notFound('Ticket not found');
      if (ticket.bookingStatus === 'confirmed') return { ticket, already: true, token: ticket.qrCodeToken };
      const [event] = await tx.select().from(events).where(eq(events.id, ticket.eventId));
      const token = signQrToken(ticket, event);
      await tx
        .update(tickets)
        .set({ bookingStatus: 'confirmed', qrCodeToken: token, ...(paymentId ? { razorpayPaymentId: paymentId } : {}) })
        .where(eq(tickets.id, ticket.id));
      await tx
        .update(eventAllowlist)
        .set({ bookingStatus: 'Booked' })
        .where(and(eq(eventAllowlist.eventId, ticket.eventId), eq(eventAllowlist.userId, ticket.userId)));
      await audit(tx, {
        actorUserId: req.staff!.userId,
        action: 'ticket.force_confirm',
        eventId: ticket.eventId,
        targetType: 'ticket',
        targetId: ticket.id,
        details: { reason, previous_status: ticket.bookingStatus, razorpay_payment_id_supplied: !!paymentId },
      });
      return { ticket, already: false, token };
    });

    if (result.already) {
      res.json({ ok: true, message: 'Already confirmed', ticket_id: result.ticket.id });
      return;
    }
    await syncLegacyOrder(result.ticket.id);

    // Notifications after commit; failures are logged, not fatal.
    const [[user], [event]] = await Promise.all([
      db.select().from(users).where(eq(users.id, result.ticket.userId)),
      db.select().from(events).where(eq(events.id, result.ticket.eventId)),
    ]);
    if (user && event && result.token) {
      QRCode.toBuffer(result.token, { width: 300, margin: 2 })
        .then((qr) => sendTicketConfirmation(user.email, user.name, qr, event.title, event.eventDate, event.mapsUrl))
        .catch((e) => console.error('[force-confirm] email failed', e instanceof Error ? e.message : e));
      if (user.phoneNumber) sendWhatsAppTicketConfirmation(user.phoneNumber).catch(console.error);
    }
    res.json({ ok: true, ticket_id: result.ticket.id });
  })
);

export default router;
