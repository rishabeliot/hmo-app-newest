/**
 * Door scanner API (HMO admin, partner, bouncer — by permission, per event).
 *
 *   POST /admin/events/:id/scan/lookup     { qr_token } | { ticket_id }
 *   POST /admin/events/:id/scan/admit      { ticket_id, quantity, method, device_id? }
 *   GET  /admin/events/:id/scan/attendees  names + quantities (bouncer utility)
 *   GET  /admin/events/:id/entry-stats     entry counter
 *
 * Model: one `tickets` row per person; a booking (one Razorpay order) has one QR code on its
 * purchaser's row. `ticket_id` in requests/responses is the booking's primary ticket, and
 * quantity / admitted_count / remaining count the booking's people.
 *
 * Admitting N people marks N not-yet-entered rows of the booking as admitted in one
 * transaction. Rows are taken with FOR UPDATE SKIP LOCKED, so concurrent scans of the same
 * QR on several devices pick different people and never exceed the booking; the unique
 * index on ticket_admissions(ticket_id) makes a double admission impossible regardless.
 */
import { Router } from 'express';
import { and, asc, eq, sql } from 'drizzle-orm';
import { db } from '../../../lib/db';
import { events, ticketAdmissions, ticketPackages, tickets, ticketTypes, users } from '../../../lib/db/schema';
import { requirePermission } from '../middleware/auth';
import { ah, badRequest, HttpError, isUuid } from '../lib/http';
import { verifyQrToken } from '../services/qrToken';
import { audit } from '../services/audit';
import { bookingTickets, primaryOf } from '../services/booking';
import { entryStats } from './admin';

// requireStaff is mounted once for all /admin routers in app.ts.
const router = Router();
const byEventParam = { param: 'id' } as const;

/** Most people one admit call may let in (largest sensible booking). */
const MAX_ADMIT_PER_CALL = 50;

const MESSAGES = {
  qr_invalid: 'Invalid QR code',
  qr_expired: 'This QR code has expired',
  qr_superseded: 'This QR code is no longer valid (a newer one was issued)',
  ticket_not_found: 'Ticket not found',
  wrong_event: 'This ticket is for a different event',
  not_confirmed: 'This ticket has not been paid for / confirmed',
  fully_admitted: 'Everyone on this ticket has already been admitted',
  exceeds_remaining: 'That is more people than remain on this ticket',
  ambiguous_ref: 'More than one booking matches that reference — enter the full ticket ID',
} as const;

function fail(status: number, code: keyof typeof MESSAGES, extra: Record<string, unknown> = {}): never {
  throw new HttpError(status, code, MESSAGES[code], extra);
}

type TicketRow = typeof tickets.$inferSelect;

/** The booking a ticket belongs to: its confirmed rows, primary row and counts. */
async function loadBooking(ticketId: string) {
  const [ticket] = await db.select().from(tickets).where(eq(tickets.id, ticketId));
  if (!ticket) return null;
  const rows = await bookingTickets(ticket);
  const primary = primaryOf(rows) ?? ticket;
  const confirmed = rows.filter((r) => r.bookingStatus === 'confirmed');
  const admitted = confirmed.filter((r) => r.entryStatus === 'admitted').length;
  return { ticket, primary, rows, confirmed, admitted };
}

function counts(b: { confirmed: TicketRow[]; admitted: number }) {
  return { quantity: b.confirmed.length, admitted_count: b.admitted, remaining: b.confirmed.length - b.admitted };
}

async function describe(primary: TicketRow) {
  const [row] = await db
    .select({ name: users.name, packageName: ticketPackages.name, typeName: ticketTypes.name })
    .from(tickets)
    .innerJoin(users, eq(users.id, tickets.userId))
    .leftJoin(ticketPackages, eq(ticketPackages.id, tickets.packageId))
    .leftJoin(ticketTypes, eq(ticketTypes.id, tickets.typeId))
    .where(eq(tickets.id, primary.id));
  const passName = [row?.packageName, row?.typeName].filter(Boolean).join(' · ') || null;
  return { attendee_name: primary.attendeeName ?? row?.name ?? 'Guest', pass_name: passName };
}

/**
 * Manual entry: the full ticket id, or the booking reference shown on the customer's ticket
 * ("HMO-37BF3C29" = the first 8 characters of a ticket id), matched within this event only.
 * Returns a ticket id, null if nothing matches, or 'ambiguous' if two bookings share it.
 */
async function resolveManualEntry(input: string, eventId: string): Promise<string | null | 'ambiguous'> {
  const raw: string = input.trim();
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw)) return raw.toLowerCase();
  const ref = raw.replace(/^hmo[-\s]*/i, '').replace(/[\s-]/g, '').toLowerCase();
  if (!/^[0-9a-f]{8}$/.test(ref)) return null;
  // References are unique across bookings (index tickets_booking_ref_uq on primary tickets).
  const rows = await db
    .select({ id: tickets.id })
    .from(tickets)
    .where(and(eq(tickets.eventId, eventId), eq(tickets.isPackagePurchaser, true), sql`upper(left(${tickets.id}::text, 8)) = ${ref.toUpperCase()}`))
    .limit(2);
  if (rows.length === 0) return null;
  if (rows.length > 1) return 'ambiguous'; // impossible while the unique index exists
  return rows[0].id;
}

// POST /admin/events/:id/scan/lookup — validate a scan before choosing how many to admit
router.post(
  '/events/:id/scan/lookup',
  requirePermission('scanner.access', byEventParam),
  ah(async (req, res) => {
    const eventId = req.eventId!;
    const { qr_token, ticket_id } = req.body ?? {};

    let ticketId: string;
    let method: 'qr' | 'manual';
    if (typeof qr_token === 'string' && qr_token.length > 0 && qr_token.length < 4096) {
      const v = verifyQrToken(qr_token.trim());
      if (!v.ok) fail(v.code === 'qr_expired' ? 410 : 400, v.code);
      ticketId = v.ticketId;
      method = 'qr';
    } else if (typeof ticket_id === 'string' && ticket_id.length < 100) {
      const resolved = await resolveManualEntry(ticket_id, eventId);
      if (resolved === 'ambiguous') fail(409, 'ambiguous_ref');
      ticketId = resolved ?? '';
      method = 'manual';
    } else {
      badRequest('qr_token or ticket_id is required');
    }
    if (!isUuid(ticketId)) fail(404, 'ticket_not_found');

    const b = await loadBooking(ticketId);
    if (!b) fail(404, 'ticket_not_found');
    // The QR must be the one currently stored for the booking (a re-issued code replaces it).
    if (method === 'qr' && b.primary.qrCodeToken !== String(qr_token).trim()) fail(400, 'qr_superseded');
    if (b.ticket.eventId !== eventId) fail(409, 'wrong_event');
    if (b.confirmed.length === 0) fail(409, 'not_confirmed');
    const info = await describe(b.primary);
    if (b.admitted >= b.confirmed.length) {
      fail(409, 'fully_admitted', { ticket_id: b.primary.id, attendee_name: info.attendee_name, ...counts(b) });
    }

    res.json({ ticket_id: b.primary.id, ...info, method, ...counts(b) });
  })
);

// POST /admin/events/:id/scan/admit — admit `quantity` people of the booking atomically
router.post(
  '/events/:id/scan/admit',
  requirePermission('scanner.admit', byEventParam),
  ah(async (req, res) => {
    const eventId = req.eventId!;
    const { ticket_id, quantity, method, device_id } = req.body ?? {};
    if (!isUuid(ticket_id)) fail(404, 'ticket_not_found');
    if (typeof quantity !== 'number' || !Number.isInteger(quantity) || quantity < 1 || quantity > MAX_ADMIT_PER_CALL) {
      badRequest(`quantity must be a whole number between 1 and ${MAX_ADMIT_PER_CALL}`);
    }
    if (method !== 'qr' && method !== 'manual') badRequest("method must be 'qr' or 'manual'");
    if (device_id !== undefined && (typeof device_id !== 'string' || device_id.length > 64)) {
      badRequest('device_id must be a string of at most 64 characters');
    }

    const b = await loadBooking(ticket_id);
    if (!b) fail(404, 'ticket_not_found');
    if (b.ticket.eventId !== eventId) fail(409, 'wrong_event');
    if (b.confirmed.length === 0) fail(409, 'not_confirmed');

    const bookingFilter = b.primary.razorpayOrderId
      ? eq(tickets.razorpayOrderId, b.primary.razorpayOrderId)
      : eq(tickets.id, b.primary.id);

    const admittedIds = await db.transaction(async (tx) => {
      // Lock up to `quantity` people of this booking who have not entered yet; rows another
      // device is admitting right now are skipped rather than waited on.
      const candidates = await tx
        .select({ id: tickets.id })
        .from(tickets)
        .where(and(bookingFilter, eq(tickets.eventId, eventId), eq(tickets.bookingStatus, 'confirmed'), eq(tickets.entryStatus, 'not_entered')))
        .orderBy(sql`${tickets.isPackagePurchaser} DESC`, asc(tickets.createdAt), asc(tickets.id))
        .limit(quantity)
        .for('update', { skipLocked: true });
      if (candidates.length < quantity) return null; // not enough people left: admit nobody

      const ids = candidates.map((c) => c.id);
      for (const id of ids) {
        // Unique (ticket_id): a concurrent duplicate admission fails here and rolls back.
        await tx.insert(ticketAdmissions).values({
          ticketId: id,
          eventId,
          admittedBy: req.staff!.userId,
          method,
          deviceId: device_id ?? null,
        });
        await tx.update(tickets).set({ entryStatus: 'admitted' }).where(eq(tickets.id, id));
      }
      await audit(tx, {
        actorUserId: req.staff!.userId,
        action: 'ticket.admit',
        eventId,
        targetType: 'ticket',
        targetId: b.primary.id,
        details: { quantity, admitted_ticket_ids: ids, method, device_id: device_id ?? null },
      });
      return ids;
    });

    const after = (await loadBooking(b.primary.id))!;
    if (!admittedIds) {
      if (after.admitted >= after.confirmed.length) fail(409, 'fully_admitted', { ticket_id: after.primary.id, ...counts(after) });
      fail(409, 'exceeds_remaining', { ticket_id: after.primary.id, ...counts(after) });
    }

    res.json({ ok: true, ticket_id: after.primary.id, admitted_now: admittedIds.length, ...counts(after) });
  })
);

// GET /admin/events/:id/scan/attendees — names and quantities per booking (no contact data)
router.get(
  '/events/:id/scan/attendees',
  requirePermission('scanner.attendee_list', byEventParam),
  ah(async (req, res) => {
    const bookingKey = sql`COALESCE(${tickets.razorpayOrderId}, ${tickets.id}::text)`;
    const rows = await db
      .select({
        name: sql<string | null>`(array_agg(COALESCE(${tickets.attendeeName}, ${users.name}) ORDER BY ${tickets.isPackagePurchaser} DESC, ${tickets.createdAt}))[1]`,
        quantity: sql<number>`COUNT(*)`.mapWith(Number),
        admitted_count: sql<number>`COUNT(*) FILTER (WHERE ${tickets.entryStatus} = 'admitted')`.mapWith(Number),
      })
      .from(tickets)
      .innerJoin(users, eq(users.id, tickets.userId))
      .where(and(eq(tickets.eventId, req.eventId!), eq(tickets.bookingStatus, 'confirmed')))
      .groupBy(bookingKey);
    const list = rows
      .map((r) => ({ ...r, name: r.name ?? 'Guest' }))
      .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
    res.json({ attendees: list });
  })
);

// GET /admin/events/:id/entry-stats
router.get(
  '/events/:id/entry-stats',
  requirePermission('scanner.entry_stats', byEventParam),
  ah(async (req, res) => {
    const [event] = await db.select({ title: events.title }).from(events).where(eq(events.id, req.eventId!));
    if (!event) throw new HttpError(404, 'not_found', 'Event not found');
    res.json({ event: { id: req.eventId, title: event.title }, stats: await entryStats(req.eventId!) });
  })
);

export default router;
